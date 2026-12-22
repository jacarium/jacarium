/**
 * A shared Sheet on the central server (jacarium-central/sheet-payload.js, sync-handlers.js handleDocumentUpload,
 * api-routes.js POST /api/documents).
 *
 * A Sheet is shared like a document: "Share with the Team" / "Sync Changes" upload the whole record - for a sheet
 * `kind: 'sheet'` and its JSON text as `content` (the text a .jsheet file holds) - and the server relays it to the
 * connected members and queues it for the others. A sheet has no live (Yjs) channel: every upload is the whole
 * sheet, and the receiving app keeps the newest upload (the documents' rule). The server checks the payload
 * before it relays anything: it is untrusted.
 *
 * What this proves
 *   A. the check itself, in-process: the same verdict as the app's own validator (src/utils/sheets/model.js) on
 *      valid sheets and on every kind of broken one; the caps are the model's caps; a refusal names the rule and
 *      never quotes the payload; a document without a kind is untouched; another kind is refused;
 *   B. against a REAL spawned server (random port, temp DATA_DIR, real registration, socket.io and REST):
 *      - the owner shares a sheet: accepted on the socket and on REST, delivered to the connected members and
 *        queued for the offline one, `kind` and the content byte for byte;
 *      - a Read & Write member's "Sync Changes" is accepted, a Read member's is refused (the documents' rule,
 *        unchanged for a sheet);
 *      - a broken sheet (not JSON, unknown keys, a cell outside the limits, too many cells, an unknown format,
 *        a newer version), a kind the server does not know, and a sheet whose content is not text are refused
 *        (upload-error / 400) with the reason, reach nobody and are not queued;
 *      - a plain document still goes through, also one whose text happens to look like a sheet;
 *      - the owner stops sharing: the removal reaches the members (a sheet is removed like a document);
 *      - nothing of a refused payload is in the answer.
 *
 * Self-contained, no test framework (same conventions as the other tests/central-*.test.mjs files).
 * Invented data only.
 *
 * Run:  node tests/central-sheet-upload.test.mjs
 * Preconditions: central server deps installed (cd jacarium-central && npm ci)
 *                and repo deps installed (npm install, for socket.io-client).
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const SERVER_DIR = path.join(REPO, 'jacarium-central');

if (!fs.existsSync(path.join(SERVER_DIR, 'node_modules'))) {
  console.error('jacarium-central dependencies missing. Run: cd jacarium-central && npm ci');
  process.exit(1);
}
if (!fs.existsSync(path.join(REPO, 'node_modules', 'socket.io-client'))) {
  console.error('socket.io-client missing. Run: npm install');
  process.exit(1);
}

const repoRequire = createRequire(path.join(REPO, 'package.json'));
const centralRequire = createRequire(path.join(SERVER_DIR, 'package.json'));
const { io: ioClient } = repoRequire('socket.io-client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} - ${name}${detail && !pass ? ` (${String(detail).slice(0, 600)})` : ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// A. the check, beside the app's validator
// ---------------------------------------------------------------------------------------------------------------
const central = centralRequire('./sheet-payload.js');
const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const ops = await import(path.join(REPO, 'src/utils/sheets/ops.js'));

let sheet = model.emptySheet();
[['Cluster', 'Nodes', 'Owner'], ['alpha', '12', 'Team A'], ['beta', '8', 'Team B'], ['Total', '=SUM(B2:B3)', '']].forEach((row, r) => row.forEach((v, c) => { if (v) sheet = ops.setCellInput(sheet, 0, r, c, v); }));
sheet = ops.toggleFlag(sheet, 0, { r1: 0, c1: 0, r2: 0, c2: 2 }, 'b');
sheet = ops.setBorders(sheet, 0, { r1: 3, c1: 0, r2: 3, c2: 1 }, 'top');
sheet = ops.setNumberFormat(sheet, 0, { r1: 1, c1: 1, r2: 2, c2: 1 }, 'currency');
sheet = ops.setAlignment(sheet, 0, { r1: 0, c1: 1, r2: 0, c2: 1 }, 'c');
sheet = ops.setColumnWidth(sheet, 0, 'A', 180);
sheet = ops.toggleFlag(sheet, 0, { r1: 1, c1: 2, r2: 2, c2: 2 }, 'w');
sheet = ops.createFilter(sheet, 0, 0);
sheet = ops.setFilterColumn(sheet, 0, 2, { hidden: ['Team B', ''] });
sheet = ops.setFilterColumn(sheet, 0, 1, { op: 'between', a: 5, b: 20 });
sheet = ops.addTab(sheet);
sheet = ops.renameTab(sheet, 1, 'Node pools');
sheet = ops.setCellInput(sheet, 1, 0, 0, '=Sheet1!B4*2');
const SHEET_TEXT = model.serializeSheet(sheet);
const base0 = () => JSON.parse(SHEET_TEXT);
const mutate = (fn) => { const s = base0(); fn(s); return JSON.stringify(s); };
// (250,001 cells: more than a sheet could hold before it had no size cap of its own - a valid sheet now, 4 MB of it)
const manyCells = (() => { const s = { format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Big', rows: 100000, cols: 26, cells: {} }] }; for (let i = 0; i <= 250000; i++) s.tabs[0].cells[model.cellKey(Math.floor(i / 26), i % 26)] = { v: 1 }; return JSON.stringify(s); })();
// (a sheet of 2,000,000 rows, as far as its shape goes: the last row a tab has)
const lastRow = JSON.stringify({ format: 'jacarium-sheet', version: 1, tabs: [{ id: 't1', name: 'Tall', rows: model.SHEET_LIMITS.maxRows, cols: 26, cells: { [`A${model.SHEET_LIMITS.maxRows}`]: { v: 1 }, B1: { v: '=SUM(A:A)' } }, frozen: { row: 0 } }] });

const VALID = {
  'the sheet with two tabs, formulas, looks (Wrap text among them), widths and a filter with a values and a number criterion': SHEET_TEXT,
  'an empty sheet': model.emptySheetText(),
  'more cells than a sheet could hold before (250,001): no size cap of its own': manyCells,
  'a tab of 2,097,152 rows with a cell in its last row': lastRow,
  'a sheet with the first version\'s filter (one column contains a text)': mutate((s) => { s.tabs[0].filter = { col: 2, q: 'Team' }; }),
  'a filter without criteria': mutate((s) => { s.tabs[0].filter = { row: 0, c1: 0, c2: 2 }; }),
  'a filter with a text condition and one that takes no value': mutate((s) => { s.tabs[0].filter = { row: 0, c1: 0, c2: 2, by: { A: { op: 'notContains', a: 'x' }, C: { op: 'empty' } } }; }),
  'a minimal sheet (a tab with a name only)': '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"Only"}]}',
  'a tab with hidden rows and columns': mutate((s) => { s.tabs[0].hidden = { rows: [4, 2], cols: [1] }; }),
  'hidden columns only, and one past the tab\'s last column (it hides nothing)': mutate((s) => { s.tabs[0].hidden = { cols: [0, 500] }; }),
  'a tab with a frozen row and column': mutate((s) => { s.tabs[0].frozen = { row: 0, col: 1 }; }),
  'a frozen column only': mutate((s) => { s.tabs[0].frozen = { col: 0 }; }),
  'a tab with merged cells': mutate((s) => { s.tabs[0].merges = [{ r1: 10, c1: 1, r2: 12, c2: 3 }, { r1: 20, c1: 0, r2: 20, c2: 1 }]; }),
  'a tab with charts (bars over a range, a named pie with axis labels that grows, a line of one cell)': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 9, c2: 2 }, { id: 'c2', type: 'pie', r1: 0, c1: 0, r2: 3, c2: 1, title: 'Share of nodes', xLabel: 'Cluster', yLabel: 'Nodes', grow: 1 }, { type: 'line', r1: 2, c1: 2, r2: 2, c2: 2, grow: 0 }]; }),
  'a chart at the last row and column a sheet has': mutate((s) => { s.tabs[0].charts = [{ id: 'edge', type: 'line', r1: 0, c1: 0, r2: model.SHEET_LIMITS.maxRows - 1, c2: model.SHEET_LIMITS.maxCols - 1 }]; }),
  'no charts (an empty list)': mutate((s) => { s.tabs[0].charts = []; }),
  'a sheet at the last row and column': '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"Edge","cells":{"ZZ100000":{"v":true,"t":0}}}]}',
};
const BROKEN = {
  'not JSON': '# Notes\n',
  'an array': '[]',
  'null': 'null',
  'another format': mutate((s) => { s.format = 'other'; }),
  'no version': mutate((s) => { delete s.version; }),
  'a newer version': mutate((s) => { s.version = 2; }),
  'an unknown key at the top': mutate((s) => { s.evil = 1; }),
  'an unknown key in a tab': mutate((s) => { s.tabs[0].script = 'x'; }),
  'an unknown key in a cell': mutate((s) => { s.tabs[0].cells.A1.onclick = 'x'; }),
  'no tabs': mutate((s) => { s.tabs = []; }),
  'too many tabs': mutate((s) => { s.tabs = Array.from({ length: model.SHEET_LIMITS.maxTabs + 1 }, (_, i) => ({ name: `T${i}` })); }),
  'a tab that is text': mutate((s) => { s.tabs[0] = 'x'; }),
  'a prototype key as a cell': '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","cells":{"__proto__":{"v":1}}}]}',
  'a cell address that is no cell': mutate((s) => { s.tabs[0].cells.A0 = { v: 1 }; }),
  'a cell past the last column': mutate((s) => { s.tabs[0].cells.AAA1 = { v: 1 }; }),
  'a cell past the last row': mutate((s) => { s.tabs[0].cells[`A${model.SHEET_LIMITS.maxRows + 1}`] = { v: 1 }; }),
  'a value that is an object': mutate((s) => { s.tabs[0].cells.A1.v = { a: 1 }; }),
  'a value that is an array': mutate((s) => { s.tabs[0].cells.A1.v = [1]; }),
  'an over-long text': mutate((s) => { s.tabs[0].cells.A1.v = 'x'.repeat(model.SHEET_LIMITS.maxText + 1); }),
  'a flag that is text': mutate((s) => { s.tabs[0].cells.A1.b = 'yes'; }),
  'an unknown alignment': mutate((s) => { s.tabs[0].cells.A1.a = 'justify'; }),
  'an unknown number format': mutate((s) => { s.tabs[0].cells.A1.f = 'url(x)'; }),
  'decimals out of range': mutate((s) => { s.tabs[0].cells.A1.d = 99; }),
  'borders that name no side': mutate((s) => { s.tabs[0].cells.A1.bd = 'x'; }),
  'a negative number of rows': mutate((s) => { s.tabs[0].rows = -1; }),
  'too many columns': mutate((s) => { s.tabs[0].cols = model.SHEET_LIMITS.maxCols + 1; }),
  'a width that is text': mutate((s) => { s.tabs[0].widths = { A: 'wide' }; }),
  'a width for no column': mutate((s) => { s.tabs[0].widths = { 1: 100 }; }),
  'a filter that is not understood': mutate((s) => { s.tabs[0].filter = { col: 'A', q: 1 }; }),
  'a filter with an extra key': mutate((s) => { s.tabs[0].filter = { col: 0, q: 'a', run: 1 }; }),
  'a filter with an unknown key': mutate((s) => { s.tabs[0].filter.run = 1; }),
  'a filter without a header row': mutate((s) => { delete s.tabs[0].filter.row; }),
  'a filter whose columns are reversed': mutate((s) => { s.tabs[0].filter.c1 = 9; }),
  'a filter criterion for a column outside it': mutate((s) => { s.tabs[0].filter.by.Z = { op: 'empty' }; }),
  'a filter criterion under a prototype key': '{"format":"jacarium-sheet","version":1,"tabs":[{"name":"A","filter":{"row":0,"c1":0,"c2":2,"by":{"__proto__":{"op":"empty"}}}}]}',
  'a filter criterion with an unknown key': mutate((s) => { s.tabs[0].filter.by.B.run = 1; }),
  'a filter with an unknown condition': mutate((s) => { s.tabs[0].filter.by.B = { op: 'matches', a: '.*' }; }),
  'a number condition with a text': mutate((s) => { s.tabs[0].filter.by.B = { op: 'gt', a: '5' }; }),
  'a "between" without its second number': mutate((s) => { s.tabs[0].filter.by.B = { op: 'between', a: 5 }; }),
  'a text condition with an over-long text': mutate((s) => { s.tabs[0].filter.by.B = { op: 'contains', a: 'x'.repeat(201) }; }),
  'an "is empty" condition with a value': mutate((s) => { s.tabs[0].filter.by.B = { op: 'empty', a: 1 }; }),
  'a value without a condition': mutate((s) => { s.tabs[0].filter.by.B = { a: 1 }; }),
  'hidden values that are not texts': mutate((s) => { s.tabs[0].filter.by.C = { hidden: [1, 2] }; }),
  'hidden values that are no list': mutate((s) => { s.tabs[0].filter.by.C = { hidden: 'Team B' }; }),
  'hidden rows that are no list': mutate((s) => { s.tabs[0].hidden = { rows: 3 }; }),
  'a hidden row that is no row': mutate((s) => { s.tabs[0].hidden = { rows: [-1] }; }),
  'a hidden column past the last column a sheet has': mutate((s) => { s.tabs[0].hidden = { cols: [model.SHEET_LIMITS.maxCols] }; }),
  'a hidden column named by its letter': mutate((s) => { s.tabs[0].hidden = { cols: ['B'] }; }),
  'hidden rows and columns with an unknown key': mutate((s) => { s.tabs[0].hidden = { rows: [1], run: 1 }; }),
  'hidden rows and columns that are a list': mutate((s) => { s.tabs[0].hidden = [1, 2]; }),
  'a frozen row that is a list of rows': mutate((s) => { s.tabs[0].frozen = { row: [0, 1] }; }),
  'a frozen row that is no row': mutate((s) => { s.tabs[0].frozen = { row: -1 }; }),
  'a frozen column past the last column a sheet has': mutate((s) => { s.tabs[0].frozen = { col: model.SHEET_LIMITS.maxCols }; }),
  'a frozen column named by its letter': mutate((s) => { s.tabs[0].frozen = { col: 'B' }; }),
  'a frozen row and column with an unknown key': mutate((s) => { s.tabs[0].frozen = { row: 0, rows: 2 }; }),
  'merged cells that are no list': mutate((s) => { s.tabs[0].merges = { r1: 0, c1: 0, r2: 1, c2: 1 }; }),
  'a merged cell written as a reference': mutate((s) => { s.tabs[0].merges = ['B2:D4']; }),
  'a merged cell of a single cell': mutate((s) => { s.tabs[0].merges = [{ r1: 3, c1: 3, r2: 3, c2: 3 }]; }),
  'a merged cell that is reversed': mutate((s) => { s.tabs[0].merges = [{ r1: 5, c1: 1, r2: 3, c2: 3 }]; }),
  'a merged cell past the last row a sheet has': mutate((s) => { s.tabs[0].merges = [{ r1: 0, c1: 0, r2: model.SHEET_LIMITS.maxRows, c2: 0 }]; }),
  'a merged cell with an unknown key': mutate((s) => { s.tabs[0].merges = [{ r1: 0, c1: 0, r2: 1, c2: 1, run: 1 }]; }),
  'two merged cells that overlap': mutate((s) => { s.tabs[0].merges = [{ r1: 10, c1: 1, r2: 12, c2: 3 }, { r1: 12, c1: 3, r2: 13, c2: 4 }]; }),
  'merged cells that cover more cells than a sheet may fill': mutate((s) => { s.tabs[0].merges = [{ r1: 0, c1: 0, r2: 999, c2: 400 }]; }),
  'charts that are no list': mutate((s) => { s.tabs[0].charts = { id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }; }),
  'more charts than a tab has': mutate((s) => { s.tabs[0].charts = Array.from({ length: model.SHEET_LIMITS.maxCharts + 1 }, (_, i) => ({ id: `c${i}`, type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 })); }),
  'a chart of an unknown type': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'radar', r1: 0, c1: 0, r2: 1, c2: 1 }]; }),
  'a chart without a type': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', r1: 0, c1: 0, r2: 1, c2: 1 }]; }),
  'a chart whose range is written as a reference': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', range: 'A1:C10' }]; }),
  'a chart whose range is reversed': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 5, c1: 0, r2: 1, c2: 1 }]; }),
  'a chart past the last row a sheet has': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: model.SHEET_LIMITS.maxRows, c2: 1 }]; }),
  'a chart with a row that is no whole number': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0.5, c1: 0, r2: 1, c2: 1 }]; }),
  'a chart with an unknown key': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, script: 'x' }]; }),
  'a chart whose title is too long': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, title: 'x'.repeat(model.SHEET_LIMITS.maxChartTitle + 1) }]; }),
  'a chart whose axis label is too long': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, xLabel: 'x'.repeat(model.SHEET_LIMITS.maxChartTitle + 1) }]; }),
  'a chart whose axis label is a number': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, yLabel: 5 }]; }),
  'a chart whose title is no text': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, title: { a: 1 } }]; }),
  'a chart whose id is no text': mutate((s) => { s.tabs[0].charts = [{ id: 7, type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1 }]; }),
  'a chart with a grow flag that is text': mutate((s) => { s.tabs[0].charts = [{ id: 'c1', type: 'bar', r1: 0, c1: 0, r2: 1, c2: 1, grow: 'yes' }]; }),
  'a chart that is a text': mutate((s) => { s.tabs[0].charts = ['bar']; }),
  'a wrap flag that is text': mutate((s) => { s.tabs[0].cells.A1.w = 'yes'; }),
  'an empty tab name': mutate((s) => { s.tabs[0].name = ''; }),
  'a tab name that is too long': mutate((s) => { s.tabs[0].name = 'x'.repeat(model.SHEET_LIMITS.maxTabName + 1); }),
  'a tab name a reference cannot carry': mutate((s) => { s.tabs[0].name = 'a:b'; }),
  'two tabs of the same name': mutate((s) => { s.tabs[1].name = 'sheet1'; }),
  'an "active" that is no position': mutate((s) => { s.active = -1; }),
};
const appSays = (text) => model.readSheet(text).sheet !== null;
const centralSays = (text) => central.sheetTextProblem(text) === null;
const wrongValid = Object.keys(VALID).filter((k) => !(appSays(VALID[k]) && centralSays(VALID[k])));
check('valid sheets pass the app\'s validator and the server\'s check alike', wrongValid.length === 0, wrongValid.join('; '));
const wrongBroken = Object.keys(BROKEN).filter((k) => appSays(BROKEN[k]) || centralSays(BROKEN[k]));
check(`${Object.keys(BROKEN).length} broken sheets are refused by both, each one`, wrongBroken.length === 0, wrongBroken.map((k) => `${k}: app ${appSays(BROKEN[k]) ? 'accepts' : 'refuses'}, server ${centralSays(BROKEN[k]) ? 'accepts' : 'refuses'}`).join('; '));
check('the server\'s limits of a sheet\'s shape are the model\'s', ['maxTabs', 'maxRows', 'maxCols', 'maxTabCells', 'maxText', 'maxTabName', 'maxMerges', 'maxMergedCells', 'maxCharts', 'maxChartTitle'].every((k) => central.LIMITS[k] === model.SHEET_LIMITS[k] && Number.isFinite(central.LIMITS[k])), JSON.stringify(central.LIMITS));
check('a sheet has no size cap of its own in the app; what is SENT is bounded by the server\'s record size, the same 16 MB the home server keeps and the sync engine does not send past', model.SHEET_LIMITS.maxBytes === undefined && model.SHEET_LIMITS.maxCells === undefined && central.LIMITS.maxBytes === 16 * 1024 * 1024 && /export const MAX_RECORD_BYTES = 16 \* 1024 \* 1024;/.test(fs.readFileSync(path.join(REPO, 'src/sync/syncEngine.js'), 'utf8')) && /MAX_BODY_BYTES = 16 \* 1024 \* 1024/.test(fs.readFileSync(path.join(REPO, 'backend/sync_store.py'), 'utf8')));
check('a text over the size cap is refused before it is parsed', central.sheetTextProblem(' '.repeat(central.LIMITS.maxBytes + 1)) === 'it is larger than 16 MB, the largest sheet that can be shared');
check('content that is not text is refused', central.sheetTextProblem({ format: 'jacarium-sheet' }) !== null && central.sheetTextProblem(undefined) !== null && central.sheetTextProblem(12) !== null);
const SECRET = 'zebra-PAYLOAD-marker';
const quoting = Object.values(BROKEN).concat([mutate((s) => { s[SECRET] = 1; }), mutate((s) => { s.tabs[0].cells.A1[SECRET] = 1; }), mutate((s) => { s.tabs[0].name = `${SECRET}:`; }), mutate((s) => { s.tabs[0].cells[SECRET] = { v: 1 }; })]).map((t) => central.sheetTextProblem(t));
check('a refusal names the rule and never quotes the payload', quoting.every((p) => typeof p === 'string' && p.length < 120 && !p.includes(SECRET) && !/[{}<>]/.test(p)), quoting.filter((p) => !p || p.includes(SECRET)).join('; '));
check('a document without a kind is not looked at; kind "sheet" must be a valid sheet; another kind is refused', central.documentKindProblem({ title: 'Note', content: '# Note' }) === null && central.documentKindProblem({ title: 'Note', kind: null, content: SHEET_TEXT }) === null && central.documentKindProblem({ kind: 'sheet', content: SHEET_TEXT }) === null && /^The sheet cannot be shared: /.test(central.documentKindProblem({ kind: 'sheet', content: '# Note' })) && central.documentKindProblem({ kind: 'board', content: '' }) === 'Unknown kind of document' && central.documentKindProblem({ kind: { toString() { throw new Error('x'); } }, content: '' }) === 'Unknown kind of document');
check('nothing in the check evaluates anything: no eval, no Function, no require of the payload', !/\beval\s*\(|new\s+Function\b|require\s*\(\s*[^'"]/.test(fs.readFileSync(path.join(SERVER_DIR, 'sheet-payload.js'), 'utf8')));
const handlers = fs.readFileSync(path.join(SERVER_DIR, 'sync-handlers.js'), 'utf8'); const routes = fs.readFileSync(path.join(SERVER_DIR, 'api-routes.js'), 'utf8');
check('both upload paths run the check before anything is queued, and an unexpected failure goes through client-errors.js', /documentKindProblem\(document\)[\s\S]*pushBounded\(messageQueue\.documents, message\)/.test(handlers.slice(handlers.indexOf('function handleDocumentUpload'), handlers.indexOf('function handleWorkflowUpload'))) && /clientError\(error, 'The document upload failed'/.test(handlers) && /documentKindProblem\(document\)[\s\S]*?pushBounded\(messageQueue\.documents,\s*message\)[\s\S]*?sendServerError\(res, error, 'The document upload failed'/.test(routes));

// ---------------------------------------------------------------------------------------------------------------
// B. a real server
// ---------------------------------------------------------------------------------------------------------------
async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}
const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-sheet-upload-test-'));
const server = spawn('node', ['server.js'], { cwd: SERVER_DIR, env: { ...process.env, PORT: String(port), DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
const base = `http://127.0.0.1:${port}`;
let up = false;
for (let i = 0; i < 100 && !up; i++) {
  try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not listening yet */ }
  if (!up) await sleep(100);
}
if (!up) { console.error('server did not start:\n' + serverLog); server.kill('SIGKILL'); process.exit(1); }

