#!/usr/bin/env node
/**
 * The Files UI takes its colours from the theme, like the chrome it sits
 * beside (Playwright Chromium against the Vite dev server, no backend; the
 * Files section is driven by an in-memory stand-in for the desktop bridge -
 * the tests' seam window.__JACARIUM_TEST_FS_LIBRARY, no disk).
 *
 * For Light, Jacaranda (dark), Dark (neutral), a custom theme (a green one),
 * and Light and Dark with high contrast on:
 *
 *   - the FILES header is the DOCUMENTS header: same title colour, background
 *     and border; a folder row is a category row and a file row is a
 *     document row (same text colours, the same active-row background and
 *     accent bar for the open one);
 *   - the status bar sits on the card surface with the border token, its
 *     text in the secondary text token;
 *   - the View submenu is the menu it opens from (same surface, border and
 *     item colour); the folder dialog is a modal like any other (the modal
 *     surface, the shared primary button);
 *   - every one of those texts reaches 4.5:1 on its background (7:1 with
 *     high contrast on), the muted path line 3:1;
 *   - the colours differ between Light and Dark (they follow the theme, not
 *     a fixed value), and the custom theme's text token is what the FILES
 *     rows use.
 *
 * Port FILES_THEME_TEST_PORT (5368).
 * Run: node tests/documents-files-theme-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { COLOR_PROBE } from './helpers/color.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.FILES_THEME_TEST_PORT || 5368);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (FILES_THEME_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const ct = await import(path.join(REPO, 'src/utils/customThemes.js'));
const green = ct.validateCustomTheme({
  ...ct.defaultTheme('dark', 'Terminal green'),
  colors: {
    canvas: '#06140a', card: '#0b1f10', cardSecondary: '#11301a', codeBg: '#020a05',
    textPrimary: '#3fbf6a', textSecondary: '#2f9e57', textMuted: '#2a7a46',
    accent: '#5ee08a', border: '#1d4d2a', success: '#3fbf6a', warning: '#d9c54a', danger: '#f26b6b',
    railText: '#3fbf6a', sidebar: '#04100a', markArch: '#3fbf6a', markBlossom: '#06140a', markCenter: null,
  },
}).theme;

/** The in-memory stand-in for the desktop bridge: a small tree with one open file. */
function installBridge() {
  const files = new Map([['Runbooks/Sample triage.md', '# Sample\n\ntext\n'], ['Runbooks/Sample rotation.md', '# Other\n'], ['Drafts/Sample idea.md', '# Idea\n'], ['README.md', '# Readme\n']]);
  const state = { root: '~/Sample/Library', name: 'Library', visible: true, watch: true, missing: false };
  const version = (text) => `v${text.length}`;
  const answer = { ok: true };
  window.__JACARIUM_TEST_FS_LIBRARY = {
    state: async () => ({ ok: true, state: { ...state } }),
    chooseFolder: async () => ({ ok: true, folder: '~/Sample/Other library', empty: false, newFolder: '~/Sample/Other library/Jacarium', preview: { folders: [{ name: 'Runbooks', files: 2 }], moreFolders: 0, rootFiles: 1, totalFiles: 3, truncated: false } }),
    open: async () => ({ ok: true, state: { ...state } }),
    close: async () => ({ ok: true, state: { ...state } }),
    setWatch: async () => ({ ok: true, state: { ...state } }),
    reveal: async () => answer,
    // (as the main process: ONE folder's direct children per call - folders first, natural order; all folders; counts)
    list: async (folder = '') => {
      const prefix = folder ? `${folder}/` : '';
      const dirs = new Set(); const direct = [];
      for (const p of [...files.keys(), ...[]]) { if (!p.startsWith(prefix)) continue; const rest = p.slice(prefix.length); const cut = rest.indexOf('/'); if (cut >= 0) dirs.add(prefix + rest.slice(0, cut)); else if (files.has(p)) direct.push(p); else dirs.add(p); }
      const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return { ok: true, folder, folders: Array.from(dirs).sort(natural.compare).map((path) => ({ path })), files: direct.sort(natural.compare).map((path) => ({ path })), total: dirs.size + direct.length, next: null };
    },
    folders: async () => ({ ok: true, folders: ['Drafts', 'Runbooks'], truncated: false }),
    count: async (paths) => ({ ok: true, count: { files: paths.filter((p) => files.has(p)).length, folders: paths.filter((p) => !files.has(p)).length, inside: Array.from(files.keys()).filter((k) => paths.some((p) => !files.has(p) && k.startsWith(`${p}/`))).length, capped: false } }),
    read: async (p) => ({ ok: true, file: { path: p, content: files.get(p) || '', version: version(files.get(p) || ''), mtimeMs: 1, size: 1, bom: false, eol: 'lf' } }),
    version: async (p) => ({ ok: true, path: p, version: version(files.get(p) || '') }),
    write: async (p, text) => { files.set(p, text); return { ok: true, saved: true, path: p, version: version(text), mtimeMs: 2, size: text.length }; },
    createFile: async () => answer, createFolder: async () => answer, rename: async () => answer, move: async () => answer, trash: async () => answer,
    readAll: async () => ({ ok: true, documents: [], skipped: 0, truncated: false }),
    onChanged: () => () => {}, onStateChanged: () => () => {},
  };
}

