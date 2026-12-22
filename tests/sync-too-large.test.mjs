/**
 * A record too large for the home server (backend/sync_store.py MAX_BODY_BYTES, 16 MB) must not stop
 * synchronisation - and must not be lost. Two devices of one account (two real Dexie databases on
 * fake-indexeddb running the real engine, src/sync/syncEngine.js) against the REAL backend (backend/app.py in
 * accounts mode, a free port, a throwaway data volume).
 *
 * THE BUG: a 2,000,000-line document (55 MB) was refused by the server ("record is too large") and stayed
 * marked for sending - so the device wrote its 55 MB out and uploaded them again on every cycle, every 30
 * seconds and after every edit, for good; the status showed an error ("Home server unreachable"), and with a
 * small server each of those requests could take the others down with it.
 *
 * What this test proves (synthetic data only):
 *   1. a document over the limit is not sent at all - no request carries it - while a small document written
 *      at the same time reaches the other device; it stays on its device, whole, marked in its sync state
 *      (tooLarge: its size), and the status names it (tooLarge, tooLargeItems with its title, size and the
 *      limit) with no error and nothing pending;
 *   2. the cycles that follow send nothing for it; other edits keep synchronising, both ways;
 *   3. shortened under the limit it is sent like any other, and the mark is gone; grown over it again it is
 *      marked again - and the other device keeps the last version that fitted (nothing is deleted there);
 *   4. a record the server refuses by its own count (non-ASCII text is longer in the JSON it writes) is sent
 *      once, refused with RECORD_TOO_LARGE, its limit and its size, marked, and not sent again;
 *   5. many large records are sent in several requests, none much over the request's budget, and all arrive;
 *   6. the server: a push with a too-large record answers that record with the code, the limit and its size
 *      and accepts the others; a push declared larger than the server reads is refused (413 PUSH_TOO_LARGE)
 *      before it is read;
 *   7. a too-large document deleted on its device leaves nothing behind in the status;
 *   8. a SHEET over the limit (a record of the documents with kind 'sheet') goes exactly the same way, and the
 *      status and the connection indicator call it a sheet.
 *
 * Needs fake-indexeddb + jsdom helpers (npm install --no-save jsdom fake-indexeddb) and the backend venv.
 * Run: node tests/sync-too-large.test.mjs
 */
import { spawnReaped } from './helpers/reap.mjs';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PYTHON = fs.existsSync(path.join(REPO, 'backend', 'venv', 'bin', 'python')) ? path.join(REPO, 'backend', 'venv', 'bin', 'python') : 'python3';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 300) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const dep of ['fake-indexeddb', 'esbuild', 'dexie']) {
  try { req.resolve(dep); } catch { console.error(`Missing dependency "${dep}". Run: npm install --no-save jsdom fake-indexeddb`); process.exit(1); }
}

