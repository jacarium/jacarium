#!/usr/bin/env node
/**
 * A Sheet in Files: a .jsheet file (the JSON text of src/utils/sheets/model.js - the very text a sheet of the
 * local database holds as its content), in the desktop app's library (electron/fs-library.cjs) and in the
 * server's (backend/runner/fslib.py). On temp directories only; invented data.
 *
 *  1. the kind: '.jsheet' is 'sheet' - a text kind that is opened, saved and searched - in the three lists that
 *     must agree: the renderer's (src/utils/fileKinds.js), the main process's and the server runner's; it is in
 *     each on purpose (named in the list of sheet extensions), and nothing else became a sheet;
 *  2. the desktop library, for real: New Sheet makes "Untitled.jsheet" holding an empty sheet (a second one gets a
 *     free name); the file is listed, read back byte for byte, saved (formulas, formats, two tabs, widths, a
 *     filter survive a write and a read), saved again only against the version that was read (a change made
 *     outside is a conflict, not an overwrite), renamed keeping its extension, duplicated, moved into a folder,
 *     found by Find in Files' reader, and deleted; a .jsheet that is not a sheet is still read as text - it is
 *     the editor that refuses to open it, never the library that rewrites it;
 *  3. the server runner's library: the same round trip through fslib.FsLibrary (python3, standard library only);
 *  4. the renderer's side of Files (src/storage/fsLibrary.js writeFsDocument) saves a sheet, and the page names
 *     a new sheet file.
 *
 * Run: node tests/sheets-files.test.mjs
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const lib = require(path.join(REPO, 'electron', 'fs-library.cjs'));
const { createFsLibrary, fileKindOf } = lib;
const kinds = await import(path.join(REPO, 'src/utils/fileKinds.js'));
const model = await import(path.join(REPO, 'src/utils/sheets/model.js'));
const ops = await import(path.join(REPO, 'src/utils/sheets/ops.js'));
const formula = await import(path.join(REPO, 'src/utils/sheets/formula.js'));
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

let failures = 0;
function check(name, pass, detail = '') {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${pass || !detail ? '' : ` - ${String(detail).slice(0, 600)}`}`);
}

let sheet = model.emptySheet();
[['Cluster', 'Nodes', 'Share', 'Owner'], ['alpha', '12', '25%', 'Team A'], ['beta', '8', '$5', 'Team B'], ['Total', '=SUM(B2:B3)', '', '']].forEach((row, r) => row.forEach((v, c) => { if (v) sheet = ops.setCellInput(sheet, 0, r, c, v); }));
sheet = ops.toggleFlag(sheet, 0, { r1: 0, c1: 0, r2: 0, c2: 3 }, 'b');
sheet = ops.setBorders(sheet, 0, { r1: 3, c1: 0, r2: 3, c2: 1 }, 'top');
sheet = ops.setAlignment(sheet, 0, { r1: 0, c1: 1, r2: 0, c2: 1 }, 'c');
sheet = ops.setColumnWidth(sheet, 0, 'A', 180);
sheet = ops.setFilter(sheet, 0, { col: 3, q: 'Team' });
sheet = ops.addTab(sheet);
sheet = ops.renameTab(sheet, 1, 'Node pools');
sheet = ops.setCellInput(sheet, 1, 0, 0, '=Sheet1!B4*2');
const TEXT = model.serializeSheet(sheet);
const EMPTY = model.emptySheetText();   // (one empty sheet: every new one has its own tab id)
const sameSheet = (text) => { const { sheet: s } = model.readSheet(text); return !!s && JSON.stringify(s) === JSON.stringify(model.parseSheet(TEXT)) && formula.computeSheet(s).values[1].get('A1') === 40; };

// ---------------------------------------------------------------------------------------------------------------
// 1. the kind, in the three lists
// ---------------------------------------------------------------------------------------------------------------
check('the renderer: .jsheet is the kind "sheet", a text kind (opened, saved, searched), in any case of the name', kinds.fileKindOfPath('Capacity/alpha.jsheet') === 'sheet' && kinds.fileKindOfPath('ALPHA.JSHEET') === 'sheet' && kinds.isTextKind('sheet') && kinds.isSheetPath('a/b.jsheet') && !kinds.isSheetPath('a/b.json') && !kinds.isViewerKind('sheet'));
check('the main process: the same', fileKindOf('alpha.jsheet') === 'sheet' && fileKindOf('ALPHA.JSHEET') === 'sheet' && JSON.stringify(lib.SHEET_EXTENSIONS) === JSON.stringify(['.jsheet']));
check('the two lists of sheet extensions are the same list, and the model\'s extension is in it', JSON.stringify([...kinds.SHEET_EXTENSIONS]) === JSON.stringify([...lib.SHEET_EXTENSIONS]) && kinds.SHEET_EXTENSIONS.includes(model.SHEET_EXTENSION));
check('nothing else became a sheet: .json, .csv, .xlsx, .md, a name that only ends in "jsheet"', ['a.json', 'a.csv', 'a.md', 'jsheet', 'a.jsheet.bak', 'a.sheet'].every((n) => fileKindOf(n) !== 'sheet' && kinds.fileKindOfPath(n) !== 'sheet') && fileKindOf('a.xlsx') === 'binary' && kinds.fileKindOfPath('a.xlsx') === 'binary');
const fslibSource = read('backend/runner/fslib.py');
check('the server runner names the extension on purpose, in its own list, and its kind and text rules use it', /^SHEET_EXTENSIONS = \('\.jsheet',\)$/m.test(fslibSource) && /if ext in SHEET_EXTENSIONS:\s*\n\s*return 'sheet'/.test(fslibSource) && /def is_text_name\(name\):[\s\S]{0,200}'sheet'/.test(fslibSource));
check('...and so does the main process (its text rule accepts the kind by name)', /const SHEET_EXTENSIONS = \['\.jsheet'\];/.test(read('electron/fs-library.cjs')) && /isTextName[\s\S]{0,300}'sheet'/.test(read('electron/fs-library.cjs')));

// ---------------------------------------------------------------------------------------------------------------
// 2. the desktop library
// ---------------------------------------------------------------------------------------------------------------
const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sheets-files-test-')));
const ROOT = path.join(WORK, 'library');
try {
  await fsp.mkdir(path.join(ROOT, 'Capacity'), { recursive: true });
  await fsp.writeFile(path.join(ROOT, 'Capacity', 'runbook.md'), '# Runbook\n');
  const library = createFsLibrary({ root: ROOT, trash: async (absolute) => { await fsp.rm(absolute, { recursive: true }); } });
  const disk = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  const created = await library.createFile('Capacity', 'Untitled.jsheet', EMPTY);
  check('New Sheet: "Capacity/Untitled.jsheet" is made, holding an empty sheet', created.path === 'Capacity/Untitled.jsheet' && disk('Capacity/Untitled.jsheet') === EMPTY && model.readSheet(disk('Capacity/Untitled.jsheet')).sheet.tabs[0].name === 'Sheet1', JSON.stringify(created));
  const second = await library.createFile('Capacity', 'Untitled.jsheet', EMPTY);
  check('a second one gets a free name and stays a sheet', second.path !== created.path && /\.jsheet$/.test(second.path) && fileKindOf(second.path) === 'sheet', second.path);
  const listing = await library.list('Capacity');
  check('it is listed in its folder beside the notes', listing.files.map((f) => f.path).includes('Capacity/Untitled.jsheet') && listing.files.map((f) => f.path).includes('Capacity/runbook.md'), JSON.stringify(listing.files));

  const opened = await library.read('Capacity/Untitled.jsheet');
  check('it is read as text, with a version to save against', opened.content === EMPTY && typeof opened.version === 'string' && opened.version.length > 0, JSON.stringify(opened).slice(0, 200));
  const saved = await library.write('Capacity/Untitled.jsheet', TEXT, { expectedVersion: opened.version });
  check('saving writes the sheet\'s text as it is: the file is that text, byte for byte', saved.saved !== false && disk('Capacity/Untitled.jsheet') === TEXT, JSON.stringify(saved).slice(0, 200));
  const again = await library.read('Capacity/Untitled.jsheet');
  check('read again it is the same sheet: both tabs, the formulas and what they compute, bold, borders, alignment, formats, the width, the filter', again.content === TEXT && sameSheet(again.content) && again.version === saved.version);
  await fsp.writeFile(path.join(ROOT, 'Capacity', 'Untitled.jsheet'), model.serializeSheet(ops.setCellInput(sheet, 0, 1, 1, '99')));
  const clash = await library.write('Capacity/Untitled.jsheet', TEXT, { expectedVersion: saved.version });
  check('a save against the version that was read, after the file changed outside, is a conflict - not an overwrite', clash.conflict === true && clash.ok === false && model.readSheet(disk('Capacity/Untitled.jsheet')).sheet.tabs[0].cells.B2.v === 99);
  const forced = await library.write('Capacity/Untitled.jsheet', TEXT, { force: true });
  check('..."Keep mine" writes it', forced.saved !== false && disk('Capacity/Untitled.jsheet') === TEXT);

  const renamed = await library.rename('Capacity/Untitled.jsheet', model.sheetFileName('cluster-capacity'), { newFile: true });
  check('named in place without an extension it keeps .jsheet (the page adds it: a bare name would have become .md)', renamed.path === 'Capacity/cluster-capacity.jsheet' && disk('Capacity/cluster-capacity.jsheet') === TEXT, JSON.stringify(renamed));
  const copy = await library.duplicate('Capacity/cluster-capacity.jsheet');
  check('Duplicate makes a .jsheet beside it with the same sheet', /^Capacity\/cluster-capacity \(Copy\)\.jsheet$/.test(copy.path) && disk(copy.path) === TEXT, JSON.stringify(copy));
  await library.createFolder('', 'Archive');
  const moved = await library.move(copy.path, 'Archive');
  check('Move to Folder moves it', moved.path === 'Archive/cluster-capacity (Copy).jsheet' && disk(moved.path) === TEXT, JSON.stringify(moved));
  const all = await library.readAll();
  const found = (all.documents || []).find((d) => d.path === 'Capacity/cluster-capacity.jsheet');
  check('Find in Files\' reader hands it over with its text', !!found && found.content === TEXT, JSON.stringify((all.documents || []).map((d) => d.path)));
  await fsp.writeFile(path.join(ROOT, 'Capacity', 'broken.jsheet'), '{"format":"jacarium-sheet","version":9}\n');
  const broken = await library.read('Capacity/broken.jsheet');
  check('a .jsheet that is no sheet is still read as text: the editor refuses it, the library never rewrites it', broken.content === '{"format":"jacarium-sheet","version":9}\n' && model.readSheet(broken.content).sheet === null && /newer version/.test(model.readSheet(broken.content).error));
  await library.remove(second.path);
  check('Delete removes it', !fs.existsSync(path.join(ROOT, second.path)));

  // -------------------------------------------------------------------------------------------------------------
  // 3. the server runner's library
  // -------------------------------------------------------------------------------------------------------------
  const PY_ROOT = path.join(WORK, 'server-library');
  await fsp.mkdir(path.join(PY_ROOT, 'Capacity'), { recursive: true });
  const script = `
import json, sys
sys.path.insert(0, sys.argv[1])
import fslib
root, text, empty = sys.argv[2], sys.argv[3], sys.argv[4]
out = {}
out['kind'] = [fslib.file_kind_of('alpha.jsheet'), fslib.file_kind_of('ALPHA.JSHEET'), fslib.file_kind_of('a.json'), fslib.file_kind_of('a.md')]
out['text'] = [fslib.is_text_name('alpha.jsheet'), fslib.is_text_name('a.png')]
out['extensions'] = list(fslib.SHEET_EXTENSIONS)
library = fslib.FsLibrary(root)
created = library.create_file('Capacity', 'Untitled.jsheet', empty)
out['created'] = created['path']
opened = library.read(created['path'])
out['opened'] = opened['content'] == empty
saved = library.write(created['path'], text, expected_version=opened['version'])
again = library.read(created['path'])
out['same'] = again['content'] == text
out['version'] = again['version'] == saved['version']
with open(root + '/Capacity/Untitled.jsheet', 'rb') as handle:
    out['bytes'] = handle.read().decode('utf-8') == text
clash = library.write(created['path'], empty, expected_version=opened['version'])
out['conflict'] = bool(clash.get('conflict')) and clash.get('ok') is False
with open(root + '/Capacity/Untitled.jsheet', 'rb') as handle:
    out['kept'] = handle.read().decode('utf-8') == text
renamed = library.rename(created['path'], 'cluster-capacity.jsheet', new_file=True)
out['renamed'] = renamed['path']
copy = library.duplicate(renamed['path'])
out['copy'] = copy['path']
out['listed'] = sorted(f['path'] for f in library.list('Capacity')['files'])
print(json.dumps(out))
`;
  const py = spawnSync('python3', ['-I', '-c', script, path.join(REPO, 'backend', 'runner'), PY_ROOT, TEXT, EMPTY], { encoding: 'utf8', timeout: 60000 });
  if (py.error && py.error.code === 'ENOENT') console.log('SKIP: python3 is not installed (the server runner\'s library is not exercised)');
  else {
    let out = null;
    try { out = JSON.parse(py.stdout.trim().split('\n').pop()); } catch { /* reported below */ }
    check('the server runner\'s library runs', !!out, `${py.status} ${py.stderr.slice(-600)}`);
    if (out) {
      check('server: .jsheet is the kind "sheet", a text kind, from the runner\'s own list - the same list as the app\'s', JSON.stringify(out.kind) === JSON.stringify(['sheet', 'sheet', 'text', 'markdown']) && out.text[0] === true && out.text[1] === false && JSON.stringify(out.extensions) === JSON.stringify([...kinds.SHEET_EXTENSIONS]), JSON.stringify(out));
      check('server: New Sheet, read, save, read again: the same text, byte for byte, and the same sheet', out.created === 'Capacity/Untitled.jsheet' && out.opened && out.same && out.bytes && out.version, JSON.stringify(out));
      check('server: a save against an old version is a conflict, and the file is as it was', out.conflict === true && out.kept === true, JSON.stringify(out));
      check('server: rename keeps .jsheet, Duplicate makes a .jsheet, both are listed', out.renamed === 'Capacity/cluster-capacity.jsheet' && /\(Copy\)\.jsheet$/.test(out.copy) && out.listed.length === 2 && out.listed.every((p) => p.endsWith('.jsheet')), JSON.stringify(out));
    }
  }
} finally {
  await fsp.rm(WORK, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------------------------
// 4. the renderer's side
// ---------------------------------------------------------------------------------------------------------------
const fsLibrary = read('src/storage/fsLibrary.js');
check('the renderer saves a sheet file like any text file (writeFsDocument refuses only what is not text)', /if \(!isTextKind\(kind\)\) return Promise\.reject\(new FsLibraryError\('not-text'/.test(fsLibrary) && kinds.isTextKind(kinds.fileKindOfPath('Capacity/alpha.jsheet')));
const page = read('src/components/DocumentsPage.jsx');
check('the page makes a new sheet file "Untitled.jsheet" holding an empty sheet, and a new sheet record with kind "sheet"', /title: sheet \? sheetFileName\('Untitled'\) : 'Untitled', content: sheet \? emptySheetText\(\) : ''/.test(page) && /\.\.\.\(sheet && \{ kind: SHEET_KIND \}\)/.test(page));
check('...renaming a sheet file to a bare name keeps .jsheet', /title: isSheetDocument\(docId\) \? sheetFileName\(newTitle\) : newTitle/.test(page));
check('one editor for both: the pane renders the Sheet editor for a record of kind "sheet" and for a .jsheet file, on the pane\'s own text', /if \(!doc \|\| !isSheetDocument\(doc\)\) return null;/.test(page) && /sheetFor\('left', currentDocument\)/.test(page) && /sheetFor\('right', rightPane\.currentDocument\)/.test(page));

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILED`}`);
process.exit(failures ? 1 : 0);
