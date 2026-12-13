#!/usr/bin/env node
/**
 * Links to a file of Files ([[file:...]], src/utils/fileLinks.js) - and links to a document ([[doc:...]]) written
 * in a file of Files - in the real Documents page (Vite dev server + headless Chromium, playwright-core). Files
 * is an in-memory stand-in for the host's bridge (the tests' seam, window.__JACARIUM_TEST_FS_LIBRARY: no disk,
 * no folder of this machine); the same stand-in serves as the desktop's and the server's bridge, which have
 * one shape (their own answers are proven in tests/fs-library-file-links.test.mjs, tests/runner_file_links.test.py
 * and tests/server_files.test.py).
 *
 * A. in a document of Documents:
 *   - the preview renders a link with the file's NAME (or the custom text), a missing file and a path outside
 *     the folder as a muted "File not found" - and the host is never asked about that path;
 *   - clicking a link opens the file the way the Files tree opens it (it is the shown document, in a tab), and
 *     the tree shows it: its folders open, its row selected; Enter on a focused link does the same;
 *   - a link to a kind that cannot be opened says so in the status bar; a file that went without notice says
 *     "was not found in Files" and its links turn to "File not found";
 *   - the editor shows chips with the name; typing "[[file:" opens the picker over the files (name, with the
 *     folder as secondary text), the arrows move, Enter inserts [[file:<path>]] - escaped where it has to be;
 *     "/file" inserts "[[file:" and opens the picker; Escape leaves the text; Insert > Link to file sits next
 *     to Link to document;
 *   - a file deleted outside (the watcher's event) turns its chip and its link to "File not found".
 * B. in a Markdown FILE of Files, all of the above again - the path is relative to the Files folder, not to
 *    the file; the file itself is not offered - and the DOCUMENT links: "/link", "[[doc:" and Insert > Link to
 *    document open the title search, insert [[doc:<id>]], the chip and the preview show the current title, a
 *    click opens the document in Documents, an unknown id is "Document not found".
 * C. without Files (a browser that has none): "/file" is not a command and Insert has no Link to file; typing
 *    "[[file:" says why there is nothing to pick; a link already in the text is a muted name that says Files
 *    is not available.
 *
 * Writes /tmp/jacarium-file-link-*.png, /tmp/jacarium-file-link-from-files-*.png and
 * /tmp/jacarium-doc-link-from-files-*.png. Synthetic names only.
 * SKIPs like tests/documents-doc-links-live.test.mjs (no Chromium, a busy port, Vite down).
 * Run: node tests/documents-file-links-live.test.mjs      (port FILE_LINKS_TEST_PORT, 5933)
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { pwEditor, pwEditorValue, pwSetEditorText, pwSelect } from './helpers/editor-surface.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.FILE_LINKS_TEST_PORT || 5933);
const shot = (name) => `/tmp/jacarium-${name}.png`;
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 400) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (FILE_LINKS_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]}) - npx playwright install chromium`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const T = '11111111-2222-4333-8444-555555555555';
const GONE = '99999999-8888-4777-8666-555555555555';
const TRIAGE = 'Runbooks/Sample triage.md';
const ROTATION = 'Runbooks/Sample rotation.md';
const IDEA = 'Drafts/Deep/Sample idea.md';
const ODD = 'Drafts/odd [1] 50%.md';
const SOURCE_MD = `# Source\n\nSee [[file:${ROTATION}]] and [[file:README.md|the read me]] and [[file:Runbooks/Removed.md]] and [[file:../outside.md]].\n\nAn archive: [[file:Media/archive.zip]]\n`;
const TRIAGE_MD = `# Triage\n\nNext: [[file:${ROTATION}]] and [[file:${IDEA}|the idea]] and [[file:Runbooks/Removed.md]].\n\nNotes: [[doc:${T}]] and [[doc:${GONE}]].\n`;
const FILES = {
  [TRIAGE]: TRIAGE_MD,
  [ROTATION]: '# Rotation\n\nHello from the rotation file.\n',
  [IDEA]: '# Idea\n\nHello from the idea file.\n',
  [ODD]: '# Odd\n\nHello from the odd file.\n',
  'README.md': '# Readme\n\nHello from the read me.\n',
  'Scripts/sample.py': 'print("sample")\n',
  'Media/archive.zip': 'PK',
};

/** The in-memory stand-in for the host's bridge (the desktop's and the server's have this one shape). */
function installBridge(initial) {
  const files = new Map(Object.entries(initial));
  const state = { root: '~/Sample/Library', name: 'Library', visible: true, watch: true, missing: false };
  const version = (text) => `v${text.length}`;
  const changed = new Set();
  const calls = { exists: [], find: [] };
  const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const folders = () => { const all = new Set(); for (const p of files.keys()) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) all.add(parts.slice(0, i).join('/')); } return Array.from(all).sort(natural.compare); };
  // (as the hosts: nothing but a plain path below the folder is ever looked at)
  const safe = (p) => typeof p === 'string' && p !== '' && !p.startsWith('/') && !p.includes('\\') && p.split('/').every((s) => s && s !== '.' && s !== '..');
  window.__fileLinkTest = { files, calls, emit: (paths) => { for (const fn of changed) fn({ paths }); } };
  window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { ...state } }),
    chooseFolder: async () => ({ ok: true, cancelled: true }),
    open: async () => ({ ok: true, state: { ...state } }), close: async () => ({ ok: true, state: { ...state } }), setWatch: async () => ({ ok: true, state: { ...state } }),
    reveal: async () => ({ ok: true }),
    list: async (folder = '') => {
      const prefix = folder ? `${folder}/` : '';
      const dirs = new Set(); const direct = [];
      for (const p of files.keys()) { if (!p.startsWith(prefix)) continue; const rest = p.slice(prefix.length); const cut = rest.indexOf('/'); if (cut >= 0) dirs.add(prefix + rest.slice(0, cut)); else direct.push(p); }
      return { ok: true, folder, folders: Array.from(dirs).sort(natural.compare).map((p) => ({ path: p })), files: direct.sort(natural.compare).map((p) => ({ path: p })), total: dirs.size + direct.length, next: null };
    },
    folders: async () => ({ ok: true, folders: folders(), truncated: false }),
    count: async () => ({ ok: true, count: { files: 0, folders: 0, inside: 0, capped: false } }),
    find: async (query, options) => {
      calls.find.push(query);
      const q = String(query || '').trim().toLowerCase(); const words = q.split(/\s+/).filter(Boolean);
      const ranked = [];
      for (const p of Array.from(files.keys()).sort(natural.compare)) {
        const lower = p.toLowerCase(); if (!words.every((w) => lower.includes(w))) continue;
        const name = lower.slice(lower.lastIndexOf('/') + 1);
        ranked.push({ p, rank: !q || name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2 });
      }
      ranked.sort((a, b) => a.rank - b.rank);
      return { ok: true, files: ranked.slice(0, options?.limit || 8).map((r) => ({ path: r.p })), truncated: false };
    },
    exists: async (paths) => { calls.exists.push(paths.slice()); return { ok: true, exists: Object.fromEntries(paths.map((p) => [p, safe(p) && files.has(p)])) }; },
    read: async (p) => (safe(p) && files.has(p) ? { ok: true, file: { path: p, content: files.get(p), version: version(files.get(p)), mtimeMs: 1, size: files.get(p).length, bom: false, eol: 'lf' } } : { ok: false, code: 'not-found', message: 'The file does not exist any more.' }),
    version: async (p) => ({ ok: true, path: p, version: files.has(p) ? version(files.get(p)) : null }),
    write: async (p, text) => { files.set(p, text); return { ok: true, saved: true, path: p, version: version(text), mtimeMs: 2, size: text.length }; },
    createFile: async () => ({ ok: true }), createFolder: async () => ({ ok: true }), rename: async () => ({ ok: true }), move: async () => ({ ok: true }), duplicate: async () => ({ ok: true }), trash: async () => ({ ok: true }),
    readAll: async () => ({ ok: true, documents: [], skipped: 0, truncated: false }),
    onChanged: (fn) => { changed.add(fn); return () => changed.delete(fn); }, onStateChanged: () => () => {},
  };
}