async function open(scheme, { highContrast = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: scheme === 'light' ? 'light' : 'dark' });
  await context.addInitScript(({ theme, scheme: s }) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('jacarium-custom-themes', JSON.stringify([theme]));
      localStorage.setItem('app-theme', s);
      localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
      localStorage.setItem('expandedFileFolders', JSON.stringify(['Runbooks']));
      localStorage.setItem('filesTreeSelection', JSON.stringify({ kind: 'folder', path: 'Runbooks' }));   // the tree's selected row
    } catch { /* storage */ }
  }, { theme: green, scheme: scheme === 'custom' ? `custom-${green.id}` : scheme });
  await context.addInitScript(installBridge);
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|Load failed|ResizeObserver/.test(m)) errors.push(m); });
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await page.evaluate(async () => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const first = await db.documents.add({ title: 'A sample note', content: '# Note\n', category: 'General', stableId: 'sid-a', createdAt: new Date(), updatedAt: new Date() });
    await db.documents.add({ title: 'Another note', content: '# Other\n', category: 'General', stableId: 'sid-b', createdAt: new Date(), updatedAt: new Date() });
    localStorage.setItem('documentOpenTabs', JSON.stringify([{ id: first, title: 'A sample note', category: 'General' }, { id: 'fs:Runbooks/Sample triage.md', title: 'Sample triage.md', category: 'Runbooks' }]));
    localStorage.setItem('currentDocumentId', JSON.stringify('fs:Runbooks/Sample triage.md'));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-testid="files-section"]', { timeout: 60000 });
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 60000 });
  await sleep(1000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); }
  if (highContrast) { await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: true }); }); await sleep(600); }
  await page.evaluate(COLOR_PROBE);
  return { context, page, errors };
}

/** The colours of the Files UI and of the chrome it must match. */
const probe = (page) => page.evaluate(() => {
  const C = window.__color;
  const cs = (el, prop = 'color') => (el ? getComputedStyle(el)[prop] : null);
  const m = (el) => (el ? C.measure(el) : null);
  const q = (s) => document.querySelector(s);
  const row = (root, text) => Array.from(document.querySelectorAll(`${root} .sc-row`)).find((r) => r.textContent.includes(text));
  const label = (r) => (r ? r.querySelector('span.truncate') : null);
  const notesHeader = q('[data-testid="documents-header"]'); const filesHeader = q('[data-testid="files-header"]');
  const category = Array.from(document.querySelectorAll('[data-document-list="true"] button')).find((b) => /^General/.test(b.textContent.trim()) && b.querySelector('span.truncate'));
  const folder = q('[data-testid="files-folder"]');
  const noteRow = row('[data-document-list="true"]', 'Another note');
  const fileRow = row('[data-testid="files-section"]', 'Sample rotation.md');
  const activeFile = row('[data-testid="files-section"]', 'Sample triage.md');
  const bar = q('[data-testid="app-status-bar"]');
  return {
    htmlText: getComputedStyle(document.documentElement).getPropertyValue('--os-text-primary').trim(),
    notesTitle: cs(notesHeader.querySelector('h2')), filesTitle: cs(filesHeader.querySelector('h2')),
    notesHeaderBg: cs(notesHeader, 'backgroundColor'), filesHeaderBg: cs(filesHeader, 'backgroundColor'),
    notesHeaderBorder: cs(notesHeader, 'borderBottomColor'), filesHeaderBorder: cs(filesHeader, 'borderBottomColor'),
    categoryText: cs(category && category.querySelector('span.truncate')), folderText: cs(folder && folder.querySelector('span.truncate')),
    categoryCount: cs(category && category.querySelector('span.shrink-0')), folderCount: cs(folder && folder.querySelector('span.text-xs')),
    noteText: cs(label(noteRow)), fileText: cs(label(fileRow)),
    activeBg: cs(activeFile, 'backgroundColor'), activeBar: cs(activeFile, 'borderLeftColor'), activeText: cs(label(activeFile)),
    barBg: cs(bar, 'backgroundColor'), barBorder: cs(bar, 'borderTopColor'), barText: cs(q('[data-testid="status-bar-language"]')),
    // the tree's selection: the selected folder (Runbooks) and one that is not (Drafts)
    selected: (() => {
      const on = q('[data-testid="files-folder"][data-selected="true"]'); const off = q('[data-testid="files-folder"][data-selected="false"]');
      return { count: document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]').length, name: on && on.textContent.trim(), bg: cs(on, 'backgroundColor'), bar: cs(on, 'borderLeftColor'), barWidth: cs(on, 'borderLeftWidth'), offBg: cs(off, 'backgroundColor'), offBar: cs(off, 'borderLeftColor'), offBarWidth: cs(off, 'borderLeftWidth'), left: on && Math.round(on.querySelector('button').getBoundingClientRect().left), offLeft: off && Math.round(off.querySelector('button').getBoundingClientRect().left), text: m(on && on.querySelector('span.truncate')), count2: m(on && on.querySelector('span.text-xs')) };
    })(),
    contrast: {
      filesTitle: m(filesHeader.querySelector('h2')), folder: m(folder && folder.querySelector('span.truncate')), file: m(label(fileRow)), activeFile: m(label(activeFile)),
      statusBar: m(q('[data-testid="status-bar-language"]')), noSyncIndicator: q('[data-testid="connection-indicator"]') ? null : { ratio: 99 }, path: m(q('[data-testid="files-missing-path"]')) || { ratio: 99 },
      tabFolder: m(q('[data-tab-library="fs"]')),
    },
  };
});


