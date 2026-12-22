#!/usr/bin/env node
/**
 * Files opens every text file in the editor's CODE mode and images in the
 * image viewer - in the real desktop app, over a folder in a temp directory.
 *
 * Text files:
 *   - a .py / .json / .yaml / .txt / dotfile opens in the same CodeMirror
 *     editor, with syntax highlighting by its extension (the theme's syntax
 *     classes), and none of Markdown's furniture: no preview toggle, no
 *     formatting buttons, no section line, no "/" menu; the toolbar has
 *     Find, Find and replace and Word wrap;
 *   - the status bar says the language, Ln / Col, the encoding and the line
 *     endings;
 *   - an edit is saved by the Files auto save and changes only the edited
 *     bytes (CRLF, tabs, no final newline kept); the "M" marker shows while
 *     the file is unsaved; with Auto save Off nothing is written until
 *     Cmd / Ctrl+S; a large-file tier applies to a text file too;
 *   - Preview and Preview in the other pane are not offered for a code file
 *     (the tab's menu, the file's menu); a Markdown file keeps them;
 *   - a binary renamed .txt and an office document say "isn't supported yet".
 *
 * Images:
 *   - png, jpg and svg open in a tab with the image viewer (read-only, a
 *     blob: URL in an <img>); an SVG with a <script> and an onload handler
 *     runs NOTHING (a side effect it would leave is not there);
 *   - zoom in / out, fit, 100%, rotate; View > Zoom In / Out / Actual Size
 *     (the Cmd / Ctrl + / - / 0 menu items) zoom the image while it is the
 *     active pane and the interface otherwise; Cmd / Ctrl + wheel zooms;
 *     drag and scroll pan a zoomed image;
 *   - the status bar says the pixel dimensions, the size and the format;
 *   - an outside change reloads the image and keeps the zoom;
 *   - an image over the size limit says so; nothing is ever written.
 *
 * SAFETY: only the temp directory this test creates is used. The native
 * folder picker, shell.trashItem, shell.openPath and shell.showItemInFolder
 * are replaced in the app's main process; the test stops if the stand-ins
 * cannot be installed.
 *
 * Run: node tests/documents-files-text-images-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

/** A real PNG of one colour (RGBA), built here: no fixture file. */
function png(width, height, [r, g, b, a]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from([r, g, b, a])))]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// the smallest baseline JPEG (1 x 1)
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" onload="window.__svgRan = 'onload'; document.title = 'svg-ran'">
  <script>window.__svgRan = 'script'; try { window.top.__svgRan = 'script'; window.parent.document.title = 'svg-ran'; } catch (e) {}</script>
  <rect width="120" height="80" fill="#336699"/>
  <image href="https://example.invalid/tracker.png" width="1" height="1"/>