async function open({ files = true, current = 'Source' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General'])); } catch { /* storage */ } });
  if (files) await context.addInitScript(installBridge, FILES);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async ({ T, SOURCE_MD, TRIAGE, files, current }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const now = new Date();
    await db.documents.add({ title: 'Target doc', content: '# Target content\n\nHello from the target.', category: 'General', stableId: T, createdAt: now, updatedAt: now });
    const sourceId = await db.documents.add({ title: 'Source', content: SOURCE_MD, category: 'General', stableId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', createdAt: new Date(now.getTime() + 1000), updatedAt: new Date(now.getTime() + 1000) });
    const tabs = [{ id: sourceId, title: 'Source', category: 'General', inCloud: false }];
    if (files) tabs.push({ id: `fs:${TRIAGE}`, title: 'Sample triage.md', category: 'Runbooks' });
    localStorage.setItem('documentOpenTabs', JSON.stringify(tabs));
    localStorage.setItem('currentDocumentId', JSON.stringify(current === 'Source' ? sourceId : `fs:${TRIAGE}`));
    localStorage.setItem('expandedFileFolders', JSON.stringify([]));
  }, { T, SOURCE_MD, TRIAGE, files, current });
  await page.reload({ waitUntil: 'load' });
  if (files) await page.waitForSelector('[data-testid="files-section"]', { timeout: 60000 });
  await page.waitForSelector('.sc-editor-cm .cm-content, .markdown-preview', { timeout: 60000 });
  await sleep(1200);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  const toggle = async () => { await page.locator('[data-testid="editor-mode-toggle"]').click(); await page.waitForTimeout(1300); };
  const inPreview = () => page.locator('.markdown-preview').count().then((n) => n > 0);
  return {
    context, page, errors,
    toPreview: async () => { if (!(await inPreview())) await toggle(); },
    toEditor: async () => { if (await inPreview()) await toggle(); if (await inPreview()) await toggle(); },
    openTab: async (title) => { await page.locator('div[draggable="true"]', { hasText: title }).first().click(); await page.waitForTimeout(900); },
    shown: () => page.evaluate(() => { const ed = document.querySelector('.sc-editor-cm')?.editorSurface; const pv = document.querySelector('.markdown-preview'); return (ed && ed.value) || (pv && pv.textContent) || ''; }),
    tabs: () => page.locator('div[draggable="true"]').allTextContents(),
    fileLinks: () => page.locator('.markdown-preview a[data-file-link]'),
    docLinks: () => page.locator('.markdown-preview a[data-doc-link]'),
    fileMissing: () => page.locator('.markdown-preview [data-file-link-missing]'),
    fileChips: () => page.locator('.sc-editor-cm .cm-file-link-chip'),
    docChips: () => page.locator('.sc-editor-cm .cm-doc-link-chip:not(.cm-file-link-chip)'),
    menu: () => page.locator('[data-testid="doc-link-menu"]'),
    entries: () => page.locator('[data-testid="doc-link-menu"] [data-doc-link-entry]'),
    calls: () => page.evaluate(() => window.__fileLinkTest.calls),
  };
}

let app = null;
try {
  // ================================================================================================================
  console.log('\n=== A. in a document of Documents ===');
  app = await open({ current: 'Source' });
  let { page } = app;

  console.log('\n--- the preview ---');
  await app.toPreview(); await sleep(400);
  check('a file that is there renders as a link with the file\'s NAME, or the custom text', (await app.fileLinks().allTextContents()).join('|') === 'Sample rotation.md|the read me|archive.zip', (await app.fileLinks().allTextContents()).join('|'));
  check('a missing file and a path outside the folder are a muted "File not found", no link', (await app.fileMissing().allTextContents()).join('|') === 'File not found: Runbooks/Removed.md|File not found: ../outside.md', (await app.fileMissing().allTextContents()).join('|'));
  check('the links carry the path in a data attribute and href="#" only', await page.evaluate(() => Array.from(document.querySelectorAll('.markdown-preview a[data-file-link]')).every((a) => a.getAttribute('href') === '#') && document.querySelector('.markdown-preview a[data-file-link]').dataset.fileLink === 'Runbooks/Sample rotation.md'));
  let calls = await app.calls();
  check('the host was asked which files are there - and never about the path outside the folder', calls.exists.length >= 1 && calls.exists.flat().includes('Runbooks/Removed.md') && !calls.exists.flat().some((p) => p.includes('..')), JSON.stringify(calls.exists));
  check('the link has the file glyph (a mask on ::before) in the link colour', await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.markdown-preview a.file-link'), '::before'); return (s.maskImage || s.webkitMaskImage || '').includes('svg') && s.width !== '0px'; }));
  await page.screenshot({ path: shot('file-link-preview') });
  await page.locator('.markdown-preview').screenshot({ path: shot('file-link-not-found') });

  console.log('\n--- click to open ---');
  check('before the click the tree shows no row of the file (its folder is closed)', await page.locator('[data-testid="files-file"][data-file-path="Runbooks/Sample rotation.md"]').count() === 0);
  await app.fileLinks().first().click(); await page.waitForTimeout(1500);
  check('clicking the link opens the file (it is the shown document now)', /Hello from the rotation file/.test(await app.shown()), (await app.shown()).slice(0, 80));
  check('...in a tab of its own', (await app.tabs()).some((t) => /Sample rotation\.md/.test(t)), (await app.tabs()).join('|'));
  check('...and the Files tree shows it: its folder is open, its row is the selected one', await page.locator('[data-testid="files-file"][data-file-path="Runbooks/Sample rotation.md"][data-selected="true"]').count() === 1 && JSON.parse(await page.evaluate(() => localStorage.getItem('expandedFileFolders'))).includes('Runbooks'));
  await page.screenshot({ path: shot('file-link-opened') });
  await app.openTab('Source'); await app.toPreview();
  await app.fileLinks().nth(1).focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
  check('Enter on a focused link opens it too (keyboard)', /Hello from the read me/.test(await app.shown()), (await app.shown()).slice(0, 80));
  await app.openTab('Source'); await app.toPreview();
  await app.fileLinks().nth(2).click(); await page.waitForTimeout(900);
  // (a tab reads "<name><folder>/"; the tree's own row of the file - selected by the link - is not a tab)
  check('a link to a kind that cannot be opened says so in the status bar, and nothing opens', await page.getByText(/Opening \.zip files isn.t supported yet/).count() >= 1 && /See/.test(await app.shown()) && !(await app.tabs()).some((t) => /archive\.zipMedia/.test(t)), (await app.tabs()).join(','));
  // the file goes without any notice (no watcher event): the click finds out
  await page.evaluate((p) => { window.__fileLinkTest.files.delete(p); }, ROTATION);
  await app.fileLinks().first().click(); await page.waitForTimeout(900);
  check('a link whose file went without notice: the status bar says it was not found, nothing opens', await page.getByText(/"Sample rotation\.md" was not found in Files/).count() >= 1 && /See/.test(await app.shown()));
  check('...and its link is "File not found" from then on', (await app.fileMissing().allTextContents()).includes('File not found: Runbooks/Sample rotation.md') && (await app.fileLinks().allTextContents()).join('|') === 'the read me|archive.zip', (await app.fileMissing().allTextContents()).join('|'));
  await page.evaluate(([p, text]) => { window.__fileLinkTest.files.set(p, text); window.__fileLinkTest.emit([p]); }, [ROTATION, FILES[ROTATION]]); await page.waitForTimeout(900);
  check('the file back (the watcher\'s event): the link is a link again', (await app.fileLinks().allTextContents()).join('|') === 'Sample rotation.md|the read me|archive.zip', (await app.fileLinks().allTextContents()).join('|'));

  console.log('\n--- the editor ---');
  await app.toEditor();
  check('the editor is shown for Source', await pwEditor(page).count() === 1 && /See \[\[file:/.test(await pwEditorValue(page)));
  check('the directives are chips with the name / the custom text; the missing one and the path outside the folder are "File not found" chips', (await app.fileChips().allTextContents()).join('|') === 'Sample rotation.md|the read me|File not found: Runbooks/Removed.md|File not found: ../outside.md|archive.zip' && await page.locator('.sc-editor-cm .cm-file-link-chip.cm-doc-link-chip-missing').count() === 2, (await app.fileChips().allTextContents()).join('|'));
  check('the text underneath stays the directive', (await pwEditorValue(page)) === SOURCE_MD);
  check('the chip has the file glyph', await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.sc-editor-cm .cm-file-link-chip'), '::before'); return (s.maskImage || s.webkitMaskImage || '').includes('svg') && s.width !== '0px'; }));
  await page.screenshot({ path: shot('file-link-chip') });

  console.log('\n--- the picker ---');
  await pwSetEditorText(page, 'Link: '); await page.waitForTimeout(200);
  await pwSelect(page, 6, 6);
  await page.keyboard.type('[[file:samp', { delay: 20 }); await page.waitForTimeout(500);
  check('typing "[[file:samp" opens the picker over the files (the same popup, marked as the files\' one)', await app.menu().count() === 1 && await app.menu().getAttribute('data-link-kind') === 'file' && /Link to file - "samp"/.test(await app.menu().textContent()), (await app.menu().count()) ? await app.menu().textContent() : 'no menu');
  const listed = await app.entries().evaluateAll((els) => els.map((el) => [el.children[0].textContent, el.children[1].textContent, el.getAttribute('data-file-link-entry')]));
  check('each entry is the file\'s name with its folder as the secondary text', JSON.stringify(listed) === JSON.stringify([['Sample idea.md', 'Drafts/Deep/', IDEA], ['Sample rotation.md', 'Runbooks/', ROTATION], ['Sample triage.md', 'Runbooks/', TRIAGE], ['sample.py', 'Scripts/', 'Scripts/sample.py']]), JSON.stringify(listed));
  check('the popup is inside the window, below the caret', await page.evaluate(() => { const r = document.querySelector('[data-testid="doc-link-menu"]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && r.height > 60; }));
  await page.screenshot({ path: shot('file-link-popup') });
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(150);
  check('ArrowDown moves the selection', await app.entries().nth(1).getAttribute('aria-selected') === 'true' && await app.entries().nth(0).getAttribute('aria-selected') === 'false');
  await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  check('Enter inserts [[file:<path>]] over the typed text, the picker closes', (await pwEditorValue(page)) === `Link: [[file:${ROTATION}]]` && await app.menu().count() === 0, JSON.stringify(await pwEditorValue(page)));
  check('...shown as a chip with the name', await app.fileChips().count() === 1 && (await app.fileChips().first().textContent()) === 'Sample rotation.md');
  await pwSetEditorText(page, 'Odd: '); await page.waitForTimeout(200);
  await pwSelect(page, 5, 5);
  await page.keyboard.type('[[file:odd', { delay: 20 }); await page.waitForTimeout(500);
  await app.entries().first().click(); await page.waitForTimeout(400);
  check('a click picks too; a path with brackets and a percent sign is inserted escaped', (await pwEditorValue(page)) === 'Odd: [[file:Drafts/odd %5B1%5D 50%25.md]]', JSON.stringify(await pwEditorValue(page)));
  check('...and its chip shows the real name', (await app.fileChips().first().textContent()) === 'odd [1] 50%.md');
  await app.toPreview();
  check('...and its preview link opens that very file', (await app.fileLinks().first().getAttribute('data-file-link')) === ODD && (await app.fileLinks().first().click(), await page.waitForTimeout(1300), /Hello from the odd file/.test(await app.shown())));
  await app.openTab('Source'); await app.toEditor();
  await pwSetEditorText(page, 'x [[file:zzz'); await pwSelect(page, 12, 12);
  await page.keyboard.type('q', { delay: 20 }); await page.waitForTimeout(500);
  check('nothing matches: the picker says so', await app.menu().count() === 1 && /No file matches "zzzq"/.test(await app.menu().textContent()), (await app.menu().count()) ? await app.menu().textContent() : 'no menu');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  check('Escape closes the picker and leaves the text', await app.menu().count() === 0 && (await pwEditorValue(page)) === 'x [[file:zzzq');
  // the /file slash command
  await pwSetEditorText(page, 'Text\n'); await page.waitForTimeout(200);
  await pwSelect(page, 5, 5);
  await page.keyboard.type('/file', { delay: 20 }); await page.waitForTimeout(400);
  check('"/file" lists Link to file in the slash popup', (await page.locator('[data-slash-entry="block-filelink"]').count()) === 1 && /Link to file/.test(await page.locator('[data-slash-entry="block-filelink"]').textContent()));
  await page.screenshot({ path: shot('file-link-slash') });
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  check('Enter inserts "[[file:" and opens the picker with the files listed', (await pwEditorValue(page)) === 'Text\n[[file:' && await app.menu().count() === 1 && (await app.entries().count()) === 7, `${JSON.stringify(await pwEditorValue(page))} ${await app.entries().count()}`);
  await page.keyboard.type('read', { delay: 20 }); await page.waitForTimeout(500);
  await page.keyboard.press('Tab'); await page.waitForTimeout(400);
  check('typing narrows the list; Tab inserts the highlighted file', (await pwEditorValue(page)) === 'Text\n[[file:README.md]]', JSON.stringify(await pwEditorValue(page)));
  await page.locator('[data-testid="insert-menu-button"]').click(); await page.waitForTimeout(200);
  const items = await page.locator('[data-testid="insert-menu"] [data-menu-item]').evaluateAll((els) => els.map((el) => el.getAttribute('data-menu-item')));
  check('the toolbar\'s Insert menu offers Link to file right after Link to document', items.indexOf('file-link') === items.indexOf('doc-link') + 1 && items.includes('doc-link'), items.join(','));
  await page.locator('[data-testid="insert-menu"] [data-menu-item="file-link"]').click(); await page.waitForTimeout(600);
  check('...and it opens the picker', await app.menu().count() === 1 && await app.menu().getAttribute('data-link-kind') === 'file' && /\[\[file:$/.test(await pwEditorValue(page)));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  console.log('\n--- a file deleted outside ---');
  // (the helper's set is an external change: a typed space hands the text to the page, so the preview has it too)
  await pwSetEditorText(page, `Now [[file:${IDEA}]] here`); await page.keyboard.type(' ', { delay: 20 }); await pwSelect(page, 0, 0); await page.waitForTimeout(500);
  check('the chip is there', (await app.fileChips().allTextContents()).join('|') === 'Sample idea.md');
  await page.evaluate((p) => { window.__fileLinkTest.files.delete(p); window.__fileLinkTest.emit([p]); }, IDEA); await page.waitForTimeout(900);
  check('the watcher\'s event turns the chip to "File not found"', (await app.fileChips().allTextContents()).join('|') === `File not found: ${IDEA}` && await page.locator('.sc-editor-cm .cm-file-link-chip.cm-doc-link-chip-missing').count() === 1, (await app.fileChips().allTextContents()).join('|'));
  await page.screenshot({ path: shot('file-link-not-found-chip') });
  await app.toPreview();
  check('...and the preview\'s link too', (await app.fileMissing().allTextContents()).join('|') === `File not found: ${IDEA}` && await app.fileLinks().count() === 0);
  check('no page errors', app.errors.length === 0, app.errors.slice(0, 3).join(' | '));
  await app.context.close();

  // ================================================================================================================
  console.log('\n=== B. in a Markdown file of Files ===');
  app = await open({ current: 'file' });
  ({ page } = app);
  await app.toEditor();
  check('the file is the shown document, in the Markdown editor', (await pwEditorValue(page)) === TRIAGE_MD, (await pwEditorValue(page))?.slice(0, 60));

  console.log('\n--- chips ---');
  check('file links are chips: the name, the custom text, the missing one', (await app.fileChips().allTextContents()).join('|') === 'Sample rotation.md|the idea|File not found: Runbooks/Removed.md', (await app.fileChips().allTextContents()).join('|'));
  check('document links are chips too: the document\'s current title, and "Document not found" for an unknown id', (await app.docChips().allTextContents()).join('|') === `Target doc|Document not found: ${GONE}`, (await app.docChips().allTextContents()).join('|'));
  await page.screenshot({ path: shot('file-link-from-files-chip') });
  await page.screenshot({ path: shot('doc-link-from-files-chip') });

  console.log('\n--- the preview ---');
  await app.toPreview(); await sleep(400);
  check('the preview: file links with their names, the missing file as "File not found"', (await app.fileLinks().allTextContents()).join('|') === 'Sample rotation.md|the idea' && (await app.fileMissing().allTextContents()).join('|') === 'File not found: Runbooks/Removed.md', (await app.fileLinks().allTextContents()).join('|'));
  check('...the document link with the document\'s title, the unknown id as "Document not found"', (await app.docLinks().allTextContents()).join('|') === 'Target doc' && /Document not found:.*99999999/.test(await page.locator('.markdown-preview .doc-link-missing:not(.file-link)').textContent()), (await app.docLinks().allTextContents()).join('|'));
  await page.screenshot({ path: shot('file-link-from-files-preview') });
  await page.screenshot({ path: shot('doc-link-from-files-preview') });
  await app.fileLinks().nth(1).click(); await page.waitForTimeout(1500);
  check('clicking a file link opens that file - the path is relative to the Files folder, not to the file it is written in', /Hello from the idea file/.test(await app.shown()) && (await app.tabs()).some((t) => /Sample idea\.md/.test(t)), (await app.shown()).slice(0, 80));
  check('...and the tree shows it (Drafts and Drafts/Deep open, the row selected)', await page.locator(`[data-testid="files-file"][data-file-path="${IDEA}"][data-selected="true"]`).count() === 1);
  await app.openTab('Sample triage.md'); await app.toPreview();
  await app.docLinks().first().click(); await page.waitForTimeout(1500);
  check('clicking the document link opens the document in Documents', /Hello from the target/.test(await app.shown()) && (await app.tabs()).some((t) => /Target doc/.test(t)), (await app.shown()).slice(0, 80));
  await app.openTab('Sample triage.md'); await app.toPreview();
  await app.docLinks().first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
  check('...Enter on the focused link too', /Hello from the target/.test(await app.shown()));

  console.log('\n--- /link, "[[doc:" and Insert > Link to document in a file ---');
  await app.openTab('Sample triage.md'); await app.toEditor();
  await pwSetEditorText(page, 'Text\n'); await page.waitForTimeout(200);
  await pwSelect(page, 5, 5);
  await page.keyboard.type('/link', { delay: 20 }); await page.waitForTimeout(400);
  check('"/link" lists Link to document in the slash popup of a file', (await page.locator('[data-slash-entry="block-doclink"]').count()) === 1);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  check('Enter inserts "[[doc:" and opens the title search with the documents listed', (await pwEditorValue(page)) === 'Text\n[[doc:' && await app.menu().count() === 1 && await app.menu().getAttribute('data-link-kind') === 'doc' && (await app.entries().allTextContents()).some((t) => /Target doc/.test(t)) && (await app.entries().allTextContents()).some((t) => /Source/.test(t)), (await app.menu().count()) ? await app.menu().textContent() : 'no menu');
  await page.screenshot({ path: shot('doc-link-from-files-popup') });
  await page.keyboard.type('Tar', { delay: 20 }); await page.waitForTimeout(400);
  await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  check('typing a title narrows it; Enter inserts [[doc:<stableId>]]', (await pwEditorValue(page)) === `Text\n[[doc:${T}]]`, JSON.stringify(await pwEditorValue(page)));
  check('...shown as a chip with the title', (await app.docChips().allTextContents()).join('|') === 'Target doc');
  await pwSetEditorText(page, 'See '); await pwSelect(page, 4, 4);
  await page.keyboard.type('[[doc:Sour', { delay: 20 }); await page.waitForTimeout(400);
  check('typing "[[doc:Sour" opens the title search too', await app.menu().count() === 1 && (await app.entries().allTextContents()).some((t) => /Source/.test(t)));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await pwSetEditorText(page, '[[doc:Target do]]'); await pwSelect(page, 15, 15);
  await page.keyboard.type('c', { delay: 20 }); await page.waitForTimeout(400);
  check('a title-form directive is offered to be converted, as in a document', await app.menu().count() === 1 && /Convert to a permanent link/.test(await app.menu().textContent()));
  await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  check('...Enter replaces it with the id form', (await pwEditorValue(page)) === `[[doc:${T}]]`, JSON.stringify(await pwEditorValue(page)));
  await page.locator('[data-testid="insert-menu-button"]').click(); await page.waitForTimeout(200);
  const fileItems = await page.locator('[data-testid="insert-menu"] [data-menu-item]').evaluateAll((els) => els.map((el) => el.getAttribute('data-menu-item')));
  check('the Insert menu of a file offers Link to document and Link to file (and still no Image: the Media Library is the database\'s)', fileItems.includes('doc-link') && fileItems.indexOf('file-link') === fileItems.indexOf('doc-link') + 1 && !fileItems.includes('image'), fileItems.join(','));
  await page.locator('[data-testid="insert-menu"] [data-menu-item="doc-link"]').click(); await page.waitForTimeout(600);
  check('...Link to document opens the title search', await app.menu().count() === 1 && await app.menu().getAttribute('data-link-kind') === 'doc');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  console.log('\n--- /file and "[[file:" in a file ---');
  await pwSetEditorText(page, 'Text\n'); await page.waitForTimeout(200);
  await pwSelect(page, 5, 5);
  await page.keyboard.type('/file', { delay: 20 }); await page.waitForTimeout(400);
  check('"/file" lists Link to file in the slash popup of a file', (await page.locator('[data-slash-entry="block-filelink"]').count()) === 1);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  const offered = await app.entries().evaluateAll((els) => els.map((el) => el.getAttribute('data-file-link-entry')));
  check('Enter inserts "[[file:" and opens the picker - the file being edited is not offered', (await pwEditorValue(page)) === 'Text\n[[file:' && offered.length === 6 && !offered.includes(TRIAGE) && offered.includes(ROTATION), `${JSON.stringify(await pwEditorValue(page))} ${offered.join(',')}`);
  await page.screenshot({ path: shot('file-link-from-files-popup') });
  await page.keyboard.type('rota', { delay: 20 }); await page.waitForTimeout(500);
  await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  check('Enter inserts the path from the Files folder (not relative to this file)', (await pwEditorValue(page)) === `Text\n[[file:${ROTATION}]]`, JSON.stringify(await pwEditorValue(page)));
  await pwSetEditorText(page, 'Gone: [[file:Runbooks/Removed.md]] [[file:../Sample triage.md]]'); await pwSelect(page, 0, 0); await page.waitForTimeout(500);
  check('a missing file and a "../" path are "File not found" chips here too', (await app.fileChips().allTextContents()).join('|') === 'File not found: Runbooks/Removed.md|File not found: ../Sample triage.md', (await app.fileChips().allTextContents()).join('|'));
  await page.screenshot({ path: shot('file-link-from-files-not-found') });
  calls = await app.calls();
  check('the host was never asked about a path outside the folder', !calls.exists.flat().some((p) => p.includes('..')), JSON.stringify(calls.exists));
  check('no page errors', app.errors.length === 0, app.errors.slice(0, 3).join(' | '));
  await app.context.close();

  // ================================================================================================================
  console.log('\n=== C. without Files ===');
  app = await open({ files: false });
  ({ page } = app);
  await app.toEditor();
  check('a link already in the text is a muted chip with the name; its tooltip says where Files exists', (await app.fileChips().first().textContent()) === 'Sample rotation.md' && await app.fileChips().first().getAttribute('data-file-link-chip') === 'unavailable' && /Files is available in the desktop app/.test(await app.fileChips().first().getAttribute('title')), await app.fileChips().first().getAttribute('title'));
  await app.toPreview();
  check('the preview: a muted name that says Files is not available, no link', await app.fileLinks().count() === 0 && (await page.locator('.markdown-preview [data-file-link-unavailable]').first().textContent()) === 'File (Files is not available here): Sample rotation.md');
  await page.screenshot({ path: shot('file-link-unavailable') });
  await app.toEditor();
  await pwSetEditorText(page, 'Text\n'); await page.waitForTimeout(200);
  await pwSelect(page, 5, 5);
  await page.keyboard.type('/file', { delay: 20 }); await page.waitForTimeout(400);
  check('"/file" is not a command here ("/link" still is)', (await page.locator('[data-slash-entry="block-filelink"]').count()) === 0);
  await page.keyboard.press('Escape'); await pwSetEditorText(page, 'Text\n'); await pwSelect(page, 5, 5);
  await page.keyboard.type('/link', { delay: 20 }); await page.waitForTimeout(400);
  check('...', (await page.locator('[data-slash-entry="block-doclink"]').count()) === 1);
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  await page.locator('[data-testid="insert-menu-button"]').click(); await page.waitForTimeout(200);
  check('the Insert menu has Link to document and no Link to file', (await page.locator('[data-testid="insert-menu"] [data-menu-item="doc-link"]').count()) === 1 && (await page.locator('[data-testid="insert-menu"] [data-menu-item="file-link"]').count()) === 0);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await pwSetEditorText(page, 'See '); await pwSelect(page, 4, 4);
  await page.keyboard.type('[[file:re', { delay: 20 }); await page.waitForTimeout(500);
  check('typing "[[file:" by hand says why there is nothing to pick', await app.menu().count() === 1 && /Files is available in the desktop app, or on a self-hosted server with Files turned on\./.test(await app.menu().textContent()) && await app.entries().count() === 0, (await app.menu().count()) ? await app.menu().textContent() : 'no menu');
  await page.screenshot({ path: shot('file-link-unavailable-popup') });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  check('...and Escape leaves the text', (await pwEditorValue(page)) === 'See [[file:re');
  check('no page errors', app.errors.length === 0, app.errors.slice(0, 3).join(' | '));
  await app.context.close();
} catch (e) {
  check('the run completed', false, e.stack || e.message);
} finally {
  await stop();
}
console.log(`\n${failed === 0 ? 'All checks passed' : `${failed} check(s) failed`}`);
process.exit(failed ? 1 : 0);