async function register(machineId) {
  const r = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ machine_id: machineId }) });
  return (await r.json()).secret;
}
const ALICE = 'alice@test';  // owner
const BOB = 'bob@test';      // Read & Write
const CAROL = 'carol@test';  // Read
const EVE = 'eve@test';      // offline: only ever polls /api/pending
const secrets = {};
for (const id of [ALICE, BOB, CAROL, EVE]) secrets[id] = await register(id);
function connect(machineId) {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, { transports: ['websocket'] });
    const seen = [];
    s.on('documents-update', (d) => seen.push(d));
    s.on('connect', () => s.emit('authenticate', { machine_id: machineId, client_secret: secrets[machineId] }));
    s.on('authenticated', (d) => (d.success ? resolve({ id: machineId, socket: s, seen }) : reject(new Error(d.error))));
  });
}
function emitAndWait(socket, event, payload, okEvent, errEvent) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { socket.off(okEvent, onOk); socket.off(errEvent, onErr); resolve({ kind: 'timeout', d: {} }); }, 3000);
    const onOk = (d) => { clearTimeout(timer); socket.off(errEvent, onErr); resolve({ kind: 'ok', d }); };
    const onErr = (d) => { clearTimeout(timer); socket.off(okEvent, onOk); resolve({ kind: 'err', d }); };
    socket.once(okEvent, onOk); socket.once(errEvent, onErr);
    socket.emit(event, payload);
  });
}
const upload = (c, document) => emitAndWait(c.socket, 'upload-document', { machine_id: c.id, document }, 'upload-success', 'upload-error');
const post = (machineId, document) => fetch(`${base}/api/documents`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client-Secret': secrets[machineId] }, body: JSON.stringify({ machine_id: machineId, document }) });
const pendingFor = async (machineId) => (await fetch(`${base}/api/pending?machine_id=${encodeURIComponent(machineId)}`, { headers: { 'X-Client-Secret': secrets[machineId] } })).json();
const PERMS = { [BOB]: 'write', [CAROL]: 'read' };
const sheetDoc = (extra) => ({ title: 'Cluster capacity', category: 'Kubernetes', kind: 'sheet', ownerId: ALICE, content: SHEET_TEXT, cloudDocumentId: 'sheet-share-1', cloudLastUpdated: Date.now(), permissions: PERMS, ...extra });

let alice, bob, carol;
try {
  alice = await connect(ALICE); bob = await connect(BOB); carol = await connect(CAROL);
  await pendingFor(EVE);   // eve is known to the server but stays offline: uploads queue for her
  const clear = () => [alice, bob, carol].forEach((c) => { c.seen.length = 0; });

  // the owner shares the sheet
  let r = await upload(alice, sheetDoc());
  check('socket: the owner shares a sheet', r.kind === 'ok', JSON.stringify(r.d));
  await sleep(300);
  const got = (c) => c.seen.flatMap((d) => d.documents);
  check('...the members receive it: kind "sheet", its category, and the content byte for byte', got(bob).length === 1 && got(bob)[0].kind === 'sheet' && got(bob)[0].content === SHEET_TEXT && got(bob)[0].category === 'Kubernetes' && got(bob)[0].ownerId === ALICE && got(carol).length === 1 && got(carol)[0].content === SHEET_TEXT, JSON.stringify(got(bob)).slice(0, 300));
  check('...and what they received is a sheet the app opens', model.readSheet(got(bob)[0].content).sheet.tabs[1].name === 'Node pools');
  let queued = await pendingFor(EVE);
  check('...it is queued for the offline member, the same', queued.documents.length === 1 && queued.documents[0].kind === 'sheet' && queued.documents[0].content === SHEET_TEXT, JSON.stringify(queued.documents).slice(0, 200));
  clear();

  // a later version of the whole sheet: the owner over REST, the write member over the socket
  const v2 = model.serializeSheet(ops.setCellInput(sheet, 0, 1, 1, '16'));
  let res = await post(ALICE, sheetDoc({ content: v2 }));
  check('REST: the owner\'s newer whole sheet is accepted', res.status === 200, `${res.status} ${await res.clone().text()}`);
  queued = await pendingFor(EVE);
  check('...and queued with the new content', queued.documents.length === 1 && queued.documents[0].content === v2 && queued.documents[0].kind === 'sheet');
  const v3 = model.serializeSheet(ops.setCellInput(sheet, 0, 2, 1, '9'));
  r = await upload(bob, sheetDoc({ content: v3 }));
  check('socket: a Read & Write member\'s "Sync Changes" of the sheet is accepted (the documents\' rule)', r.kind === 'ok', JSON.stringify(r.d));
  await sleep(300);
  check('...and reaches the owner with the owner still the owner', got(alice).some((d) => d.content === v3 && d.ownerId === ALICE && d.kind === 'sheet'));
  r = await upload(carol, sheetDoc({ content: v3 }));
  check('socket: a Read member\'s upload of the sheet is refused', r.kind === 'err', JSON.stringify(r.d));
  res = await post(CAROL, sheetDoc({ content: v3 }));
  check('REST: ...and refused there too (403)', res.status === 403, String(res.status));
  await pendingFor(EVE); await sleep(200); clear();

  // broken sheets, unknown kinds
  const refusedSocket = []; const refusedRest = []; const leaked = [];
  const cases = { ...BROKEN, 'a payload marker in an unknown key': mutate((s) => { s[SECRET] = 1; }) };
  for (const [name, text] of Object.entries(cases)) {
    if (name === 'more cells than a sheet may hold') continue;   // (megabytes: checked in-process above)
    const a = await upload(alice, sheetDoc({ content: text }));
    if (a.kind !== 'err' || !/^The sheet cannot be shared: /.test(a.d.error || '')) refusedSocket.push(`${name}: ${a.kind} ${JSON.stringify(a.d)}`);
    const b = await post(ALICE, sheetDoc({ content: text }));
    const body = await b.text();
    if (b.status !== 400 || !/The sheet cannot be shared: /.test(body)) refusedRest.push(`${name}: ${b.status} ${body}`);
    if ((a.d.error || '').includes(SECRET) || body.includes(SECRET)) leaked.push(name);
  }
  check(`socket: ${Object.keys(cases).length - 1} broken sheets are refused with "The sheet cannot be shared: ..."`, refusedSocket.length === 0, refusedSocket.join(' | '));
  check('REST: ...and answered 400 with the same reason', refusedRest.length === 0, refusedRest.join(' | '));
  check('...no answer quotes the payload', leaked.length === 0, leaked.join(', '));
  r = await upload(alice, sheetDoc({ content: { format: 'jacarium-sheet' } }));
  check('a sheet whose content is not text is refused', r.kind === 'err' && /not text/.test(r.d.error), JSON.stringify(r.d));
  r = await upload(alice, sheetDoc({ kind: 'macro' }));
  res = await post(ALICE, sheetDoc({ kind: ['sheet'] }));
  check('a kind the server does not know is refused on both paths', r.kind === 'err' && r.d.error === 'Unknown kind of document' && res.status === 400, `${JSON.stringify(r.d)} ${res.status}`);
  await sleep(300);
  queued = await pendingFor(EVE);
  check('nothing of all that reached a member or the queue', got(alice).length === 0 && got(bob).length === 0 && got(carol).length === 0 && queued.documents.length === 0, `alice=${got(alice).length} bob=${got(bob).length} carol=${got(carol).length} queued=${queued.documents.length}`);
  check('the server went on running, and logged no error id for a refusal it wrote itself', (await fetch(`${base}/api/health`)).ok && !/error id/.test(serverLog), serverLog.slice(-400));

  // documents are untouched
  r = await upload(alice, { title: 'Runbook', category: 'Kubernetes', ownerId: ALICE, content: '# Runbook\n', cloudDocumentId: 'doc-share-1', cloudLastUpdated: Date.now(), permissions: PERMS });
  check('a plain document still goes through', r.kind === 'ok', JSON.stringify(r.d));
  r = await upload(alice, { title: 'Notes on a format', ownerId: ALICE, content: '{"format":"jacarium-sheet","version":99}', cloudDocumentId: 'doc-share-2', cloudLastUpdated: Date.now() });
  check('...also one whose text looks like a sheet: without the kind it is a document, not checked as a sheet', r.kind === 'ok', JSON.stringify(r.d));
  await sleep(300);
  check('...both delivered without a kind', got(bob).length === 2 && got(bob).every((d) => d.kind === undefined));
  await pendingFor(EVE); clear();

  // the owner stops sharing the sheet
  r = await emitAndWait(bob.socket, 'remove-document', { machine_id: BOB, ownerId: ALICE, title: 'Cluster capacity' }, 'removal-success', 'removal-error');
  check('a member cannot stop the sharing of the owner\'s sheet', r.kind === 'err', JSON.stringify(r.d));
  r = await emitAndWait(alice.socket, 'remove-document', { machine_id: ALICE, ownerId: ALICE, title: 'Cluster capacity' }, 'removal-success', 'removal-error');
  await sleep(300);
  check('the owner stops sharing: the removal reaches the members, as for a document', r.kind === 'ok' && got(bob).some((d) => d._type === 'removal' && d.title === 'Cluster capacity' && d.ownerId === ALICE) && got(carol).some((d) => d._type === 'removal'), `${JSON.stringify(r.d)} ${JSON.stringify(got(bob))}`);
  queued = await pendingFor(EVE);
  check('...and is queued for the offline member', queued.documents.some((d) => d._type === 'removal' && d.title === 'Cluster capacity'));
} catch (error) {
  check('unexpected error', false, error.stack || String(error));
} finally {
  for (const c of [alice, bob, carol]) { try { c?.socket?.close(); } catch { /* ignore */ } }
  server.kill('SIGTERM');
  await sleep(300);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.pass);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('--- server log tail ---\n' + serverLog.slice(-3000));
process.exit(failed.length ? 1 : 0);
