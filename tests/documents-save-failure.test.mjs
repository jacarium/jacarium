/**
 * A record of the Local Database that cannot be written is not "saved".
 *
 * The database's updateDocument answers null when the write fails (and logs) - and the Documents page went on as
 * if the text were stored. That is how a document or a sheet too large for the browser's database (one value
 * holds about 127 MB there; a sheet of a million rows and more can pass it) was lost without a word.
 *
 *   1. updateDocument (src/utils/documents.js, over fake-indexeddb): a write the database refuses answers null,
 *      the record is as it was, and takeUpdateFailure(id) answers the database's error - once; a write that goes
 *      through leaves none; a document that is not there is not a failure;
 *   2. the Documents page (read in its source): every save of a record - the autosave and the save before a pane
 *      moves on, of either pane - asks whether the record was written before it notes the text as saved, and
 *      says "Save Failed" when it was not: "too large" by its own words.
 *
 * Run: node tests/documents-save-failure.test.mjs   (needs fake-indexeddb, as the sync tests do)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
for (const dep of ['fake-indexeddb', 'esbuild', 'dexie']) {
  try { req.resolve(dep === 'fake-indexeddb' ? 'fake-indexeddb/auto' : dep); } catch { console.log(`SKIP: ${dep} is not installed (npm install --no-save fake-indexeddb)`); process.exit(0); }
}
await import(req.resolve('fake-indexeddb/auto'));
const quiet = (fn) => async (...args) => { const { error, log } = console; console.error = () => {}; console.log = () => {}; try { return await fn(...args); } finally { console.error = error; console.log = log; } };

// the app's own modules, bundled (one module graph = one `db`), over a database of this test's own
const { build } = await import(req.resolve('esbuild'));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'documents-save-failure-'));
process.once('exit', () => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ } });
const entry = path.join(WORK, 'entry.mjs');
fs.writeFileSync(entry, `
  globalThis.__JACARIUM_DB_NAME = 'Jacarium-save-failure-test';
  export { db } from '@worktree/src/db/database.js';
  export * as documents from '@worktree/src/utils/documents.js';
`);
await build({
  entryPoints: [entry], bundle: true, outfile: path.join(WORK, 'bundle.cjs'), format: 'cjs', platform: 'node',
  loader: { '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'jsx' }, define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
  resolveExtensions: ['.jsx', '.js', '.mjs', '.json'], nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (a) => ({ path: path.join(REPO, a.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (a) => { if (isBuiltin(a.path)) return { path: a.path, external: true }; try { return { path: req.resolve(a.path) }; } catch { return null; } });
  } }],
  logLevel: 'error',
});
const { db, documents: docs } = req(path.join(WORK, 'bundle.cjs'));
await db.open();
const update = quiet(docs.updateDocument);
const id = await db.documents.add({ title: 'Capacity', kind: 'sheet', content: 'first text', category: 'General', stableId: 'sid-capacity', createdAt: new Date(), updatedAt: new Date() });

// --- 1. the database's update ------------------------------------------------------------------------------------------
const ok = await update(id, { content: 'second text' });
check('a write that goes through answers the record, and leaves no failure', !!ok && ok.content === 'second text' && docs.takeUpdateFailure(id) === null);
// (what the database cannot store: a value that cannot be cloned - the stand-in here for "too large", which only a
// real browser's database says, at 127 MB)
const refused = await update(id, { content: 'third text', extra: () => {} });
const kept = await db.documents.get(id);
const why = docs.takeUpdateFailure(id);
check('a write the database refuses answers null, and the record is as it was', refused === null && kept.content === 'second text');
check('...and the reason is there for the caller: the database\'s own error', why instanceof Error && typeof why.message === 'string' && why.message.length > 0, String(why));
check('...once: asked again there is none', docs.takeUpdateFailure(id) === null);
await update(id, { content: 'x', extra: () => {} });
await update(id, { content: 'fourth text' });
check('a write that goes through after a failed one clears the failure', docs.takeUpdateFailure(id) === null && (await db.documents.get(id)).content === 'fourth text');
check('a document that is not there answers null and is no failure (deleted meanwhile: as it always was)', (await update(987654, { content: 'x' })) === null && docs.takeUpdateFailure(987654) === null);

// --- 2. the page -------------------------------------------------------------------------------------------------------
const page = fs.readFileSync(path.join(REPO, 'src/components/DocumentsPage.jsx'), 'utf8');
const saves = ['async function handleAutoSave() {', 'async function saveCurrentDocument() {', 'async function handleRightPaneAutoSave() {', 'async function saveRightPaneDocument() {'];
const wrong = saves.filter((head) => {
  const at = page.indexOf(head); if (at < 0) return true;
  const body = page.slice(at, at + 4500);
  const written = body.indexOf('const written = await updateDocument(');
  const asked = body.indexOf('if (!recordSaved(', written);
  const noted = body.indexOf('lastSaved', written);   // (the first note of "saved" after the write)
  return written < 0 || asked < 0 || noted < 0 || asked > noted;
});
check('every save of a record (the autosave and the save before a pane moves on, both panes) asks whether it was written BEFORE the text is noted as saved', wrong.length === 0, wrong.join(' | '));
const said = page.slice(page.indexOf('function recordSaved(doc, result, body = \'\') {'), page.indexOf('function recordSaved(doc, result, body = \'\') {') + 2200);
check('a record that was not written: "Save Failed", the document or the sheet by its name, the changes still in the editor; "too large" (about 127 MB) when the database says so; said once in 30 s, not once per attempt', /takeUpdateFailure\(doc\.id\)/.test(said) && /title: 'Save Failed'/.test(said) && /too large\|quota/.test(said) && /body\.length >= 60 \* 1024 \* 1024 && \/UnknownError\|AbortError\|DataCloneError\//.test(said) && /is too large to be saved in the Local Database: one \$\{what\} can hold about 127 MB there/.test(said) && /Your changes are still in the editor/.test(said) && /<= 30000\) return false;/.test(said) && /isSheetDocument\(doc\) \? 'sheet' : 'document'/.test(said));

console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
process.exit(failed ? 1 : 0);