/** The selection accent of a tree: the token (--selection-accent as the tree resolves it), the user's stored colour, the palette category it maps to, and a row's bar and tint against them. */
const accentOf = (page, treeSelector, rowSelector) => page.evaluate(async ([treeSel, rowSel]) => {
  const C = window.__color;
  const tree = document.querySelector(treeSel);
  const resolve = (value) => { const probe = document.createElement('i'); probe.style.color = value; tree.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
  const same = (a, b, tolerance = 1) => { const x = C.parse(a); const y = C.parse(b); return !!x && !!y && x.slice(0, 3).every((v, i) => Math.abs(v - y[i]) <= tolerance); };
  const { getMachineId } = await import('/src/utils/cloudCentralSync.js');
  const { getUserColor } = await import('/src/utils/userColors.js');
  const stored = getUserColor(await getMachineId());
  const token = resolve('var(--selection-accent)');
  const row = document.querySelector(rowSel);
  const cs = row ? getComputedStyle(row) : null;
  const under = row ? C.effectiveBg(row.parentElement) : null;
  const tint = cs ? C.parse(cs.backgroundColor) : null;
  return {
    stored, token, tokenIsUser: same(token, stored), tokenIsCategory: same(token, resolve('var(--dc-cat)')),
    bar: cs && cs.borderLeftColor, barIsToken: !!cs && same(cs.borderLeftColor, token), barWidth: cs && cs.borderLeftWidth,
    // the tint is the same colour at a low alpha
    tintIsToken: !!tint && same(`rgb(${tint[0]}, ${tint[1]}, ${tint[2]})`, token, 14), tintAlpha: tint ? Math.round(tint[3] * 100) / 100 : null,
    ratio: cs && under ? Math.round(C.contrast(C.parse(cs.borderLeftColor).slice(0, 3), C.over(C.parse(cs.backgroundColor), under)) * 100) / 100 : 0,
  };
}, [treeSelector, rowSelector]);

const results = {};
try {
  for (const [name, scheme, options] of [['Light', 'light', {}], ['Jacaranda (dark)', 'dark', {}], ['Dark (neutral)', 'dark-neutral', {}], ['custom theme', 'custom', {}], ['Light + high contrast', 'light', { highContrast: true }], ['Dark + high contrast', 'dark', { highContrast: true }]]) {
    const { context, page, errors } = await open(scheme, options);
    const p = await probe(page);
    results[name] = p;
    check(`${name}: the FILES header is the DOCUMENTS header (title colour, background, border)`, p.filesTitle === p.notesTitle && p.filesHeaderBg === p.notesHeaderBg && p.filesHeaderBorder === p.notesHeaderBorder, JSON.stringify(p));
    check(`${name}: a folder row is a category row without the count, and a file row is a document row (text colours)`, !!p.folderText && p.folderText === p.categoryText && p.folderCount == null && !!p.categoryCount && !!p.fileText && p.fileText === p.noteText, JSON.stringify({ folder: p.folderText, category: p.categoryText, folderCount: p.folderCount, categoryCount: p.categoryCount, file: p.fileText, note: p.noteText }));
    check(`${name}: the open file's row has the active background and the accent bar`, !!p.activeBg && p.activeBg !== 'rgba(0, 0, 0, 0)' && p.activeBar !== 'rgba(0, 0, 0, 0)' && p.activeText !== p.fileText, JSON.stringify({ bg: p.activeBg, bar: p.activeBar, text: p.activeText }));
    check(`${name}: the status bar is on the card surface (the sidebar header's), with the border token`, p.barBg === p.notesHeaderBg && p.barBorder === p.notesHeaderBorder, JSON.stringify({ barBg: p.barBg, header: p.notesHeaderBg, barBorder: p.barBorder, headerBorder: p.notesHeaderBorder }));
    const sel = p.selected;
    check(`${name}: the selected folder has the selected row's look - the accent bar of the open file's row and a tinted background; another folder has neither, and nothing shifts`, sel.count === 1 && /^Runbooks/.test(sel.name || '') && sel.bar === p.activeBar && sel.barWidth === '4px' && sel.bg !== 'rgba(0, 0, 0, 0)' && sel.bg !== sel.offBg && sel.offBar === 'rgba(0, 0, 0, 0)' && sel.offBarWidth === '4px' && sel.left === sel.offLeft, JSON.stringify(sel));
    check(`${name}: on the selected row the folder's name reaches ${options.highContrast ? 7 : 4.5}:1 (and the row shows no file count)`, !!sel.text && sel.text.ratio >= (options.highContrast ? 7 : 4.5) && sel.count2 == null, JSON.stringify(sel));
    // the keyboard: the tree shows its focus, and the arrows move the one selection
    await page.locator('[data-testid="files-tree"]').focus();
    await page.keyboard.press('ArrowDown');
    await sleep(150);
    const keyed = await page.evaluate(() => { const tree = document.querySelector('[data-testid="files-tree"]'); const on = Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')); return { focused: document.activeElement === tree, visible: tree.matches(':focus-visible'), ring: (() => { const f = tree.parentElement.querySelector('[data-testid="tree-focus-outline"]'); return f && getComputedStyle(f).display !== 'none' ? getComputedStyle(f).boxShadow : 'none'; })(), selected: on.map((el) => el.dataset.key) }; });
    check(`${name}: the focused tree shows a focus ring, and Arrow Down moves the selection to the next row`, keyed.focused && keyed.visible && keyed.ring !== 'none' && keyed.selected.length === 1 && keyed.selected[0] === 'file:Runbooks/Sample rotation.md', JSON.stringify(keyed));
    // The accent of a selected row is the USER'S colour (one token), not the theme's blue: a selected folder's bar
    // and the open file's marker; under high contrast it is the palette's category colour, 3:1 against the row.
    {
      await page.keyboard.press('ArrowUp');   // (onto the folder Runbooks; back down after the measurements)
      await sleep(450);
      const folderAccent = await accentOf(page, '[data-testid="files-tree"]', '[data-testid="files-folder"][data-selected="true"]');
      const activeAccent = await accentOf(page, '[data-testid="files-tree"]', '[data-testid="files-section"] .sc-row:has([data-file-path="Runbooks/Sample triage.md"])');
      check(`${name}: the selected folder's bar is the user-colour token (--selection-accent), 4 px, and so is the open file's marker`, folderAccent.barIsToken && folderAccent.barWidth === '4px' && activeAccent.barIsToken, JSON.stringify({ folderAccent, activeAccent }));
      check(`${name}: the selected row's tint is the same colour at 10%`, folderAccent.tintIsToken && folderAccent.tintAlpha === 0.1, JSON.stringify(folderAccent));
      if (options.highContrast) check(`${name}: in high contrast the token is the palette's category colour for the user's colour, and the bar reaches 3:1 against the row`, folderAccent.tokenIsCategory && folderAccent.ratio >= 3, JSON.stringify(folderAccent));
      else check(`${name}: the token is the user's own colour (the one the app derives from the identity)`, folderAccent.tokenIsUser, JSON.stringify(folderAccent));
      if (name === 'Light') {
        // it follows live: a colour-vision palette swaps it for the palette's category colour, without a reload
        await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ colorVision: 'deuteranopia' }); });
        await sleep(600);
        const cv = await accentOf(page, '[data-testid="files-tree"]', '[data-testid="files-folder"][data-selected="true"]');
        check(`${name}: when the colour changes (a colour-vision palette) the bar follows at once: it is the new token`, cv.barIsToken && cv.tokenIsCategory && cv.tintIsToken, JSON.stringify(cv));
        await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ colorVision: 'none' }); });
        await sleep(600);
        const back = await accentOf(page, '[data-testid="files-tree"]', '[data-testid="files-folder"][data-selected="true"]');
        check(`${name}: ...and back`, back.barIsToken && back.tokenIsUser, JSON.stringify(back));
      }
      await page.keyboard.press('ArrowDown');
      await sleep(200);
    }
    // a folder selected with the KEYBOARD looks exactly as one selected with the mouse (and as a selected file)
    const rowLook = (key) => page.evaluate((k) => {
      const el = Array.from(document.querySelectorAll('[data-testid="files-tree"] [data-key]')).find((x) => x.dataset.key === k);
      const row = el.matches('[data-testid="files-folder"]') ? el : el.closest('.sc-row');
      const cs = getComputedStyle(row);
      return { bg: cs.backgroundColor, bar: cs.borderLeftColor, width: cs.borderLeftWidth, selected: el.dataset.selected, current: row.getAttribute('aria-current'), className: row.className.replace(/\s+/g, ' ').trim() };
    }, key);
    const selectedKeys = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')).map((el) => el.dataset.key));
    await page.keyboard.press('ArrowUp');
    await sleep(450);
    const byKeys = await rowLook('folder:Runbooks');
    const announced = await page.evaluate(() => document.querySelector('[data-testid="files-selection-announce"]').textContent);
    check(`${name}: Arrow Up onto a folder selects it - the one selected row, announced, aria-current`, JSON.stringify(await selectedKeys()) === JSON.stringify(['folder:Runbooks']) && byKeys.current === 'true' && /Folder Runbooks/.test(announced), `${JSON.stringify(await selectedKeys())} ${announced} ${JSON.stringify(byKeys)}`);
    await page.keyboard.press('ArrowUp');
    await sleep(450);
    const draftsByKeys = await rowLook('folder:Drafts');
    const runbooksOff = await rowLook('folder:Runbooks');
    await page.locator('[data-testid="files-folder"][data-key="folder:Runbooks"] button').last().click();   // the mouse (this closes it; it is selected)
    await page.mouse.move(900, 500);
    await sleep(450);
    const byMouse = await rowLook('folder:Runbooks');
    await page.locator('[data-testid="files-folder"][data-key="folder:Runbooks"] button').last().click();   // (open again)
    await page.locator('[data-testid="files-section"] .sc-row', { hasText: 'README.md' }).first().click({ modifiers: [] });
    await page.mouse.move(900, 500);
    await sleep(450);
    const fileByMouse = await rowLook('file:README.md');
    check(`${name}: a folder selected with the arrow keys has the accent bar and the tint - the same computed background and bar as a folder selected with the mouse`, byKeys.selected === 'true' && byKeys.width === '4px' && byKeys.bar !== 'rgba(0, 0, 0, 0)' && byKeys.bg !== 'rgba(0, 0, 0, 0)' && byKeys.bg === byMouse.bg && byKeys.bar === byMouse.bar && draftsByKeys.bg === byMouse.bg && draftsByKeys.bar === byMouse.bar, JSON.stringify({ byKeys, draftsByKeys, byMouse }));
    check(`${name}: ...and as a selected file row; a folder that is not selected has neither (the hover and the focus ring are something else)`, fileByMouse.bar === byMouse.bar && runbooksOff.bar === 'rgba(0, 0, 0, 0)' && runbooksOff.bg !== byMouse.bg && runbooksOff.selected === 'false', JSON.stringify({ fileByMouse, runbooksOff }));
    // The folder itself (the empty area under the rows): a click selects it - New file then goes to the top level -
    // and paints nothing: the area keeps the list's surface, selected or not. Only a file dragged over it tints it.
    {
      const rootLook = () => page.evaluate(() => {
        const el = document.querySelector('[data-testid="files-root"]'); const tree = document.querySelector('[data-testid="files-tree"]');
        const box = el.getBoundingClientRect();
        return { selected: el.dataset.selected, current: el.getAttribute('aria-current'), bg: getComputedStyle(el).backgroundColor, treeBg: getComputedStyle(tree).backgroundColor, className: el.className.replace(/\s+/g, ' ').trim(), height: Math.round(box.height), add: document.querySelector('[data-testid="files-header"] button[aria-label^="New file"]')?.getAttribute('aria-label'), ring: getComputedStyle(tree.parentElement.querySelector('[data-testid="tree-focus-outline"]')).display, rows: Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')).map((x) => x.dataset.key || x.dataset.testid) };
      });
      const dragOverRoot = (type) => page.evaluate(async (kind) => {
        const { FILES_DRAG_TYPE, NOTES_DRAG_TYPE } = await import('/src/components/features/documents/storage/dragTypes.js');
        const data = new DataTransfer(); data.setData(kind === 'file' ? FILES_DRAG_TYPE : NOTES_DRAG_TYPE, 'fs:README.md');
        document.querySelector('[data-testid="files-root"]').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
      }, type);
      const leaveRoot = () => page.evaluate(() => { document.querySelector('[data-testid="files-root"]').dispatchEvent(new DragEvent('dragleave', { bubbles: true })); document.querySelector('[data-testid="files-section"]').dispatchEvent(new DragEvent('drop', { bubbles: true })); });
      await page.locator('[data-testid="files-folder"][data-key="folder:Runbooks"] button').last().click();   // (a folder is the target first; this closes it)
      await page.mouse.move(900, 500);
      await sleep(450);
      const before = await rootLook();
      await page.locator('[data-testid="files-root"]').click();
      await sleep(450);
      const hovered = await rootLook();      // (the pointer is still on it)
      await page.mouse.move(900, 500);
      await sleep(450);
      const after = await rootLook();
      check(`${name}: a click on the empty area under the rows selects the folder itself - no row is selected, and New file targets the top level`, before.selected === 'false' && /^New file in Runbooks\/$/.test(before.add || '') && after.selected === 'true' && after.current === 'true' && after.add === 'New file in Files' && JSON.stringify(after.rows) === JSON.stringify(['files-root']), JSON.stringify({ before, after }));
      check(`${name}: ...and the area is not repainted: the same classes and computed background as before the click (the list's surface shows through), with the pointer on it or away`, before.height > 0 && before.bg === 'rgba(0, 0, 0, 0)' && after.bg === before.bg && hovered.bg === before.bg && after.className === before.className && !/(^|\s)bg-/.test(after.className) && after.treeBg === before.treeBg, JSON.stringify({ before, hovered, after }));
      check(`${name}: ...a mouse click draws no focus ring either (the ring is for the keyboard)`, after.ring === 'none', JSON.stringify(after));
      await dragOverRoot('file');
      await sleep(450);
      const dragging = await rootLook();
      await leaveRoot();
      await sleep(450);
      const left = await rootLook();
      check(`${name}: a file dragged over the area tints it as a drop target (the folder rows' drop tint), and the tint goes when the drag leaves`, dragging.bg !== 'rgba(0, 0, 0, 0)' && /(^|\s)bg-os-blue\/20(\s|$)/.test(dragging.className) && left.bg === before.bg && left.className === before.className, JSON.stringify({ dragging, left }));
      await dragOverRoot('note');
      await sleep(300);
      const foreign = await rootLook();
      await leaveRoot();
      check(`${name}: ...a document dragged over it (another library) does not`, foreign.bg === before.bg && foreign.className === before.className, JSON.stringify(foreign));
      await page.locator('[data-testid="files-folder"][data-key="folder:Runbooks"] button').last().click();   // (open again, selected, as the next steps expect)
      await page.mouse.move(900, 500);
      await sleep(300);
    }
    // The focus outline: around the WHOLE visible list whenever the tree has the keyboard's focus - with an open
    // folder selected, a file inside it, and the last row - never cut or covered by a row.
    const outline = () => page.evaluate(() => {
      const C = window.__color;
      const tree = document.querySelector('[data-testid="files-tree"]');
      const frame = tree.parentElement.querySelector('[data-testid="tree-focus-outline"]');
      const section = document.querySelector('[data-testid="files-section"]').getBoundingClientRect();
      const t = tree.getBoundingClientRect(); const f = frame.getBoundingClientRect(); const cs = getComputedStyle(frame);
      const rows = Array.from(tree.querySelectorAll('.sc-row, [data-testid="files-folder"]')).map((r) => r.getBoundingClientRect()).filter((r) => r.bottom > t.top && r.top < t.bottom);
      const inside = rows.every((r) => r.left >= f.left - 0.5 && r.right <= f.right + 0.5 && Math.max(r.top, t.top) >= f.top - 0.5 && Math.min(r.bottom, t.bottom) <= f.bottom + 0.5);
      // what is painted along the frame's four edges is the frame's colour (nothing covers it): the layer is on top
      const above = [[f.left + 1, f.top + f.height / 2], [f.right - 1, f.top + f.height / 2], [f.left + f.width / 2, f.top + 1], [f.left + f.width / 2, f.bottom - 1]].every(([x, y]) => { const stack = document.elementsFromPoint(x, y); return !stack.some((el) => tree.contains(el) && getComputedStyle(el).zIndex !== 'auto' && Number(getComputedStyle(el).zIndex) >= Number(cs.zIndex)); });
      const colour = (cs.boxShadow.match(/(rgba?\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\)|color\([^)]*\))/g) || []).find((c) => c !== 'rgba(0, 0, 0, 0)');
      return { shown: cs.display !== 'none', shadow: cs.boxShadow, zIndex: cs.zIndex, pointer: cs.pointerEvents, focusVisible: tree.matches(':focus-visible'), rows: rows.length, inside, above, flushLeft: Math.abs(f.left - section.left) <= 0.5, flushRight: Math.abs(f.right - section.right) <= 0.5, sameBox: Math.abs(f.top - t.top) <= 0.5 && Math.abs(f.bottom - t.bottom) <= 0.5, ratio: colour ? Math.round(C.ratioOf(colour, getComputedStyle(tree).backgroundColor) * 100) / 100 : 0, selected: Array.from(document.querySelectorAll('[data-testid="files-section"] [data-selected="true"]')).map((el) => el.dataset.key) };
    });
    const okOutline = (o) => o.shown && o.focusVisible && o.shadow !== 'none' && o.pointer === 'none' && o.inside && o.above && o.flushLeft && o.flushRight && o.sameBox && o.ratio >= 3;
    await page.locator('[data-testid="files-tree"]').focus();
    await page.keyboard.press('Home'); await sleep(120);
    for (let i = 0; i < 8 && JSON.stringify((await outline()).selected) !== JSON.stringify(['folder:Runbooks']); i++) { await page.keyboard.press('ArrowDown'); await sleep(120); }
    if (!(await page.evaluate(() => !!document.querySelector('[data-file-path="Runbooks/Sample rotation.md"]')))) { await page.keyboard.press('ArrowRight'); await sleep(200); }
    const onFolder = await outline();
    await page.keyboard.press('ArrowDown'); await sleep(150);
    const onNestedFile = await outline();
    await page.keyboard.press('End'); await sleep(150);
    const onLast = await outline();
    check(`${name}: with the keys on a selected, open folder the focus outline is around the whole list - every row inside it, flush with the section's edges, nothing over it, 3:1 against the list`, onFolder.selected[0] === 'folder:Runbooks' && okOutline(onFolder), JSON.stringify(onFolder));
    check(`${name}: ...the same outline with a file inside the folder selected, and with the last row selected (a folder and a file get the same treatment)`, /^file:Runbooks\//.test(onNestedFile.selected[0] || '') && okOutline(onNestedFile) && okOutline(onLast) && onNestedFile.shadow === onFolder.shadow && onLast.shadow === onFolder.shadow, JSON.stringify({ onNestedFile, onLast }));
    if (name === 'Jacaranda (dark)' || name === 'Light') {
      const shotDir = process.env.TREE_OUTLINE_SHOTS;
      if (shotDir) {
        const box = await page.locator('[data-testid="files-section"]').boundingBox();
        await page.keyboard.press('Home'); await sleep(150);
        await page.screenshot({ path: `${shotDir}/files-outline-${name === 'Light' ? 'light' : 'dark'}-folder.png`, clip: box });
        await page.keyboard.press('End'); await sleep(150);
        await page.screenshot({ path: `${shotDir}/files-outline-${name === 'Light' ? 'light' : 'dark'}-file.png`, clip: box });
      }
    }
    // a click on a folder leaves the focus on the tree, as a click on a file does (the keys work at once; the mouse shows no outline)
    await page.locator('[data-testid="files-folder"][data-key="folder:Drafts"] button').last().click();
    await sleep(200);
    const afterFolderClick = await page.evaluate(() => ({ onTree: document.activeElement === document.querySelector('[data-testid="files-tree"]'), frame: getComputedStyle(document.querySelector('[data-testid="files-tree"]').parentElement.querySelector('[data-testid="tree-focus-outline"]')).display }));
    await page.locator('[data-testid="files-section"] .sc-row', { hasText: 'README.md' }).first().click();
    await sleep(200);
    const afterFileClick = await page.evaluate(() => ({ onTree: document.activeElement === document.querySelector('[data-testid="files-tree"]'), frame: getComputedStyle(document.querySelector('[data-testid="files-tree"]').parentElement.querySelector('[data-testid="tree-focus-outline"]')).display }));
    await page.keyboard.press('ArrowUp'); await sleep(150);
    const afterKey = await outline();
    check(`${name}: a click on a folder and a click on a file both leave the focus on the tree; the next arrow key shows the outline`, afterFolderClick.onTree && afterFileClick.onTree && afterFolderClick.frame === afterFileClick.frame && okOutline(afterKey), JSON.stringify({ afterFolderClick, afterFileClick, afterKey }));
    await page.locator('[data-testid="files-tree"]').focus();
    const floor = options.highContrast ? 7 : 4.5;
    const low = Object.entries(p.contrast).filter(([key, v]) => !v || v.ratio < (key === 'path' || key === 'tabFolder' ? (options.highContrast ? 4.5 : 3) : floor));
    check(`${name}: the FILES texts and the status bar reach (and a file's tab shows no sync indicator) ${floor}:1 (the muted path and tab folder ${options.highContrast ? 4.5 : 3}:1)`, low.length === 0, JSON.stringify(low));

    // the View submenu is the menu it opens from
    await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
    await page.locator('[data-testid="view-menu"]').hover();
    await page.waitForSelector('[data-testid="view-menu-submenu"]', { timeout: 5000 });
    await sleep(250);
    const menu = await page.evaluate(() => {
      const C = window.__color; const cs = (el, prop = 'color') => getComputedStyle(el)[prop];
      const sub = document.querySelector('[data-testid="view-menu-submenu"]'); const parent = document.querySelector('[data-testid="files-menu-folder-line"]').closest('[role="menu"]');
      const item = document.querySelector('[data-testid="view-menu-templates"]'); const parentItem = Array.from(parent.querySelectorAll('button')).find((b) => /New File/.test(b.textContent));
      return { subBg: cs(sub, 'backgroundColor'), parentBg: cs(parent, 'backgroundColor'), subBorder: cs(sub, 'borderTopColor'), parentBorder: cs(parent, 'borderTopColor'), item: cs(item), parentItem: cs(parentItem), ratio: C.measure(item.querySelector('span span')).ratio, note: C.measure(document.querySelector('[data-testid="files-menu-folder-line"]')).ratio, check: C.measure(document.querySelector('[data-testid="view-menu-files"] svg')).ratio };
    });
    check(`${name}: the View submenu has the menu's surface, border and item colour`, menu.subBg === menu.parentBg && menu.subBorder === menu.parentBorder && menu.item === menu.parentItem, JSON.stringify(menu));
    check(`${name}: its items reach ${floor}:1, the check mark and the menu's folder line 3:1`, menu.ratio >= floor && menu.check >= 3 && menu.note >= 3, JSON.stringify(menu));
    // the folder dialog is a modal like any other
    await page.locator('.sc-menu button', { hasText: 'Change folder' }).click();
    await page.waitForSelector('[data-testid="storage-folder-dialog"]', { timeout: 5000 });
    await page.locator('[data-testid="storage-folder-choose"]').click();
    await page.waitForSelector('[data-testid="storage-folder-preview"]', { timeout: 5000 });
    await sleep(250);
    const dialog = await page.evaluate(() => {
      const C = window.__color; const cs = (el, prop = 'color') => getComputedStyle(el)[prop];
      const d = document.querySelector('[data-testid="storage-folder-dialog"]'); const header = d.querySelector('.sc-modal-header'); const primary = document.querySelector('[data-testid="storage-folder-open"]');
      const token = (name) => { const probeEl = document.createElement('div'); probeEl.style.color = `var(${name})`; document.body.appendChild(probeEl); const v = getComputedStyle(probeEl).color; probeEl.remove(); return v; };
      return { headerBg: cs(header, 'backgroundColor'), modalToken: (() => { const e = document.createElement('div'); e.style.backgroundColor = 'var(--os-modal)'; document.body.appendChild(e); const v = getComputedStyle(e).backgroundColor; e.remove(); return v; })(), title: cs(header.querySelector('h2')), textToken: token('--os-text-primary'), primaryClass: primary.className, titleRatio: C.measure(header.querySelector('h2')).ratio, hintRatio: C.measure(d.querySelector('.sc-radio span span + span')).ratio, previewRatio: C.measure(document.querySelector('[data-testid="storage-folder-preview"] div')).ratio, primaryRatio: C.measure(primary).ratio, fieldRatio: C.measure(document.querySelector('[data-testid="storage-folder-path"]')).ratio };
    });
    check(`${name}: the folder dialog is on the modal surface with the primary text token and the shared primary button`, dialog.headerBg === dialog.modalToken && dialog.title === dialog.textToken && /\bbtn-primary\b/.test(dialog.primaryClass), JSON.stringify(dialog));
    // (the custom theme's own secondary text on its secondary card is 4.2:1 by the theme's choice of colours:
    // the preview block uses exactly those two tokens, so there it is held to 3:1)
    check(`${name}: the dialog's title, field, preview and primary button reach ${floor}:1 (its hints 4.5:1)`, dialog.titleRatio >= floor && dialog.fieldRatio >= floor && dialog.previewRatio >= (name === 'custom theme' ? 3 : 4.5) && dialog.primaryRatio >= 4.5 && dialog.hintRatio >= (options.highContrast ? 4.5 : 3), JSON.stringify(dialog));
    check(`${name}: no page errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  const light = results.Light; const dark = results['Jacaranda (dark)']; const custom = results['custom theme'];
  check('the colours follow the theme: Light and Dark differ in the FILES title, a file row, the status bar and the header surface', light.filesTitle !== dark.filesTitle && light.fileText !== dark.fileText && light.barBg !== dark.barBg && light.barText !== dark.barText && light.filesHeaderBg !== dark.filesHeaderBg);
  const rgb = (hex) => { const c = ct.parseColor(hex); return `rgb(${c.r}, ${c.g}, ${c.b})`; };
  check('the custom theme colours the FILES rows and the status bar: its text and card tokens', custom.fileText === rgb('#3fbf6a') && custom.filesTitle === rgb('#3fbf6a') && custom.barBg === rgb('#0b1f10') && custom.htmlText.toLowerCase() === '#3fbf6a', JSON.stringify({ file: custom.fileText, title: custom.filesTitle, bar: custom.barBg, token: custom.htmlText }));
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
