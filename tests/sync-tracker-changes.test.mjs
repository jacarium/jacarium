/**
 * The change tracker's "has this write changed the row?" (src/sync/tracker.js snapshotRow / sameSnapshot), which
 * decides what synchronisation sends: a write that changes a row marks it dirty, a write that changes nothing
 * does not (or two devices would hand the same rows back and forth).
 *
 * It used to compare the row's whole comparable form (serialize) before and after every write; it now compares
 * field by field, a string field as the string it is. This test holds the two to the same answer and the
 * tracker to the same behaviour:
 *
 *   1. equivalence: for thousands of generated pairs of rows - strings, numbers (NaN, -0, Infinity), booleans,
 *      null, undefined against a missing field, Dates (equal times, invalid ones, a Date against its ISO
 *      string), Blobs, lists (with holes), nested objects in other key orders, typed arrays, Maps, functions,
 *      rows that are not plain objects - sameSnapshot(snapshotRow(a), snapshotRow(b)) is exactly
 *      serialize(a) === serialize(b);
 *   2. a snapshot is taken at once: changing the row object afterwards does not change it;
 *   3. on a real database (Dexie on fake-indexeddb, the app's own schema and the tracker installed by
 *      src/db/database.js), twenty kinds of write, each held to what the tracker answered for it on main before
 *      this change: a row written back unchanged (put, bulkPut, modify(function) - new Date objects, another key
 *      order, an undefined field) is not sent again; an edit of its text, its timestamp, a nested value, a
 *      field added or removed, a list's order is; of several rows written together only the changed one;
 *      update() and modify({ ... }) mark what they touch, changed or not, as they did; a deletion leaves a
 *      tombstone; a write marked as the engine's own (applying the server's change) is left alone;
 *   4. a long document (5 MB): the same rules, and what the comparison costs is reported next to what writing
 *      the row out twice cost.
 *
 * Synthetic data only. Needs fake-indexeddb and jsdom (npm install --no-save jsdom fake-indexeddb).
 * Run: node tests/sync-tracker-changes.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

for (const dep of ['fake-indexeddb', 'esbuild', 'dexie', 'jsdom']) {
  try { req.resolve(dep); } catch { console.error(`Missing dependency "${dep}". Run: npm install --no-save jsdom fake-indexeddb`); process.exit(1); }
}
await import(req.resolve('fake-indexeddb/auto'));
const { JSDOM } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://console.test/' });
for (const key of ['window', 'document', 'FileReader', 'Blob', 'CustomEvent', 'Event']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.Blob = dom.window.Blob;
for (const flag of ['db_migration_complete', 'workflows_migration_complete', 'env_vars_migration_complete']) globalThis.window.localStorage.setItem(flag, 'true');
globalThis.localStorage = globalThis.window.localStorage;

const { build } = await import(req.resolve('esbuild'));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-tracker-changes-'));
const entry = path.join(WORK, 'entry.mjs');
fs.writeFileSync(entry, `
  globalThis.__JACARIUM_DB_NAME = 'Jacarium-tracker-changes';
  export * as tracker from '@worktree/src/sync/tracker.js';
  export { db } from '@worktree/src/db/database.js';
`);
const out = path.join(WORK, 'bundle.cjs');
await build({
  entryPoints: [entry], bundle: true, outfile: out, format: 'cjs', platform: 'node',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx' }, define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
  resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }],
  logLevel: 'error',
});
const { tracker, db } = req(out);
const { serialize, snapshotRow, sameSnapshot } = tracker;

try {
  // ---- 1. equivalence with the whole-row comparison
  let seed = 20261201;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };   // (the generator's upper bits: its lower ones repeat)
  const pick = (list) => list[rnd(list.length)];
  const WORDS = ['', 'a', 'alpha', 'Alpha', 'a "quoted" word', 'line\none', 'café', '\ud83d', '{}', '{"v":1}', 'null', '2026-12-01T10:00:00.000Z', 'x'.repeat(40)];
  const TIMES = [0, 1796119200000, 1796119200001, NaN];
  class Odd { constructor() { this.b = 1; this.a = 2; } }
  const value = (depth = 0) => {
    const kind = rnd(depth > 2 ? 12 : 20);
    if (kind < 4) return pick(WORDS);
    if (kind === 4) return pick([0, -0, 1, 1.5, NaN, Infinity, -Infinity, 42]);
    if (kind === 5) return pick([true, false]);
    if (kind === 6) return null;
    if (kind === 7) return undefined;
    if (kind === 8) return new Date(pick(TIMES));
    if (kind === 9) return new Blob([pick(['', 'ab', 'abc'])], { type: pick(['', 'text/plain', 'image/png']) });
    if (kind === 10) return pick([() => 1, Symbol('s')]);
    if (kind === 11) return pick([new Uint8Array([1, 2]), new Uint8Array([1, 3]), new Map([[1, 2]]), new Map(), new Set([1]), new Odd()]);
    if (kind < 15) { const list = Array.from({ length: rnd(4) }, () => value(depth + 1)); if (rnd(6) === 0) list.length += 1; return list; }
    return row(depth + 1);
  };
  const KEYS = ['title', 'content', 'category', 'updatedAt', 'tags', 'meta', 'n', 'z', 'a'];
  const row = (depth = 0) => {
    const r = {};
    const keys = KEYS.filter(() => rnd(3) > 0);
    if (rnd(2)) keys.reverse();
    for (const k of keys) r[k] = value(depth);
    return r;
  };
  // a pair: unrelated rows, or the same row written again with small differences
  const again = (r) => {
    const copy = {};
    const keys = Object.keys(r);
    if (rnd(2)) keys.reverse();
    for (const k of keys) {
      const v = r[k];
      const how = rnd(60);
      if (how === 0) continue;                                    // the field is gone
      if (how === 1) { copy[k] = undefined; continue; }           // ... or undefined
      if (how === 2) { copy[k] = value(); continue; }             // another value
      if (how === 3 && typeof v === 'string') { copy[k] = `${v}x`; continue; }
      if (how === 4 && v instanceof Date) { copy[k] = rnd(2) ? new Date(v.getTime()) : (Number.isNaN(v.getTime()) ? null : v.toISOString()); continue; }
      if (how === 5 && v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) { const o = {}; for (const kk of Object.keys(v).reverse()) o[kk] = v[kk]; copy[k] = o; continue; }
      if (how === 6 && typeof v === 'number') { copy[k] = pick([v, -v, NaN, null]); continue; }
      copy[k] = v;
    }
    if (rnd(8) === 0) copy.extra = value();
    return copy;
  };
  let bad = null; let equal = 0; let different = 0; const N = 6000;
  for (let i = 0; i < N && !bad; i++) {
    const a = rnd(40) === 0 ? pick([new Odd(), [1, 2], null, 'text', 7]) : row();
    const b = rnd(4) === 0 ? (rnd(40) === 0 ? pick([new Odd(), [1, 2], { b: 1, a: 2 }, { a: 2, b: 1 }]) : row()) : (a && typeof a === 'object' && !Array.isArray(a) && Object.getPrototypeOf(a) === Object.prototype ? again(a) : a);
    const expected = serialize(a) === serialize(b);
    let got;
    try { got = sameSnapshot(snapshotRow(a), snapshotRow(b)); } catch (e) { bad = `pair ${i}: threw ${e.message}`; break; }
    if (expected) equal += 1; else different += 1;
    if (got !== expected) bad = `pair ${i}: whole forms ${expected ? 'equal' : 'differ'}, by fields ${got ? 'equal' : 'differ'}: ${serialize(a)} | ${serialize(b)}`;
  }
  check(`${N} generated pairs of rows: comparing them field by field answers what comparing their whole forms answers, every time (${equal} pairs the same, ${different} different)`, bad === null && equal > 300 && different > 300, bad || JSON.stringify({ equal, different }));
  const base = { title: 'T', content: 'text', updatedAt: new Date(1796119200000), meta: { b: 1, a: [1, { y: 2, x: 1 }] }, gone: undefined };
  const same = (b) => sameSnapshot(snapshotRow(base), snapshotRow(b));
  check('named cases - the same: other key order (nested too), a Date of the same time, a Date against its ISO string, undefined against a missing field', same({ gone: undefined, meta: { a: [1, { x: 1, y: 2 }], b: 1 }, updatedAt: new Date(1796119200000), content: 'text', title: 'T' }) && same({ title: 'T', content: 'text', updatedAt: new Date(1796119200000).toISOString(), meta: base.meta }) && same({ title: 'T', content: 'text', updatedAt: base.updatedAt, meta: base.meta, gone: undefined, also: undefined }));
  check('named cases - different: one character of the text, the time by a millisecond, a nested value, a list\'s order, a field added, a field removed, "" against a missing field', !same({ ...base, content: 'texT' }) && !same({ ...base, updatedAt: new Date(1796119200001) }) && !same({ ...base, meta: { b: 1, a: [1, { y: 2, x: 2 }] } }) && !same({ ...base, meta: { b: 1, a: [{ y: 2, x: 1 }, 1] } }) && !same({ ...base, extra: 0 }) && !same({ title: 'T', updatedAt: base.updatedAt, meta: base.meta }) && !sameSnapshot(snapshotRow({ a: '' }), snapshotRow({})));
  check('no snapshot (the row was not there before): different', sameSnapshot(undefined, snapshotRow(base)) === false && sameSnapshot(snapshotRow(base), null) === false);

  // ---- 2. a snapshot does not follow the row object
  {
    const r = { title: 'T', tags: ['a', 'b'], meta: { n: 1 }, when: new Date(1796119200000) };
    const snap = snapshotRow(r);
    r.tags.push('c'); r.meta.n = 2; r.when.setTime(5); r.title = 'changed';
    check('a snapshot is what the row was when it was taken: the object changed afterwards (a list pushed to, a nested value, a Date moved) compares as different from it', !sameSnapshot(snap, snapshotRow(r)) && sameSnapshot(snap, snapshotRow({ title: 'T', tags: ['a', 'b'], meta: { n: 1 }, when: new Date(1796119200000) })));
  }

  // ---- 3. the tracker on a real database: every kind of write, with what the tracker answered for it before
  // this change (recorded from main, where the rows' whole forms were compared) - the same now.
  // Note what is compared at all: put, bulkPut and modify(function) are (a row written back unchanged stays
  // clean); update() and modify({ ... }) always mark the rows they touch, changed or not - as they did.
  await db.open();
  const state = async (sid) => db._syncState.get(['documents', sid]);
  const sent = async (sid) => { const st = await state(sid); if (st) await db._syncState.put({ ...st, dirty: 0 }); };
  const T0 = new Date(1796119200000);
  const doc = (n, extra = {}) => ({ title: `Doc ${n}`, content: `Text of ${n}`, category: 'General', stableId: `sid-${n}`, createdAt: T0, updatedAt: T0, meta: { pinned: false, tags: ['x', 'y'] }, ...extra });
  const id1 = await db.documents.add(doc(1));
  check('a new document is marked for sending (dirty, not deleted)', (await state('sid-1'))?.dirty === 1 && (await state('sid-1'))?.deleted === 0);
  const [id2, id3, id4] = await db.documents.bulkAdd([doc(2), doc(3), doc(4)], { allKeys: true });
  const all = ['sid-1', 'sid-2', 'sid-3', 'sid-4'];
  const several = (ids) => db.documents.where('id').anyOf(ids).sortBy('id');
  // [what, the write, the four documents' marks after it: 0 clean, 1 to send, 1d a tombstone to send]
  const WRITES = [
    ['the same row written again (put): not sent again', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r }); }, '0 0 0 0'],
    ['... with Dates of the same time (new objects)', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r, updatedAt: new Date(r.updatedAt.getTime()), createdAt: new Date(r.createdAt.getTime()) }); }, '0 0 0 0'],
    ['... with its fields and a nested object in another key order', async () => { const r = await db.documents.get(id1); await db.documents.put({ id: r.id, stableId: r.stableId, meta: { tags: r.meta.tags, pinned: r.meta.pinned }, updatedAt: r.updatedAt, createdAt: r.createdAt, category: r.category, content: r.content, title: r.title }); }, '0 0 0 0'],
    ['... through bulkPut', async () => { const r = await db.documents.get(id1); await db.documents.bulkPut([{ ...r }]); }, '0 0 0 0'],
    ['... with a field set to undefined (no field, to the comparison)', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r, nothing: undefined }); }, '0 0 0 0'],
    ['an edit of its text (update): sent', async () => { await db.documents.update(id1, { content: 'Text of 1!' }); }, '1 0 0 0'],
    ['an update of its timestamp only', async () => { await db.documents.update(id1, { updatedAt: new Date(T0.getTime() + 1) }); }, '1 0 0 0'],
    ['an update of a nested value', async () => { await db.documents.update(id1, { meta: { pinned: true, tags: ['x', 'y'] } }); }, '1 0 0 0'],
    ['an update that sets the values it already has (update() is not compared: marked, as before)', async () => { await db.documents.update(id1, { content: 'Text of 1!', title: 'Doc 1' }); }, '1 0 0 0'],
    ['a put with one character of the text changed', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r, content: `${r.content}?` }); }, '1 0 0 0'],
    ['a put with a field added', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r, locked: true }); }, '1 0 0 0'],
    ['a put with that field removed', async () => { const r = await db.documents.get(id1); delete r.locked; await db.documents.put(r); }, '1 0 0 0'],
    ['a put with a list in another order', async () => { const r = await db.documents.get(id1); await db.documents.put({ ...r, meta: { ...r.meta, tags: ['y', 'x'] } }); }, '1 0 0 0'],
    ['three rows written together (bulkPut), one of them changed: that one only', async () => { const rows = await several([id2, id3, id4]); await db.documents.bulkPut([{ ...rows[0] }, { ...rows[1], content: 'Text of 3, edited' }, { ...rows[2] }]); }, '0 0 1 0'],
    ['modify(function) over all rows that changes none: none sent', async () => { await db.documents.toCollection().modify((r) => { r.title = `${r.title}`; }); }, '0 0 0 0'],
    ['modify(function) that changes one: that one', async () => { await db.documents.toCollection().modify((r) => { if (r.stableId === 'sid-2') r.title = 'Two'; }); }, '0 1 0 0'],
    ['modify({ ... }) over the rows of a category, to the values they have (not compared: all marked, as before)', async () => { await db.documents.where('category').equals('General').modify({ category: 'General' }); }, '1 1 1 1'],
    ['modify({ ... }) on one row', async () => { await db.documents.where('stableId').equals('sid-4').modify({ category: 'Other' }); }, '0 0 0 1'],
    ['a write the engine marks as its own (the server\'s change being applied): stored, not marked', async () => { await db.transaction('rw', db.documents, db._syncState, async (tx) => { tx.idbtrans.__syncRemote = true; await db.documents.update(id3, { content: 'from the server' }); }); }, '0 0 0 0'],
    ['a deletion: a tombstone to send', async () => { await db.documents.delete(id2); }, '0 1d 0 0'],
  ];
  for (const [what, write, expected] of WRITES) {
    for (const sid of all) await sent(sid);
    await write();
    const marks = [];
    for (const sid of all) { const st = await state(sid); marks.push(st ? `${st.dirty}${st.deleted ? 'd' : ''}` : '-'); }
    check(`${what} [${expected}]`, marks.join(' ') === expected, marks.join(' '));
  }
  check('the server\'s change was stored', (await db.documents.get(id3)).content === 'from the server');

  // ---- 4. a long document
  {
    const big = 'A line of a long document, fifty-six characters long.\n'.repeat(Math.ceil(5 * 1048576 / 54));
    const idBig = await db.documents.add(doc('big', { content: big }));
    await sent('sid-big');
    const storedBig = await db.documents.get(idBig);
    await db.documents.put({ ...storedBig });
    check(`a long document (${Math.round(big.length / 1048576)} MB) written again unchanged (put): clean`, (await state('sid-big')).dirty === 0);
    await db.documents.put({ ...storedBig, content: `${big.slice(0, 1000)}${big.slice(1000)}` });
    check('... with the same text as another string object: clean', (await state('sid-big')).dirty === 0);
    const at = Math.floor(big.length / 2);
    await db.documents.put({ ...storedBig, content: `${big.slice(0, at)}x${big.slice(at)}` });
    check('... one character typed in the middle of it: marked for sending, and stored', (await state('sid-big')).dirty === 1 && (await db.documents.get(idBig)).content.length === big.length + 1);
    await sent('sid-big');
    const typed = await db.documents.get(idBig);
    await db.documents.put({ ...typed, content: `${typed.content.slice(0, at)}y${typed.content.slice(at + 1)}` });
    check('... one character replaced by another (the same length): marked', (await state('sid-big')).dirty === 1);
    await sent('sid-big');
    await db.documents.put({ ...typed, content: `${typed.content.slice(0, -1)}` });
    check('... its last character removed: marked', (await state('sid-big')).dirty === 1);
    // what the comparison costs, next to writing both rows out
    const a = await db.documents.get(idBig);
    const b = { ...a, content: `${a.content.slice(0, at)}z${a.content.slice(at + 1)}`, updatedAt: new Date() };
    const time = (fn) => { const t = performance.now(); for (let i = 0; i < 5; i++) fn(); return (performance.now() - t) / 5; };
    const whole = time(() => serialize(a) === serialize(b));
    const fields = time(() => sameSnapshot(snapshotRow(a), snapshotRow(b)));
    const unchanged = time(() => sameSnapshot(snapshotRow(a), snapshotRow({ ...a, content: `${a.content.slice(0, at)}${a.content.slice(at)}` })));
    console.log(`INFO: comparing a ${Math.round(big.length / 1048576)} MB document row before and after a write: its whole form written out twice ${whole.toFixed(1)} ms; field by field ${fields.toFixed(2)} ms when one character changed, ${unchanged.toFixed(2)} ms when nothing did`);
    check('the comparison of a long document\'s row no longer writes the row out: at least five times faster than its whole form twice, changed or not', fields * 5 < whole && unchanged * 5 < whole, JSON.stringify({ whole, fields, unchanged }));
  }
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
} finally {
  try { db.close(); } catch { /* closed */ }
  fs.rmSync(WORK, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