// ---- a browser-ish global environment for Dexie + the engine --------------
await import(req.resolve('fake-indexeddb/auto'));
const { JSDOM } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://console.test/' });
for (const key of ['window', 'document', 'FileReader', 'Blob', 'CustomEvent', 'Event']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
if (typeof globalThis.FileReader === 'undefined') globalThis.FileReader = dom.window.FileReader;
globalThis.Blob = dom.window.Blob;
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
globalThis.window.localStorage.setItem('db_migration_complete', 'true');
globalThis.window.localStorage.setItem('workflows_migration_complete', 'true');
globalThis.window.localStorage.setItem('env_vars_migration_complete', 'true');
globalThis.localStorage = globalThis.window.localStorage;

// ---- the backend on a free port ----------------------------------------------
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const PORT = await freePort();
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-too-large-data-'));
const backend = spawnReaped(PYTHON, ['app.py'], {
  cwd: path.join(REPO, 'backend'),
  env: {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('JACARIUM_'))),
    HOME: DATA, PORT: String(PORT), JACARIUM_AUTH_MODE: 'accounts',
    JACARIUM_REPORTS_ROOT: path.join(DATA, 'reports'),
    JACARIUM_KNOWN_HOSTS: path.join(DATA, '.ssh', 'known_hosts'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let backendLog = '';
backend.stdout.on('data', (d) => { backendLog += d; });
backend.stderr.on('data', (d) => { backendLog += d; });
const BASE = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 300 && !up; i++) {
  try { up = (await fetch(`${BASE}/health`)).ok; } catch { await sleep(250); }
}
const stopBackend = () => { try { backend.kill('SIGTERM'); } catch { /* gone */ } fs.rmSync(DATA, { recursive: true, force: true }); };
if (!up) { console.log('FAIL: the backend did not start\n' + backendLog.slice(-1500)); stopBackend(); process.exit(1); }

// ---- sign in: one account, one session per device ----------------------------
const CSRF = { 'X-Requested-With': 'Jacarium', 'Content-Type': 'application/json' };
const setupCode = fs.readFileSync(path.join(DATA, 'setup-code'), 'utf8').trim();
async function session(body, pathName) {
  const r = await fetch(`${BASE}${pathName}`, { method: 'POST', headers: CSRF, body: JSON.stringify(body) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) throw new Error(`no cookie from ${pathName}: ${r.status} ${await r.text()}`);
  return cookie;
}
const cookieA = await session({ setupCode, username: 'alice', password: 'alices password' }, '/api/auth/setup');
const cookieB = await session({ username: 'alice', password: 'alices password' }, '/api/auth/login');
const transportFor = (cookie, clockOffsetMs = 0) => ({
  fetch: (p, init = {}) => fetch(`${BASE}${p}`, { ...init, headers: { ...CSRF, ...(init.headers || {}), Cookie: cookie } }),
  clockOffsetMs,
});

// ---- bundle the engine twice (one module graph = one `db`) --------------------
const { build } = await import(req.resolve('esbuild'));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-too-large-bundle-'));
async function device(name, dbName, clockOffsetMs = 0) {
  const entry = path.join(WORK, `${name}-entry.mjs`);
  fs.writeFileSync(entry, `
    globalThis.__JACARIUM_DB_NAME = ${JSON.stringify(dbName)};
    export * as engine from '@worktree/src/sync/syncEngine.js';
    export { db } from '@worktree/src/db/database.js';
    export * as documents from '@worktree/src/utils/documents.js';
    export * as kanban from '@worktree/src/utils/kanban.js';
    export * as media from '@worktree/src/utils/media.js';
  `);
  const out = path.join(WORK, `${name}.cjs`);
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
  const mod = req(out);
  // a device-specific clock: Date.now() inside the engine/app code is the real one;
  // the skew test sets updatedAt explicitly through the app's own writes below
  await mod.db.open();
  return { name, ...mod, cookie: null, clockOffsetMs };
}
const A = await device('A', 'Jacarium-too-large-A');
const B = await device('B', 'Jacarium-too-large-B');

// every push this process makes: how many, and how large
const pushes = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { if (String(url).includes('/api/sync/push')) pushes.push(init && typeof init.body === 'string' ? init.body.length : 0); return realFetch(url, init); };
const MB = 1048576;
const lines = (mb, line = 'A line of a long document, fifty-six characters long.\n') => line.repeat(Math.ceil(mb * MB / line.length));
const stateOf = (d, sid) => d.db._syncState.get(['documents', sid]);
const statusOf = (d) => { const s = d.engine.getSyncStatus(); return { lastError: s.lastError, pending: s.pending, tooLarge: s.tooLarge, items: s.tooLargeItems }; };
const docOn = async (d, sid) => (await d.db.documents.toArray()).find((x) => x.stableId === sid) || null;
const syncA = () => A.engine.syncNow();
const syncB = () => B.engine.syncNow();

try {
  await A.engine.startSync({ transport: transportFor(cookieA), listen: false, immediate: false });
  await B.engine.startSync({ transport: transportFor(cookieB), listen: false, immediate: false });
  const { MAX_RECORD_BYTES, PUSH_REQUEST_BYTES } = A.engine;
  check('the device knows the server\'s record size (16 MB) and sends at most 24 MB a request', MAX_RECORD_BYTES === 16 * MB && PUSH_REQUEST_BYTES === 24 * MB);

  // ---- 1. a document over the limit, and a small one
  const T = new Date();
  const big = lines(17);
  const idSmall = await A.db.documents.add({ title: 'Small', content: 'small text', category: 'General', stableId: 'sid-small', createdAt: T, updatedAt: T });
  const idBig = await A.db.documents.add({ title: 'Huge runbook', content: big, category: 'General', stableId: 'sid-big', createdAt: T, updatedAt: T });
  await syncA();
  await syncB();
  let st = await stateOf(A, 'sid-big');
  let status = statusOf(A);
  check(`a ${Math.round(big.length / MB)} MB document is not sent: no request carried it (${pushes.length} push, ${Math.max(...pushes)} bytes at most)`, pushes.length >= 1 && Math.max(...pushes) < MB, JSON.stringify(pushes));
  check('the small document written with it reached the other device', (await docOn(B, 'sid-small'))?.content === 'small text' && (await stateOf(A, 'sid-small')).dirty === 0);
  check('the large one is still on its device, whole; its sync state says it has not been sent (dirty) and why (tooLarge: its size, the limit)', (await A.db.documents.get(idBig)).content.length === big.length && st.dirty === 1 && st.tooLarge >= big.length && st.tooLargeLimit === 16 * MB && (await docOn(B, 'sid-big')) === null, JSON.stringify(st));
  check('the status names it - one record too large, its title, size and the limit - with no error and nothing pending', status.lastError === null && status.pending === 0 && status.tooLarge === 1 && status.items.length === 1 && status.items[0].title === 'Huge runbook' && status.items[0].key === 'sid-big' && status.items[0].bytes >= big.length && status.items[0].limit === 16 * MB, JSON.stringify(status));

  // ---- 2. the cycles that follow
  const before = pushes.length;
  await syncA(); await syncA(); await syncA();
  check('three more cycles: no push at all (nothing to send - the large document is not looked at again)', pushes.length === before && statusOf(A).tooLarge === 1 && statusOf(A).lastError === null, JSON.stringify(pushes.slice(before)));
  await A.db.documents.update(idSmall, { content: 'small text, edited on A', updatedAt: new Date() });
  await syncA(); await syncB();
  check('an edit of another document synchronises as ever', (await docOn(B, 'sid-small'))?.content === 'small text, edited on A' && Math.max(...pushes.slice(before)) < MB);
  const onB = await docOn(B, 'sid-small');
  await B.db.documents.update(onB.id, { content: 'edited on B', updatedAt: new Date(Date.now() + 1000) });
  await syncB(); await syncA();
  check('... and the other way', (await A.db.documents.get(idSmall)).content === 'edited on B' && statusOf(A).tooLarge === 1);

  // ---- 3. under the limit, and over it again
  const fits = lines(3);
  await A.db.documents.update(idBig, { content: fits, updatedAt: new Date() });
  await syncA(); await syncB();
  st = await stateOf(A, 'sid-big');
  check('shortened to 3 MB: sent like any other - on the other device, the mark gone, the status clean', (await docOn(B, 'sid-big'))?.content.length === fits.length && st.dirty === 0 && !st.tooLarge && statusOf(A).tooLarge === 0 && statusOf(A).items.length === 0 && statusOf(A).pending === 0, JSON.stringify({ st, status: statusOf(A) }));
  const sentBefore = pushes.length;
  await A.db.documents.update(idBig, { content: big, updatedAt: new Date() });
  await syncA(); await syncB();
  st = await stateOf(A, 'sid-big');
  check('grown over the limit again: marked again, not sent - and the other device keeps the version that fitted (nothing is deleted there)', st.dirty === 1 && st.tooLarge >= big.length && statusOf(A).tooLarge === 1 && pushes.slice(sentBefore).every((n) => n < MB) && (await docOn(B, 'sid-big'))?.content.length === fits.length, JSON.stringify({ st, sent: pushes.slice(sentBefore) }));

  // ---- 4. refused by the server's own count
  const accents = 'é'.repeat(4 * MB);   // 4 million characters here; six times that in the JSON the server writes
  const idAccents = await A.db.documents.add({ title: 'Accents', content: accents, category: 'General', stableId: 'sid-accents', createdAt: T, updatedAt: T });
  const p0 = pushes.length;
  await syncA();
  st = await stateOf(A, 'sid-accents');
  check('a record this device counts as 4 MB and the server as 24 (non-ASCII text): sent once, refused by the server with its numbers, marked - not an error', pushes.length === p0 + 1 && pushes[p0] > 4 * MB && st.dirty === 1 && st.tooLarge > 16 * MB && st.tooLargeLimit === 16 * MB && statusOf(A).lastError === null && statusOf(A).tooLarge === 2, JSON.stringify({ st, sent: pushes.slice(p0), status: statusOf(A) }));
  await syncA(); await syncA();
  check('... and not sent again', pushes.length === p0 + 1);
  await A.db.documents.delete(idAccents);
  await syncA();

  // ---- 5. many large records: several requests
  const p1 = pushes.length;
  const seven = lines(7);
  for (let n = 1; n <= 5; n++) await A.db.documents.add({ title: `Seven ${n}`, content: `${n}${seven}`, category: 'General', stableId: `sid-seven-${n}`, createdAt: T, updatedAt: T });
  await syncA(); await syncB();
  const sent = pushes.slice(p1).filter((n) => n > MB);
  const arrived = (await B.db.documents.toArray()).filter((d) => /^sid-seven-/.test(d.stableId)).map((d) => d.content.length);
  check(`five 7 MB documents written at once: sent in ${sent.length} requests (${sent.map((n) => Math.round(n / MB)).join(', ')} MB), none over the request's 24 MB by more than a record's overhead - and all five arrive`, sent.length >= 2 && sent.every((n) => n <= PUSH_REQUEST_BYTES + MB) && arrived.length === 5 && arrived.every((n) => n === seven.length + 1) && statusOf(A).pending === 0 && statusOf(A).lastError === null, JSON.stringify({ sent, arrived }));

  // ---- 6. the server itself
  const post = (payload) => realFetch(`${BASE}/api/sync/push`, { method: 'POST', headers: { ...CSRF, Cookie: cookieA }, body: JSON.stringify(payload) }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const answer = await post({ device: 'old-client', changes: [
    { collection: 'documents', key: 'sid-direct-big', baseRev: 0, updatedAt: Date.now(), deleted: false, body: { title: 'Direct big', content: big, stableId: 'sid-direct-big' } },
    { collection: 'documents', key: 'sid-direct-small', baseRev: 0, updatedAt: Date.now(), deleted: false, body: { title: 'Direct small', content: 'ok', stableId: 'sid-direct-small' } },
  ] });
  check('a client that sends a too-large record anyway: that record is answered with the code RECORD_TOO_LARGE, the limit and its size; the other record of the same push is accepted', answer.status === 200 && answer.data.results[0].status === 'error' && answer.data.results[0].code === 'RECORD_TOO_LARGE' && answer.data.results[0].limit === 16 * MB && answer.data.results[0].size > 16 * MB && answer.data.results[0].error === 'record is too large' && answer.data.results[1].status === 'ok', JSON.stringify(answer.data.results).slice(0, 300));
  const declared = await new Promise((resolve) => {
    const http = req('node:http');
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api/sync/push', method: 'POST', headers: { ...CSRF, Cookie: cookieA, 'Content-Length': String(65 * MB) } }, (res) => { let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => { let data = null; try { data = JSON.parse(text); } catch { data = null; } resolve({ status: res.statusCode, data }); }); });
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    r.write('{"device":"x","changes":[');   // (the rest never comes: the server answers by the declared length)
    setTimeout(() => { try { r.destroy(); } catch { /* answered */ } }, 8000);
  });
  check('a push declared as 65 MB is refused before it is read: 413, PUSH_TOO_LARGE, the request\'s limit (64 MB) and the record\'s', declared.status === 413 && declared.data?.code === 'PUSH_TOO_LARGE' && declared.data?.limit === 64 * MB && declared.data?.recordLimit === 16 * MB, JSON.stringify(declared));

  // ---- 7. deleted on its device
  await A.db.documents.delete(idBig);
  await syncA(); await syncB();
  check('the too-large document deleted on its device: nothing of it left in the status, no error; the other device\'s copy of the version that had fitted goes with it', statusOf(A).tooLarge === 0 && statusOf(A).items.length === 0 && statusOf(A).pending === 0 && statusOf(A).lastError === null && (await docOn(B, 'sid-big')) === null, JSON.stringify(statusOf(A)));

  // ---- 8. a SHEET over the limit: a record of the documents like any other - kept, marked, named as a sheet
  const sheetText = (rows) => { const cells = []; for (let r = 1; r <= rows; r++) cells.push(`"A${r}":{"v":"row ${r}"},"B${r}":{"v":${r}.5},"C${r}":{"v":"=B${r}*2"}`); return `{"format":"jacarium-sheet","version":1,"active":0,"tabs":[{"id":"t1","name":"Sheet1","rows":${rows},"cols":26,"cells":{${cells.join(',')}}}]}\n`; };
  const bigSheet = sheetText(260000);
  const smallSheet = sheetText(50);
  const p8 = pushes.length;
  const idSheet = await A.db.documents.add({ title: 'Capacity 2030', content: bigSheet, category: 'General', kind: 'sheet', stableId: 'sid-sheet-big', createdAt: T, updatedAt: T });
  await A.db.documents.add({ title: 'Small sheet', content: smallSheet, category: 'General', kind: 'sheet', stableId: 'sid-sheet-small', createdAt: T, updatedAt: T });
  await syncA(); await syncB();
  st = await stateOf(A, 'sid-sheet-big'); status = statusOf(A);
  check(`a ${Math.round(bigSheet.length / MB)} MB sheet (260,000 rows) is not sent - no request carried it - and is still on its device, whole, marked as the document was`, bigSheet.length > 16 * MB && Math.max(...pushes.slice(p8)) < MB && (await A.db.documents.get(idSheet)).content === bigSheet && st.dirty === 1 && st.tooLarge >= bigSheet.length && st.tooLargeLimit === 16 * MB && (await docOn(B, 'sid-sheet-big')) === null, JSON.stringify(st));
  check('the small sheet written with it reached the other device, a sheet there too', (await docOn(B, 'sid-sheet-small'))?.content === smallSheet && (await docOn(B, 'sid-sheet-small'))?.kind === 'sheet');
  check('the status names it as a sheet: its title, its size, the limit - no error, nothing pending', status.lastError === null && status.pending === 0 && status.tooLarge === 1 && status.items.length === 1 && status.items[0].title === 'Capacity 2030' && status.items[0].kind === 'sheet' && status.items[0].limit === 16 * MB, JSON.stringify(status));
  const { connectionState } = await import(path.join(REPO, 'src/utils/connectionState.js'));
  const shown = connectionState({ sync: { enabled: true, ...A.engine.getSyncStatus() } });
  check('the connection indicator says so: "1 sheet is too large to synchronise (the limit is 16 MB): "Capacity 2030" ... Kept on this device only"', shown.state === 'too-large' && /1 sheet is too large to synchronise \(the limit is 16 MB\): "Capacity 2030" \d+(\.\d)? MB\. Kept on this device only; everything else is in sync/.test(shown.title), shown.title);
  const before8 = pushes.length;
  await syncA(); await syncA();
  check('the cycles that follow send nothing for it', pushes.length === before8 && statusOf(A).tooLarge === 1);
  await A.db.documents.update(idSheet, { content: smallSheet, updatedAt: new Date() });
  await syncA(); await syncB();
  check('with rows deleted until it fits it is sent like any other, and the mark is gone', (await docOn(B, 'sid-sheet-big'))?.content === smallSheet && !(await stateOf(A, 'sid-sheet-big')).tooLarge && statusOf(A).tooLarge === 0);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
} finally {
  globalThis.fetch = realFetch;
  try { await A.engine.stopSync?.(); await B.engine.stopSync?.(); } catch { /* stopping */ }
  stopBackend();
  fs.rmSync(WORK, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