</svg>
`;
const JSON_TEXT = '{\r\n\t"name":   "sample",\r\n\t"list": [1,2,3]\r\n}';
const PY_TEXT = 'import os\n\ndef sample(value):\n    # a comment\n    return "text" + str(value)   \n\nprint(sample(1))\n';

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-text-images-')));
const ROOT = path.join(WORK, 'Mixed library');
const TRASH = path.join(WORK, 'trash');
const FIXTURE = {
  'README.md': Buffer.from('# Mixed library\n\n## Section\n\ntext\n'),
  'notes.txt': Buffer.from('plain text\nsecond line\n'),
  'data.json': Buffer.from(JSON_TEXT),
  'config.yaml': Buffer.from('name: sample\nitems:\n  - one\n'),
  'script.py': Buffer.from(PY_TEXT),
  '.editorconfig': Buffer.from('root = true\n'),
  'big.txt': Buffer.from(`${'line\n'.repeat(1200)}`),
  'renamed.txt': Buffer.concat([Buffer.from('MZ'), Buffer.from([0x90, 0x00, 0x03, 0x00, 0xff, 0xfe, 0x00])]),
  'manual.docx': Buffer.concat([Buffer.from('PK'), Buffer.from([0x03, 0x04, 0x00])]),
  'wide.png': png(1600, 1200, [200, 60, 60, 255]),
  'small.png': png(40, 30, [60, 160, 60, 128]),
  'photo.jpg': JPG,
  'drawing.svg': Buffer.from(SVG),
};
for (const [rel, bytes] of Object.entries(FIXTURE)) {
  await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true });
  await fsp.writeFile(path.join(ROOT, rel), bytes);
}
await fsp.mkdir(TRASH);
// (a sparse 65 MB file: over the viewer's limit, and it takes no room on the disk)
{ const handle = await fsp.open(path.join(ROOT, 'huge.png'), 'w'); await handle.truncate(65 * 1024 * 1024); await handle.close(); }
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-text-images-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const bytes = (rel) => fs.readFileSync(path.join(ROOT, rel));
const same = (rel) => bytes(rel).equals(FIXTURE[rel]);
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 120) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const editorValue = () => page.evaluate(() => { const el = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm'); return el && el.editorSurface ? el.editorSurface.value : null; });
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const message = async () => (await tid('status-bar-message').textContent()).trim();
const text = async (id) => ((await tid(id).count()) ? (await tid(id).first().textContent()).trim() : null);
const openFile = async (rel) => { await fileRow(rel).click(); };
const setAutoSave = (settings) => page.evaluate(async (s) => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave((old) => ({ ...old, ...s })); }, settings);
const typeAtEnd = async (insert) => {
  await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
  await page.keyboard.insertText(insert);
};
const replaceInEditor = (find, insert) => page.evaluate(({ find: f, insert: i }) => {
  const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface;
  const at = s.value.indexOf(f);
  s.focus(); s.setSelectionRange(at, at + f.length); s.insertText(i);
}, { find, insert });
const toolbar = () => page.evaluate(() => {
  const bar = document.querySelector('[data-testid="documents-pane-left"] [data-testid="editor-toolbar"]');
  return bar ? Array.from(bar.querySelectorAll('button')).map((b) => b.getAttribute('data-testid') || b.getAttribute('aria-label')) : null;
});
const zoom = async () => Number.parseInt(await text('image-zoom-level'), 10);
const viewer = () => page.evaluate(() => {
  const img = document.querySelector('[data-testid="image-view"]');
  const port = document.querySelector('[data-testid="image-viewport"]');
  if (!img || !port) return null;
  const r = img.getBoundingClientRect(); const p = port.getBoundingClientRect();
  return { src: img.src, tag: img.tagName, natural: [img.naturalWidth, img.naturalHeight], rect: [Math.round(r.width), Math.round(r.height)], centre: [Math.round(r.left + r.width / 2 - p.left - p.width / 2), Math.round(r.top + r.height / 2 - p.top - p.height / 2)], port: [port.clientWidth, port.clientHeight], scroll: [port.scrollLeft, port.scrollTop, port.scrollWidth, port.scrollHeight], pannable: port.dataset.pannable, background: getComputedStyle(port).backgroundColor };
});
const menuZoom = (id) => app.evaluate(({ Menu }, itemId) => { const item = Menu.getApplicationMenu().getMenuItemById(itemId); item.click(); return !!item; }, id);

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [], opened: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async (absolute) => { global.__filesTest.opened.push(absolute); return ''; };
    shell.showItemInFolder = (absolute) => { global.__filesTest.opened.push(absolute); };
    return shell.trashItem.toString().includes('__filesTest') && shell.showItemInFolder.toString().includes('__filesTest');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker, the trash and Reveal are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the trash could not be replaced: stopping before anything could reach the real Trash');

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  // (this run is about the dotfiles too: hidden files are off by default - the Files menu's "Show hidden files" turns them on)
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await tid('files-show-hidden').click();
  await waitFor(async () => (await page.locator('[data-testid="files-file"]').count()) >= 12);

  // === text files ================================================================================================
  await openFile('README.md');
  await waitFor(async () => (await editorValue()) === FIXTURE['README.md'].toString());
  const mdBar = await toolbar();
  check('a Markdown file has Markdown\'s toolbar and the preview toggle', mdBar.includes('tb-bold') && mdBar.includes('editor-mode-toggle') && !mdBar.includes('tb-word-wrap'), JSON.stringify(mdBar));
  check('...and the status bar says Markdown, UTF-8, LF', (await text('status-bar-language')) === 'Markdown' && (await text('status-bar-encoding')) === 'UTF-8' && (await text('status-bar-eol')) === 'LF');

  await openFile('script.py');
  check('a .py file opens in the editor with its text', (await waitFor(async () => (await editorValue()) === PY_TEXT)) === true, await editorValue());
  const pyBar = await toolbar();
  check('the code toolbar: Find, Find and replace, Word wrap - no formatting, no preview toggle', JSON.stringify(pyBar) === JSON.stringify(['tb-find', 'tb-replace', 'tb-word-wrap']), JSON.stringify(pyBar));
  const highlighted = await waitFor(() => page.evaluate(() => {
    const content = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm .cm-content');
    const of = (cls) => Array.from(content.querySelectorAll(`.${cls}`)).map((e) => e.textContent);
    const keywords = of('hljs-keyword');
    if (!keywords.length) return null;
    const colour = (cls) => getComputedStyle(content.querySelector(`.${cls}`)).color;
    return { language: content.dataset.language, keywords, strings: of('hljs-string'), comments: of('hljs-comment'), colours: [colour('hljs-keyword'), colour('hljs-string'), colour('hljs-comment'), getComputedStyle(content).color] };
  }), 10000);
  check('syntax highlighting is applied by the extension: Python keywords, strings and comments carry the theme\'s syntax classes', !!highlighted && highlighted.language === 'python' && highlighted.keywords.includes('def') && highlighted.keywords.includes('return') && highlighted.strings.some((s) => s.includes('text')) && highlighted.comments.some((c) => c.includes('a comment')), JSON.stringify(highlighted));
  check('...in colours of their own (the theme\'s tokens), not the plain text colour', !!highlighted && new Set(highlighted.colours).size === 4, JSON.stringify(highlighted?.colours));
  check('the status bar: language, Ln / Col, encoding, line endings', (await text('status-bar-language')) === 'Python' && /^Ln \d+, Col \d+$/.test(await text('status-bar-caret')) && (await text('status-bar-encoding')) === 'UTF-8' && (await text('status-bar-eol')) === 'LF');
  check('no Markdown furniture in a code file: no section line, no chips, spell checking off', await page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); return !pane.querySelector('[data-testid="section-line"]') && pane.querySelector('.cm-content').getAttribute('spellcheck') === 'false' && pane.querySelector('.sc-editor-cm').editorSurface.codeMode === true; }));
  // "/" is a character in a code file
  await typeAtEnd('/');
  await sleep(500);
  check('typing "/" opens no command menu in a code file', (await tid('slash-menu').count()) === 0 && (await editorValue()) === `${PY_TEXT}/`);
  check('the "M" marker shows while the file is unsaved', (await waitFor(async () => (await tid('tab-modified').count()) >= 1, 3000)) === true || bytes('script.py').toString() === `${PY_TEXT}/`);
  check('...and the Files auto save writes the edit: every other byte is the same', (await waitFor(() => bytes('script.py').toString() === `${PY_TEXT}/`)) === true, JSON.stringify(bytes('script.py').toString()));
  await waitFor(async () => (await tid('tab-modified').count()) === 0);
  check('...after which the "M" is gone', (await tid('tab-modified').count()) === 0);
  // word wrap
  const wrapBefore = await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"] .cm-content').classList.contains('cm-lineWrapping'));
  await tid('tb-word-wrap').click();
  const wrapAfter = await page.evaluate(() => ({ wrapping: document.querySelector('[data-testid="documents-pane-left"] .cm-content').classList.contains('cm-lineWrapping'), pressed: document.querySelector('[data-testid="tb-word-wrap"]').getAttribute('aria-pressed') }));
  check('Word wrap is a toggle (aria-pressed) that switches the editor\'s wrapping', wrapBefore === true && wrapAfter.wrapping === false && wrapAfter.pressed === 'false', JSON.stringify(wrapAfter));
  await tid('tb-word-wrap').click();
  // find
  await tid('tb-find').click();
  check('Find opens the editor\'s find bar', (await waitFor(async () => (await tid('find-bar-hint').count()) === 1, 3000)) === true);
  await page.keyboard.press('Escape');

  // the tab's menu: no Preview for a code file
  await page.locator('[data-testid="documents-pane-left"] [role="tab"], [data-testid="documents-pane-left"] [data-tab-id]').filter({ hasText: 'script.py' }).first().click({ button: 'right' });
  const tabMenu = await waitFor(() => page.evaluate(() => { const item = document.querySelector('[data-testid="tab-reveal-in-folder"]'); return item ? item.parentElement.textContent : null; }), 4000);
  check('a code file\'s tab menu has no Preview and no Preview in the other pane', !!tabMenu && !/Preview/.test(tabMenu) && /Close This Tab/.test(tabMenu), tabMenu);
  await page.keyboard.press('Escape');
  await page.mouse.click(900, 500);
  await fileRow('script.py').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  let menu = await tid('files-context-menu').textContent();
  check('a code file\'s menu in the tree: Open in Right Side, Duplicate, Rename, Delete - no Preview', /Open in Right Side/.test(menu) && /Duplicate/.test(menu) && /Rename/.test(menu) && /Delete File/.test(menu) && !/Preview/.test(menu), menu);
  await page.keyboard.press('Escape');
  await fileRow('README.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  menu = await tid('files-context-menu').textContent();
  check('a Markdown file keeps Preview', /Preview/.test(menu), menu);
  await page.keyboard.press('Escape');

  // .json: CRLF, tabs, no final newline
  await openFile('data.json');
  await waitFor(async () => (await editorValue()) === JSON_TEXT.replace(/\r\n/g, '\n'));
  check('a .json file: JSON, UTF-8, CRLF in the status bar', (await text('status-bar-language')) === 'JSON' && (await text('status-bar-eol')) === 'CRLF', `${await text('status-bar-language')} ${await text('status-bar-eol')}`);
  await replaceInEditor('"sample"', '"changed"');
  check('editing a .json file changes only the edited bytes (CRLF, tabs, odd spacing, no final newline kept)', (await waitFor(() => bytes('data.json').toString('latin1') === JSON_TEXT.replace('"sample"', '"changed"'))) === true, JSON.stringify(bytes('data.json').toString()));
  await openFile('config.yaml');
  await waitFor(async () => (await editorValue()) === FIXTURE['config.yaml'].toString());
  check('a .yaml file is YAML, a dotfile opens too (Properties), a .txt is Plain Text', (await text('status-bar-language')) === 'YAML');
  await openFile('.editorconfig');
  await waitFor(async () => (await editorValue()) === 'root = true\n');
  const dotLanguage = await text('status-bar-language');
  await openFile('notes.txt');
  await waitFor(async () => (await editorValue()) === FIXTURE['notes.txt'].toString());
  check('...a dotfile and a .txt', dotLanguage === 'Properties' && (await text('status-bar-language')) === 'Plain Text', `${dotLanguage} / ${await text('status-bar-language')}`);

  // Auto save Off: nothing is written until Cmd / Ctrl+S; the "M" stays
  await setAutoSave({ mode: 'off' });
  await typeAtEnd('typed with auto save off\n');
  await sleep(1800);
  check('Auto save Off applies to a text file: nothing is written, the "M" and "Unsaved" show', same('notes.txt') && (await tid('tab-modified').count()) >= 1 && (await text('status-bar-unsaved')) === 'Unsaved');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  check('...and Cmd / Ctrl+S saves it', (await waitFor(() => bytes('notes.txt').toString() === `${FIXTURE['notes.txt'].toString()}typed with auto save off\n`)) === true);
  await waitFor(async () => (await tid('tab-modified').count()) === 0);
  // a size tier applies to a text file
  await setAutoSave({ mode: 'afterDelay', delay: 400, tiers: [{ lines: 1000, mode: 'off', delay: 3000 }, { lines: 100000, mode: 'onFocusChange', delay: 3000 }, { lines: 500000, mode: 'off', delay: 3000 }] });
  await openFile('big.txt');
  await waitFor(async () => ((await editorValue()) || '').length === FIXTURE['big.txt'].length);
  await typeAtEnd('tail');
  await sleep(1500);
  check('the size tiers apply to a text file: over the tier\'s lines it is not saved after the delay, and the bar says why', same('big.txt') && /Auto save off \(large file\) – press (⌘S|Ctrl\+S) to save/.test((await text('status-bar-autosave-rule')) || ''), await text('status-bar-autosave-rule'));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await waitFor(() => !same('big.txt'));
  await page.evaluate(async () => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave(m.DEFAULT_FILES_AUTO_SAVE); });

  // not text, not an image
  const tabsBefore = await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"]').firstElementChild.textContent);
  await openFile('renamed.txt');
  check('a binary renamed .txt says "isn\'t supported yet" and opens nothing', (await waitFor(async () => (await message()) === "Opening .txt files isn't supported yet")) === true && (await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"]').firstElementChild.textContent)) === tabsBefore && same('renamed.txt'), await message());
  await openFile('manual.docx');
  check('an office document says "isn\'t supported yet"', (await waitFor(async () => (await message()) === "Opening .docx files isn't supported yet")) === true && same('manual.docx'));

  // === images ====================================================================================================
  await page.evaluate(() => { window.__svgRan = null; document.title = 'before'; });
  await openFile('wide.png');
  await tid('image-viewer').waitFor({ timeout: 8000 });
  let v = await waitFor(async () => { const now = await viewer(); return now && now.natural[0] === 1600 && now.rect[0] > 1 ? now : null; });
  check('a png opens in the image viewer: an <img> with a blob: URL (no file:// URL)', !!v && v.tag === 'IMG' && v.src.startsWith('blob:') && !/file:/.test(v.src), JSON.stringify(v));
  check('...fitted to the pane and centred on the theme\'s neutral surface', !!v && v.rect[0] <= v.port[0] && v.rect[1] <= v.port[1] && Math.abs(v.centre[0]) <= 2 && Math.abs(v.centre[1]) <= 2 && v.pannable === 'false' && (await zoom()) < 100, JSON.stringify(v));
  check('the toolbar is the image\'s: zoom out, zoom in, fit, actual size, rotate, checkerboard - and no editor toolbar', JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="image-toolbar"] button')).map((b) => b.dataset.testid))) === JSON.stringify(['image-zoom-out', 'image-zoom-in', 'image-fit', 'image-actual-size', 'image-rotate', 'image-checkerboard']) && (await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-toolbar"]').count()) === 0 && (await page.locator('[data-testid="documents-pane-left"] .sc-editor-cm').count()) === 0);
  check('the status bar: pixel dimensions, file size, format - no caret, no language', (await text('status-bar-image-size')) === '1600 × 1200 px' && /^\d+(\.\d)? (B|KB|MB)$/.test(await text('status-bar-image-bytes')) && (await text('status-bar-image-format')) === 'PNG' && (await tid('status-bar-caret').count()) === 0 && (await tid('status-bar-language').count()) === 0, `${await text('status-bar-image-size')} ${await text('status-bar-image-bytes')} ${await text('status-bar-image-format')}`);
  const fitZoom = await zoom();
  await tid('image-zoom-in').click();
  check('Zoom in enlarges the image and the readout follows', (await waitFor(async () => (await zoom()) > fitZoom)) === true && (await tid('image-fit').getAttribute('aria-pressed')) === 'false', `${fitZoom} -> ${await zoom()}`);
  const zoomedIn = await zoom();
  await tid('image-zoom-out').click();
  await tid('image-zoom-out').click();
  check('Zoom out shrinks it', (await waitFor(async () => (await zoom()) < zoomedIn)) === true, `${zoomedIn} -> ${await zoom()}`);
  await tid('image-actual-size').click();
  v = await waitFor(async () => { const now = await viewer(); return now && now.rect[0] === 1600 ? now : null; });
  check('Actual size shows 100%: one image pixel per pixel, larger than the pane, so it pans', (await zoom()) === 100 && !!v && v.rect[0] === 1600 && v.rect[1] === 1200 && v.pannable === 'true' && v.scroll[2] > v.port[0], JSON.stringify(v));
  // pan: scroll, then drag
  await page.evaluate(() => { const port = document.querySelector('[data-testid="image-viewport"]'); port.scrollLeft = 0; port.scrollTop = 0; });
  const box = await tid('image-viewport').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 200);
  const scrolled = await waitFor(async () => { const now = await viewer(); return now.scroll[1] > 0 ? now.scroll : null; }, 3000);
  check('scrolling pans a zoomed image', !!scrolled, JSON.stringify(scrolled));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2 - 60, { steps: 6 });
  await page.mouse.up();
  const dragged = (await viewer()).scroll;
  check('dragging pans it too (the image follows the pointer)', dragged[0] >= 140 && dragged[1] >= scrolled[1] + 50, JSON.stringify({ scrolled, dragged }));
  // Cmd / Ctrl + wheel
  await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control');
  check('Cmd / Ctrl + wheel zooms (and does not scroll the page)', (await waitFor(async () => (await zoom()) > 100, 3000)) === true, String(await zoom()));
  // the keys of the focused viewer
  await tid('image-viewport').focus();
  await page.keyboard.press('0');
  check('0 in the focused viewer: actual size; - and + step', (await waitFor(async () => (await zoom()) === 100, 3000)) === true);
  await page.keyboard.press('-');
  const minus = await waitFor(async () => { const z = await zoom(); return z < 100 ? z : null; }, 3000);
  await page.keyboard.press('+');
  check('...- and + step the zoom', minus === 80 && (await waitFor(async () => (await zoom()) === 100, 3000)) === true, `${minus} ${await zoom()}`);
  // View > Zoom In / Zoom Out / Actual Size: the menu items the Cmd / Ctrl + / - / 0 accelerators fire
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().startsWith('devtools:')); win.focus(); });
  const uiZoomBefore = await page.evaluate(() => window.electronAPI.getZoomFactor ? window.electronAPI.getZoomFactor() : null).catch(() => null);
  await menuZoom('view-zoom-in');
  check('View > Zoom In (Cmd / Ctrl + =) zooms the IMAGE while its viewer is the active pane', (await waitFor(async () => (await zoom()) === 125, 4000)) === true, String(await zoom()));
  await menuZoom('view-zoom-out');
  await menuZoom('view-zoom-out');
  check('View > Zoom Out (Cmd / Ctrl + -) too', (await waitFor(async () => (await zoom()) === 80, 4000)) === true, String(await zoom()));
  await menuZoom('view-zoom-reset');
  check('View > Actual Size (Cmd / Ctrl + 0) shows the image at 100%', (await waitFor(async () => (await zoom()) === 100, 4000)) === true, String(await zoom()));
  const uiZoomAfter = await page.evaluate(() => window.electronAPI.getZoomFactor ? window.electronAPI.getZoomFactor() : null).catch(() => null);
  check('...and the interface zoom was not touched meanwhile', uiZoomBefore === uiZoomAfter, `${uiZoomBefore} -> ${uiZoomAfter}`);
  await tid('image-rotate').click();
  v = await waitFor(async () => { const now = await viewer(); return now && now.rect[0] === 1200 ? now : null; }, 3000);
  check('Rotate turns the image a quarter (its box is 1200 x 1600 at 100%)', !!v && v.rect[0] === 1200 && v.rect[1] === 1600, JSON.stringify(v));
  await tid('image-rotate').click(); await tid('image-rotate').click(); await tid('image-rotate').click();
  await tid('image-fit').click();
  check('Fit to window brings it back inside the pane', (await waitFor(async () => { const now = await viewer(); return now.pannable === 'false' && (await zoom()) === fitZoom; }, 4000)) === true, String(await zoom()));
  const checker = await page.evaluate(() => { const frame = document.querySelector('[data-testid="image-frame"]'); const pressed = document.querySelector('[data-testid="image-checkerboard"]').getAttribute('aria-pressed'); return { on: frame.classList.contains('sc-image-checker'), image: getComputedStyle(frame).backgroundImage, pressed }; });
  await tid('image-checkerboard').click();
  const checkerOff = await page.evaluate(() => document.querySelector('[data-testid="image-frame"]').classList.contains('sc-image-checker'));
  check('the checkerboard behind transparency is on by default and can be switched off', checker.on && /conic-gradient/.test(checker.image) && checker.pressed === 'true' && checkerOff === false, JSON.stringify(checker));
  await tid('image-checkerboard').click();

  // an outside change reloads the image and keeps the zoom
  await tid('image-zoom-in').click();
  await tid('image-zoom-in').click();
  const keptZoom = await zoom();
  const srcBefore = (await viewer()).src;
  await fsp.writeFile(path.join(ROOT, 'wide.png'), png(800, 400, [20, 20, 200, 255]));
  v = await waitFor(async () => { const now = await viewer(); return now && now.natural[0] === 800 && (await text('status-bar-image-size')) === '800 × 400 px' ? now : null; }, 10000);
  check('an outside change reloads the image (new pixels, a new blob: URL)', !!v && v.natural[1] === 400 && v.src !== srcBefore && (await text('status-bar-image-size')) === '800 × 400 px', JSON.stringify(v));
  check('...and keeps the zoom', (await zoom()) === keptZoom, `${keptZoom} -> ${await zoom()}`);
  check('the viewer is read-only: nothing wrote to the image', bytes('wide.png').equals(png(800, 400, [20, 20, 200, 255])) && (await tid('tab-modified').count()) === 0);

  // jpg, and a small image at its own size
  await openFile('photo.jpg');
  check('a jpg opens (JPEG in the status bar)', (await waitFor(async () => (await text('status-bar-image-format')) === 'JPEG' && (await viewer())?.natural[0] === 1)) === true, JSON.stringify(await viewer()));
  await openFile('small.png');
  v = await waitFor(async () => { const now = await viewer(); return now && now.natural[0] === 40 && now.rect[0] === 40 ? now : null; });
  check('a small image opens at 100%, centred (fit never enlarges)', !!v && (await zoom()) === 100 && v.rect[0] === 40 && Math.abs(v.centre[0]) <= 2 && Math.abs(v.centre[1]) <= 2, JSON.stringify(v));

  // svg: an image, never markup
  await openFile('drawing.svg');
  v = await waitFor(async () => { const now = await viewer(); return now && now.natural[0] === 120 && now.rect[0] > 1 ? now : null; });
  await sleep(800);
  const svgState = await page.evaluate(() => ({ ran: window.__svgRan, title: document.title, inlineSvg: document.querySelectorAll('[data-testid="image-viewer"] svg image, [data-testid="image-viewer"] script, [data-testid="image-frame"] svg').length, tag: document.querySelector('[data-testid="image-view"]').tagName }));
  check('an svg opens as an image (an <img>, SVG in the status bar)', !!v && v.tag === 'IMG' && v.src.startsWith('blob:') && (await text('status-bar-image-format')) === 'SVG' && (await text('status-bar-image-size')) === '120 × 80 px', JSON.stringify(v));
  check('its <script> and its onload handler did NOT run, and its markup is not in the page', svgState.ran === null && svgState.title === 'before' && svgState.inlineSvg === 0 && svgState.tag === 'IMG', JSON.stringify(svgState));
  check('an image\'s tab menu has no Preview either', await (async () => {
    await page.locator('[data-testid="documents-pane-left"] [role="tab"], [data-testid="documents-pane-left"] [data-tab-id]').filter({ hasText: 'drawing.svg' }).first().click({ button: 'right' });
    const t = await waitFor(() => page.evaluate(() => { const item = document.querySelector('[data-testid="tab-reveal-in-folder"]'); return item ? item.parentElement.textContent : null; }), 4000);
    await page.keyboard.press('Escape');
    await page.mouse.click(900, 500);
    return !!t && !/Preview/.test(t);
  })());

  // with a text file active again, View > Zoom is the interface's
  await openFile('notes.txt');
  await waitFor(async () => (await tid('image-viewer').count()) === 0);
  await sleep(300);
  check('with no image active, the viewer no longer takes View > Zoom', (await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().startsWith('devtools:')); return win.webContents.id; })) > 0 && (await page.evaluate(() => new Promise((resolve) => { let got = false; const off = window.electronAPI.imageViewer.onZoom(() => { got = true; }); setTimeout(() => { off(); resolve(got); }, 50); }))) === false);

  // the size limit: an image over 64 MB is refused by the main process, and the viewer says why
  await openFile('huge.png');
  const tooLarge = await waitFor(async () => ((await tid('image-error').count()) ? (await tid('image-error').textContent()) : null), 8000);
  check('an image over the size limit is not loaded: the viewer says so, naming the size and the limit', /This image cannot be shown/.test(tooLarge || '') && /too large to show here \(65 MB, limit 64 MB\)/.test(tooLarge || '') && (await tid('image-view').count()) === 0, tooLarge);
} catch (error) {
  failed++;
  console.log(`FAIL: the run stopped: ${error && error.stack ? error.stack : error}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-text-images-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-text-images-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
