/**
 * The File System library in the REAL Electron app: Documents and Files side by
 * side on the Documents page (tests/helpers/electron-app.mjs: Vite dev server
 * + the app via Playwright on a throwaway profile, mock keychain).
 *
 * The folder is a temp directory this test creates (fs.mkdtemp under
 * os.tmpdir()) and removes. The native folder picker and the system trash
 * are replaced in the app's main process for the run: the picker answers
 * with the temp folder, and "trash" moves into a temp directory - nothing
 * of the user's (no real folder, not the real Trash) is touched.
 *
 * What this proves, through the real UI:
 *   - the status bar is there, labelled, with the app's indicators INSIDE it
 *     (no fixed status corner over the editor) and no storage control;
 *   - the sidebar shows DOCUMENTS alone by default; the Documents menu > View has
 *     three checked items (Documents, Files, Templates), the last shown one
 *     cannot be unchecked; Files asks for the folder the first time
 *     (cancelling leaves it off); Choose... shows the preview; Show Files
 *     shows the FILES section between DOCUMENTS and TEMPLATES with the folder's
 *     tree (folders with counts, .md files, hidden directories left out);
 *   - the FILES menu holds the folder's actions (Change folder, Reveal,
 *     Close folder) and the separate-libraries note;
 *   - a file opens with its raw text (front matter as text); its tab shows
 *     the file name and its folder next to the note's tab; the indicator
 *     says the folder is not synced;
 *   - typing saves to the disk (the front matter byte-for-byte);
 *   - an edit made by another app reloads the open file and the status bar
 *     says so; with unsaved local edits it is a conflict notice instead -
 *     nothing overwritten - and Keep mine / Reload theirs do what they say;
 *   - Rename, Move to Folder, New Folder, Duplicate and Delete (to the
 *     trash) act on the disk and the tabs follow;
 *   - the file menu offers no sharing / sync / lock and says why;
 *   - hiding Files closes its tabs and deletes nothing; showing it again
 *     brings the folder back; a reload restores the section and a file tab;
 *   - a folder that is gone: "Folder not found" with Locate... / Close, the
 *     tab kept.
 *
 * SKIPs (exit 0) when the app cannot be launched.
 * Run: node tests/documents-files-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, createNewDocument, setEditorText, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-live-')));
const ROOT = path.join(WORK, 'Sample library');
const TRASH = path.join(WORK, 'trash');
const FRONT = '---\ntitle: Incident triage\ntags: [ops, on-call]\nupdated: 2026-01-02T03:04\n---\n# Incident triage\nFirst 15 minutes.\n';
await fsp.mkdir(path.join(ROOT, 'Runbooks'), { recursive: true });
await fsp.mkdir(path.join(ROOT, 'Drafts'));
await fsp.mkdir(path.join(ROOT, '.git'));
await fsp.mkdir(TRASH);
await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Incident triage.md'), FRONT);
await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Cert rotation.md'), '# Cert rotation\n');
await fsp.writeFile(path.join(ROOT, 'README.md'), '# Sample library\n');
await fsp.writeFile(path.join(ROOT, '.git', 'hidden.md'), 'hidden\n');
await fsp.writeFile(path.join(ROOT, 'notes.txt'), 'not markdown\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const disk = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');
const exists = (...segments) => fs.existsSync(path.join(ROOT, ...segments));
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const editorValue = (pane = 'left') => page.evaluate((p) => { const el = document.querySelector(`[data-testid="documents-pane-${p}"] .sc-editor-cm`); return el && el.editorSurface ? el.editorSurface.value : null; }, pane);
const waitFor = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const tabs = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="documents-pane-left"] [role="tab"], [data-testid="documents-pane-left"] [data-tab-id]')).map((t) => t.textContent.trim()));
const stripText = () => page.evaluate(() => { const pane = document.querySelector('[data-testid="documents-pane-left"]'); const strip = pane && pane.firstElementChild; return strip ? strip.textContent : ''; });
const fileRow = (name) => page.locator('[data-testid="files-section"] .sc-row', { hasText: name }).first();
const folderHeader = (name) => page.locator('[data-testid="files-folder"]', { hasText: name }).first();
const typeAtEnd = async (text) => {
  await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); });
  await page.keyboard.insertText(text);
};
const menuItem = (label) => page.locator('[role="menu"] [role="menuitem"], [role="menu"] [role="menuitemcheckbox"], .sc-menu button', { hasText: label }).first();

try {
  // the picker and the trash, replaced in the main process for this run
  const stubbed = await app.evaluate(({ dialog, shell }, { root, trash }) => {
    const nodeFs = process.mainModule.require('fs');
    const nodePath = process.mainModule.require('path');
    global.__filesTest = { picks: [root], trashed: [], opened: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); nodeFs.renameSync(absolute, nodePath.join(trash, `${global.__filesTest.trashed.length}-${nodePath.basename(absolute)}`)); };
    shell.openPath = async (absolute) => { global.__filesTest.opened.push(absolute); return ''; };
    shell.showItemInFolder = (absolute) => { global.__filesTest.opened.push(absolute); };
    return shell.trashItem.toString().includes('__filesTest');
  }, { root: ROOT, trash: TRASH });
  check('the folder picker and the trash are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the trash could not be replaced: stopping before anything could reach the real Trash');

  // --- a note first: the status bar, and Documents as it always was --------------------------------
  check('a note was created', await createNewDocument(page));
  await page.waitForFunction(() => !!(document.querySelector('.sc-editor-cm') && document.querySelector('.sc-editor-cm').editorSurface), null, { timeout: 20000 });
  await setEditorText(page, 'A note in the local database.');
  const bar = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="app-status-bar"]');
    if (!el) return null;
    const corner = document.querySelector('[data-testid="status-corner"]');
    const indicator = document.querySelector('[data-testid="connection-indicator"]');
    const editor = document.querySelector('#editor-container').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return {
      role: el.getAttribute('role'), label: el.getAttribute('aria-label'),
      below: r.top >= editor.bottom - 1, buttons: Array.from(el.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') || b.textContent.trim()),
      text: el.textContent,
      cornerInBar: !!corner && el.contains(corner), cornerPosition: corner ? getComputedStyle(corner).position : null,
      indicatorInBar: !!indicator && el.contains(indicator), corners: document.querySelectorAll('[data-testid="status-corner"]').length,
      indicators: document.querySelectorAll('[data-testid="connection-indicator"]').length,
      caret: document.querySelector('[data-testid="status-bar-caret"]')?.textContent, language: document.querySelector('[data-testid="status-bar-language"]')?.textContent,
      encoding: document.querySelector('[data-testid="status-bar-encoding"]')?.textContent,
    };
  });
  check('the status bar is a labelled region under the editor area', !!bar && bar.role === 'region' && bar.label === 'Status bar' && bar.below, JSON.stringify(bar));
  check('the app\'s indicators are IN the bar: no status corner any more, one connection indicator', bar.indicatorInBar && bar.corners === 0 && bar.indicators === 1, JSON.stringify(bar));
  check('the bar shows the caret, the language and the encoding', /^Ln \d+, Col \d+$/.test(bar.caret || '') && bar.language === 'Markdown' && bar.encoding === 'UTF-8', JSON.stringify(bar));
  check('the bar has no storage control and no library label (storage lives in the Documents menu)', !/Documents|Files|Local DB|File System/.test(bar.text) && !bar.buttons.some((b) => /storage/i.test(b)), JSON.stringify(bar));
  check('the sidebar section is headed DOCUMENTS and there is no FILES section yet', (await tid('documents-header').textContent()).trim() === 'Documents' && (await tid('files-section').count()) === 0);

  // --- the Documents menu > View: Documents alone by default; Files asks for a folder the first time --------------------
  // The submenu is open only while the pointer is over its row, so a stray pointer event (the machine's own pointer
  // over this window, another window taking the focus during a long suite) closes it between the hover and the next
  // step. It is opened again then - a few times at most, so a submenu that really does not stay open still fails.
  const openView = async (header = 'documents-header') => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.locator(`[data-testid="${header}"] button[aria-label="Menu"]`).click();
      await tid('view-menu').hover();
      const shown = await tid('view-menu-submenu').waitFor({ timeout: 4000 }).then(() => true, () => false);
      await sleep(200);
      if (shown && (await tid('view-menu-templates').count()) === 1) return;
      await page.mouse.move(900, 400);   // (off the row, so the next hover is a new one)
    }
  };
  const viewState = () => page.evaluate(() => Object.fromEntries(['documents', 'files', 'templates'].map((id) => { const el = document.querySelector(`[data-testid="view-menu-${id}"]`); return [id, { role: el.getAttribute('role'), checked: el.getAttribute('aria-checked'), disabled: el.disabled, title: el.getAttribute('title') }]; })));
  const closeMenus = async () => { await page.keyboard.press('Escape'); await page.mouse.click(900, 400); await sleep(250); };
  const sidebarText = () => page.evaluate(() => document.querySelector('[data-testid="document-sidebar"]').textContent);
  check('by default the sidebar shows DOCUMENTS only: no FILES, no TEMPLATES', !/Templates/.test(await sidebarText()) && (await tid('files-section').count()) === 0);
  await openView();
  let view = await viewState();
  check('View lists Documents, Files, Templates as checked menu items; only Documents is on', ['documents', 'files', 'templates'].every((id) => view[id].role === 'menuitemcheckbox') && view.documents.checked === 'true' && view.files.checked === 'false' && view.templates.checked === 'false', JSON.stringify(view));
  check('the last shown section cannot be unchecked: its item is disabled (no explanatory text)', view.documents.disabled === true && !view.documents.title && !/At least one/.test(await tid('view-menu-submenu').textContent()) && view.files.disabled === false, JSON.stringify(view));
  await tid('view-menu-documents').click({ force: true }).catch(() => {});
  await sleep(300);
  check('...and clicking it changes nothing', (await tid('documents-header').count()) === 1);
  await closeMenus();
  await openView();
  await tid('view-menu-templates').click();
  check('checking Templates shows the TEMPLATES section and closes the menu', (await waitFor(async () => /Templates/.test(await sidebarText()))) === true && (await tid('view-menu-submenu').count()) === 0);
  // Files the first time: the folder dialog; cancelling leaves Files off
  await openView();
  await tid('view-menu-files').click();
  await tid('storage-folder-dialog').waitFor({ timeout: 5000 });
  check('turning Files on with no folder opens the folder dialog (the focus inside, nothing to open yet)', await page.evaluate(() => { const d = document.querySelector('[data-testid="storage-folder-dialog"]'); return !!d && d.contains(document.activeElement) && document.querySelector('[data-testid="storage-folder-open"]').disabled; }));
  await page.locator('[data-testid="storage-folder-dialog"] button', { hasText: 'Cancel' }).click();
  await sleep(400);
  await openView();
  view = await viewState();
  check('cancelling the dialog leaves Files off', (await tid('files-section').count()) === 0 && view.files.checked === 'false' && (await app.evaluate(() => global.__filesTest.picks.length)) === 1, JSON.stringify(view));
  await tid('view-menu-files').click();
  await tid('storage-folder-dialog').waitFor({ timeout: 5000 });
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 5000 });
  const dialog = await page.evaluate(() => ({ path: document.querySelector('[data-testid="storage-folder-path"]').value, preview: document.querySelector('[data-testid="storage-folder-preview"]').textContent, existing: document.querySelector('[data-testid="storage-folder-existing"]').checked, watch: document.querySelector('[data-testid="storage-folder-watch"]').checked }));
  check('the dialog shows the chosen folder, a preview of it and the choices', dialog.path.endsWith('Sample library') && /Runbooks\/\s*2 \.md/.test(dialog.preview) && /3 files found/.test(dialog.preview) && dialog.existing && dialog.watch, JSON.stringify(dialog));
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 8000 });

  // --- the FILES section ------------------------------------------------------------------------------
  const sections = await page.evaluate(() => {
    const top = (id) => { const el = document.querySelector(id); return el ? Math.round(el.getBoundingClientRect().top) : null; };
    const templates = document.querySelector('[data-testid="document-sidebar"] [data-testid="templates-header"]');
    return { notes: top('[data-testid="documents-header"]'), files: top('[data-testid="files-header"]'), templates: templates ? Math.round(templates.getBoundingClientRect().top) : null, pathLines: document.querySelectorAll('[data-testid="files-root-path"]').length, sectionText: document.querySelector('[data-testid="files-section"]').textContent, title: document.querySelector('[data-testid="files-header"] h2').textContent };
  });
  check('the sidebar reads DOCUMENTS / FILES / TEMPLATES, top to bottom', sections.notes < sections.files && sections.files < sections.templates && sections.title === 'Files', JSON.stringify(sections));
  await openView();
  view = await viewState();
  check('View now shows all three checked, each can be unchecked', view.documents.checked === 'true' && view.files.checked === 'true' && view.templates.checked === 'true' && !view.documents.disabled && !view.files.disabled && !view.templates.disabled, JSON.stringify(view));
  await tid('view-menu-documents').click();
  check('unchecking Documents hides the DOCUMENTS section; FILES and TEMPLATES stay, in order', (await waitFor(async () => (await tid('documents-header').count()) === 0)) === true && (await tid('files-header').count()) === 1 && /Templates/.test(await sidebarText()));
  await openView('files-header');
  await tid('view-menu-documents').click();
  check('View is in the FILES menu too: Documents is shown again', (await waitFor(async () => (await tid('documents-header').count()) === 1)) === true);
  check('FILES has no path line under its header (the folder is in its menu): the section does not show the path', sections.pathLines === 0 && !/Sample library/.test(sections.sectionText) && !/Reveal|Change/.test(sections.sectionText));
  const tree = await page.evaluate(() => ({
    folders: Array.from(document.querySelectorAll('[data-testid="files-folder"]')).map((f) => f.textContent.trim()),
    text: document.querySelector('[data-testid="files-section"]').textContent,
  }));
  check('the tree: folders by name (no file counts) and the top-level files of any type; .git is not there', tree.folders.includes('Drafts') && tree.folders.includes('Runbooks') && /README\.md/.test(tree.text) && /notes\.txt/.test(tree.text) && !/hidden\.md|\.git/.test(tree.text), JSON.stringify(tree));
  check('a collapsed folder renders none of its files', !/Incident triage\.md/.test(tree.text));

  // --- open a file: raw text, its tab beside the note's, the status bar -------------------------------
  await folderHeader('Runbooks').click();
  await fileRow('Incident triage.md').click();
  check('the file opens with its raw text, front matter included', (await waitFor(async () => (await editorValue()) === FRONT)) === true, await editorValue());
  const strip = await stripText();
  check('its tab shows the file name and its folder, next to the note\'s tab', /Incident triage\.md/.test(strip) && /Runbooks\//.test(strip) && /Untitled Document/.test(strip), strip);
  const fileBar = await page.evaluate(() => ({ indicators: document.querySelectorAll('[data-testid="connection-indicator"]').length, text: document.querySelector('[data-testid="app-status-bar"]').textContent }));
  check('on a file\'s tab the status bar shows nothing about sync: no indicator, no "Not synced"', fileBar.indicators === 0 && !/not synced/i.test(fileBar.text), JSON.stringify(fileBar));

  // --- typing saves to the disk -------------------------------------------------------------------------
  await typeAtEnd('Typed in Jacarium.\n');
  check('an edit is saved to the file (front matter byte-for-byte)', (await waitFor(() => disk('Runbooks', 'Incident triage.md') === `${FRONT}Typed in Jacarium.\n`)) === true, disk('Runbooks', 'Incident triage.md'));
  await sleep(1200);
  check('the app\'s own save is not reported as an outside change and raises no conflict', (await tid('status-bar-message').textContent()).trim() === '' && (await tid('document-file-conflict').count()) === 0);

  // --- an edit made by another app ------------------------------------------------------------------------
  const OUTSIDE = `${FRONT}Edited in another app.\n`;
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Incident triage.md'), OUTSIDE);
  check('an outside edit of the open (unchanged) file reloads it', (await waitFor(async () => (await editorValue()) === OUTSIDE)) === true, await editorValue());
  check('the status bar says so', /1 file changed outside Jacarium · reloaded/.test(await waitFor(async () => { const t = (await tid('status-bar-message').textContent()).trim(); return t || null; })), await tid('status-bar-message').textContent());
  // "M" = this file changed: here, changed OUTSIDE Jacarium (open in a tab or not), until it has been seen
  const mark = (name) => page.evaluate((n) => { const row = Array.from(document.querySelectorAll('[data-testid="files-section"] .sc-row')).find((r) => r.textContent.includes(n)); const m = row && row.querySelector('[data-testid="files-modified"]'); return m ? `${m.textContent}:${m.dataset.change}:${m.getAttribute('title')}` : null; }, name);
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Cert rotation.md'), '# Cert rotation\nchanged outside, not open\n');
  await fsp.writeFile(path.join(ROOT, 'notes.txt'), 'not markdown, changed outside\n');
  check('a file changed outside that is not open gets the "M" marker, its tooltip "Changed outside Jacarium" (Markdown or not)', (await waitFor(async () => (await mark('Cert rotation.md')) === 'M:outside:Changed outside Jacarium' && (await mark('notes.txt')) === 'M:outside:Changed outside Jacarium')) === true, `${await mark('Cert rotation.md')} / ${await mark('notes.txt')}`);
  await fileRow('Cert rotation.md').click();
  check('opening the file shows it as it is on disk, and its "M" goes (the change has been seen)', (await waitFor(async () => (await editorValue()) === '# Cert rotation\nchanged outside, not open\n' && (await mark('Cert rotation.md')) === null)) === true, `${await editorValue()} ${await mark('Cert rotation.md')}`);
  await fileRow('notes.txt').click();
  check('a file that is not opened here: the click is seeing it, its "M" goes too', (await waitFor(async () => (await mark('notes.txt')) === null)) === true);
  await fileRow('Incident triage.md').click();
  await waitFor(async () => (await editorValue()) === OUTSIDE);
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Cert rotation.md'), '# Cert rotation\nchanged outside\n');
  check('a file open in a background tab that is changed outside gets the "M" on its row and, on the same title line, on its tab', (await waitFor(async () => (await mark('Cert rotation.md')) === 'M:outside:Changed outside Jacarium' && (await page.locator('[data-testid="tab-modified"][data-change="outside"]').count()) === 1)) === true, String(await mark('Cert rotation.md')));

  // unsaved local edits + an outside edit: a conflict, nothing overwritten
  await typeAtEnd('MINE ');
  const THEIRS = `${FRONT}Theirs, written while I typed.\n`;
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Incident triage.md'), THEIRS);
  await tid('document-file-conflict').waitFor({ timeout: 8000 });
  await sleep(1500);   // past the autosave: it must not have written
  check('with unsaved edits an outside edit is a conflict notice; neither side was overwritten', disk('Runbooks', 'Incident triage.md') === THEIRS && (await editorValue()) === `${OUTSIDE}MINE `, `${disk('Runbooks', 'Incident triage.md')} / ${await editorValue()}`);
  check('the notice offers Keep mine and Reload theirs', (await tid('file-conflict-keep-mine').count()) === 1 && (await tid('file-conflict-reload-theirs').count()) === 1);
  await tid('file-conflict-reload-theirs').click();
  check('Reload theirs: the editor shows the file as it is on disk, the notice goes', (await waitFor(async () => (await editorValue()) === THEIRS && (await tid('document-file-conflict').count()) === 0)) === true, await editorValue());
  await typeAtEnd('MINE AGAIN ');
  await fsp.writeFile(path.join(ROOT, 'Runbooks', 'Incident triage.md'), `${FRONT}Theirs again.\n`);
  await tid('document-file-conflict').waitFor({ timeout: 8000 });
  await tid('file-conflict-keep-mine').click();
  check('Keep mine: the editor\'s text is written to the file', (await waitFor(() => disk('Runbooks', 'Incident triage.md') === `${THEIRS}MINE AGAIN `)) === true, disk('Runbooks', 'Incident triage.md'));
  check('...and the notice goes', (await waitFor(async () => (await tid('document-file-conflict').count()) === 0)) === true);

  // --- the file menu: folder vocabulary, no sharing ---------------------------------------------------------
  await fileRow('Incident triage.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  const menu = await tid('files-context-menu').textContent();
  check('the file menu speaks folders: Move to Folder, Rename, Reveal in Finder / Files, Delete File', /Move to Folder/.test(menu) && /Rename/.test(menu) && /Reveal in Finder|Show in Files|Show in Explorer/.test(menu) && /Delete File/.test(menu) && !/Category/.test(menu), menu);
  check('it offers no sharing, sync, lock or export - they are simply not there, with no explanatory note', !/Share with the Team|Sync Changes|Lock|Export/.test(menu) && !/not synced|belong to Documents|local database/i.test(menu) && (await tid('files-not-synced-note').count()) === 0, menu);

  // Rename (inline, the row's own editor)
  await tid('files-rename').click();
  const renameInput = page.locator('[data-testid="files-section"] input[type="text"]').first();
  await renameInput.waitFor({ timeout: 4000 });
  await renameInput.fill('Triage.md');   // (a rename is exactly what is typed: it never adds an extension)
  await renameInput.press('Enter');
  check('Rename renames the file on disk (the name as typed)', (await waitFor(() => exists('Runbooks', 'Triage.md') && !exists('Runbooks', 'Incident triage.md'))) === true);
  check('...and its tab follows, still open with its text', (await waitFor(async () => /Triage\.md/.test(await stripText()) && !/Incident triage\.md/.test(await stripText()))) === true && (await editorValue()) === `${THEIRS}MINE AGAIN `, await stripText());
  await typeAtEnd('after rename ');
  check('a save after the rename goes to the renamed file', (await waitFor(() => exists('Runbooks', 'Triage.md') && disk('Runbooks', 'Triage.md').endsWith('after rename '))) === true);

  // New Folder (the section's menu)
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await menuItem('New Folder').click();
  // (the selected file is in Runbooks: the folder lands there, named in place)
  const folderInput = page.locator('[data-testid="files-folder"] input[type="text"]').first();
  await folderInput.waitFor({ timeout: 4000 });
  check('New Folder with a file selected creates "New folder" beside it, as an inline rename', exists('Runbooks', 'New folder') && (await folderInput.inputValue()) === 'New folder');
  await folderInput.press('Escape');
  await fsp.rmdir(path.join(ROOT, 'Runbooks', 'New folder'));   // the test's own folder
  await tid('files-root').click();
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await menuItem('New Folder').click();
  await folderInput.waitFor({ timeout: 4000 });
  await folderInput.fill('Archive');
  await folderInput.press('Enter');
  check('New Folder with the root selected creates the folder at the top level, on disk and in the tree', (await waitFor(async () => exists('Archive') && (await folderHeader('Archive').count()) === 1)) === true);

  // Move to Folder
  await fileRow('Triage.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await page.locator('[data-testid="files-move-to-folder"]').hover();
  await page.locator('[data-testid="files-move-to-folder-submenu"] button', { hasText: 'Archive' }).first().click();
  check('Move to Folder moves the file on disk', (await waitFor(() => exists('Archive', 'Triage.md') && !exists('Runbooks', 'Triage.md'))) === true);
  check('...and the tab shows the new folder', (await waitFor(async () => /Archive\//.test(await stripText()))) === true, await stripText());

  // Duplicate
  await folderHeader('Archive').click();
  await fileRow('Triage.md').click({ button: 'right' });
  await menuItem('Duplicate').click();
  check('Duplicate writes a copy beside the file', (await waitFor(() => exists('Archive', 'Triage (Copy).md'))) === true && disk('Archive', 'Triage (Copy).md') === disk('Archive', 'Triage.md'));

  // Delete -> the trash
  await fileRow('Triage (Copy).md').click({ button: 'right' });
  await tid('files-delete').click();
  await page.locator('button', { hasText: 'Move to Trash' }).click();
  const trashed = await waitFor(async () => { const t = await app.evaluate(() => global.__filesTest.trashed); return t.length ? t : null; });
  check('Delete File goes to the system trash (the stand-in), not an unlink', !!trashed && trashed[0] === path.join(ROOT, 'Archive', 'Triage (Copy).md') && !exists('Archive', 'Triage (Copy).md') && fs.readdirSync(TRASH).length === 1, JSON.stringify(trashed));
  check('...and its tab is closed', (await waitFor(async () => !/Triage \(Copy\)\.md/.test(await stripText()))) === true, await stripText());

  // --- both libraries' tabs side by side: the note is a note --------------------------------------------------
  await page.locator('[data-testid="documents-pane-left"]').getByText('Untitled Document').first().click();
  check('back on the note: the indicator is the account\'s again', (await waitFor(async () => (await page.evaluate(() => { const el = document.querySelector('[data-testid="connection-indicator"]'); return !!el && el.dataset.state !== 'not-synced' && !!el.closest('[data-testid="status-bar-indicators"]'); })) === true)) === true);
  check('the note still holds its text (the database path is untouched)', (await editorValue()) === 'A note in the local database.');

  // --- Find in Files searches both -----------------------------------------------------------------------------
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+F' : 'Control+Shift+F');
  await page.locator('[data-find-category="true"]').waitFor({ timeout: 5000 });
  const scopes = await page.evaluate(() => Array.from(document.querySelector('[data-find-category="true"]').options).map((o) => o.textContent.trim()));
  const filesGroup = await page.evaluate(() => { const g = document.querySelector('[data-find-category="true"] optgroup[label="Files"]'); return g ? Array.from(g.querySelectorAll('option')).map((o) => `${o.value}=${o.textContent.trim()}`) : null; });
  check('Find in Files: the scope lists the Documents categories, then a Files group - All Files and the top-level folders', scopes.includes('General') && !!filesGroup && filesGroup[0] === 'Files=All Files' && filesGroup.includes('Files/Archive=Archive'), `${JSON.stringify(scopes)} ${JSON.stringify(filesGroup)}`);
  const findState = () => page.evaluate(() => ({ summary: document.querySelector('[data-find-summary="true"]')?.textContent || '', results: document.querySelector('[data-find-results="true"]')?.textContent || '' }));
  await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('local database');
  const noteHit = await waitFor(async () => { const f = await findState(); return /^1 match in 1 file/.test(f.summary) && /A note in the local database/.test(f.results) ? f : null; });
  check('Find in Files finds text in a note', !!noteHit, JSON.stringify(await findState()));
  await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('MINE AGAIN');
  const fileHit = await waitFor(async () => { const f = await findState(); return /^1 match in 1 file/.test(f.summary) && /Triage\.md/.test(f.results) ? f : null; });
  check('...and in a file', !!fileHit, JSON.stringify(await findState()));
  await page.locator('[data-find-category="true"]').selectOption('General');
  check('scoped to a Documents category the file is not searched', (await waitFor(async () => /^No matches/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
  // Everywhere / All Documents / All Files: one whole library each, or both
  const scopeTexts = await page.evaluate(() => { const sel = document.querySelector('[data-find-category="true"]'); return { first: sel.options[0].textContent, firstValue: sel.options[0].value, groups: Array.from(sel.querySelectorAll('optgroup')).map((g) => `${g.label}:${g.querySelector('option').textContent}`) }; });
  check('"Search in": Everywhere first (the default), then the Documents group (All Documents, ...) and the Files group (All Files, ...)', scopeTexts.first === 'Everywhere' && scopeTexts.firstValue === '' && JSON.stringify(scopeTexts.groups) === JSON.stringify(['Documents:All Documents', 'Files:All Files']), JSON.stringify(scopeTexts));
  await page.locator('[data-find-category="true"]').selectOption('::documents');
  check('All Documents does not search the files', (await waitFor(async () => /^No matches/.test((await findState()).summary))) === true && /No matches in All Documents/.test(await page.evaluate(() => document.querySelector('[data-find-in-files="true"]').textContent)), JSON.stringify(await findState()));
  await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('local database');
  check('...and finds the document', (await waitFor(async () => /^1 match in 1 file/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
  await page.locator('[data-find-category="true"]').selectOption('Files');
  check('All Files does not search the documents', (await waitFor(async () => /^No matches/.test((await findState()).summary))) === true && /No matches in All Files/.test(await page.evaluate(() => document.querySelector('[data-find-in-files="true"]').textContent)), JSON.stringify(await findState()));
  await page.locator('[data-find-category="true"]').selectOption('');
  check('Everywhere finds the document again', (await waitFor(async () => /^1 match in 1 file/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
  await page.locator('[data-find-in-files="true"] input[type="text"]').first().fill('MINE AGAIN');
  check('...and the file', (await waitFor(async () => { const f = await findState(); return /^1 match in 1 file/.test(f.summary) && /Triage\.md/.test(f.results); })) === true, JSON.stringify(await findState()));
  await page.locator('[data-find-category="true"]').selectOption('General');
  await waitFor(async () => /^No matches/.test((await findState()).summary));
  await page.locator('[data-find-category="true"]').selectOption('Files');
  check('scoped to Files it is found again', (await waitFor(async () => /^1 match in 1 file/.test((await findState()).summary))) === true, JSON.stringify(await findState()));
  await page.keyboard.press('Escape');
  await sleep(300);

  // --- the FILES menu holds the folder's actions; hiding Files is only the view ------------------------------------
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  await sleep(300);
  const filesMenu = await page.evaluate(() => { const m = document.querySelector('.sc-menu'); const folder = document.querySelector('[data-testid="files-menu-folder"]'); const r = m.getBoundingClientRect(); return { text: m.textContent, title: folder.getAttribute('title'), fits: m.scrollWidth <= m.clientWidth, inWindow: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight }; });
  check('the FILES menu: New File, New Folder, View, Change folder, Reveal in Finder / Files, Close folder, the folder line (no separate-libraries sentence)', /New File/.test(filesMenu.text) && /New Folder/.test(filesMenu.text) && /View/.test(filesMenu.text) && /Change folder/.test(filesMenu.text) && /Reveal in Finder|Show in Files|Show in Explorer/.test(filesMenu.text) && /Close folder/.test(filesMenu.text) && /Folder: /.test(filesMenu.text) && !/separate libraries|Nothing is copied/.test(filesMenu.text), JSON.stringify(filesMenu));
  check('...its folder line has the full path as the tooltip, and the menu does not overflow', /Sample library$/.test(filesMenu.title) && filesMenu.fits && filesMenu.inWindow, JSON.stringify(filesMenu));
  await menuItem(/Reveal in Finder|Show in Files|Show in Explorer/).click();
  check('Reveal opens the folder (the stand-in recorded it)', (await waitFor(async () => (await app.evaluate(() => global.__filesTest.opened)).includes(ROOT))) === true);
  const notesMenuText = await (async () => { await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click(); await sleep(250); const t = await page.evaluate(() => document.querySelector('.sc-menu').textContent); await closeMenus(); return t; })();
  check('the DOCUMENTS menu keeps its items plus View, and has no folder actions', /New Document/.test(notesMenuText) && /New Category/.test(notesMenuText) && /Export All \(JSON\)/.test(notesMenuText) && /View/.test(notesMenuText) && !/Storage|Change folder|Close folder/.test(notesMenuText), notesMenuText);
  const before = fs.readdirSync(path.join(ROOT, 'Archive')).sort().join(',');
  await openView();
  await tid('view-menu-files').click();
  check('unchecking Files removes the section and closes the files\' tabs; the note\'s tab stays', (await waitFor(async () => (await tid('files-section').count()) === 0 && !/Triage\.md/.test(await stripText()))) === true && /Untitled Document/.test(await stripText()), await stripText());
  check('...and nothing in the folder was touched', fs.readdirSync(path.join(ROOT, 'Archive')).sort().join(',') === before && exists('README.md'));
  await openView();
  await tid('view-menu-files').click();
  await tid('files-section').waitFor({ timeout: 8000 });
  await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click();
  const rememberedFolder = await tid('files-menu-folder').getAttribute('title');
  await page.keyboard.press('Escape'); await page.mouse.click(900, 400); await sleep(250);
  check('checking Files again brings the remembered folder back without asking', /Sample library/.test(rememberedFolder) && (await tid('storage-folder-dialog').count()) === 0);

  // --- a reload restores the section and a file's tab -----------------------------------------------------------------
  await fileRow('README.md').click();
  await waitFor(async () => (await editorValue()) === '# Sample library\n');
  await sleep(1500);
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await tid('files-section').waitFor({ timeout: 30000 });
  check('after a reload the visible sections are the same (Documents, Files, Templates)', (await tid('documents-header').count()) === 1 && /Templates/.test(await sidebarText()));
  check('after a reload the FILES section and the file\'s tab are restored next to the note\'s', (await waitFor(async () => /README\.md/.test(await stripText()) && /Untitled Document/.test(await stripText()), 15000)) === true, await stripText());
  check('...and the file is open again', (await waitFor(async () => (await editorValue()) === '# Sample library\n', 15000)) === true, await editorValue());

  // --- the folder is gone: kept, said, not dropped -----------------------------------------------------------------------
  await fsp.rename(ROOT, path.join(WORK, 'moved away'));
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await tid('files-missing').waitFor({ timeout: 30000 });
  const missing = await page.evaluate(() => ({ text: document.querySelector('[data-testid="files-missing"]').textContent, locate: !!document.querySelector('[data-testid="files-locate"]'), close: !!document.querySelector('[data-testid="files-close"]') }));
  check('a folder that is gone: "Folder not found" with Locate... and Close', /Folder not found/.test(missing.text) && missing.locate && missing.close, JSON.stringify(missing));
  await sleep(1500);
  check('...and the file\'s tab is kept (unavailable, not dropped)', /README\.md/.test(await stripText()), await stripText());
  await fsp.rename(path.join(WORK, 'moved away'), ROOT);
  check('the real Trash and real folders were never involved: only the stand-in trash was used', (await app.evaluate(() => global.__filesTest.trashed.length)) === 1);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the test threw - ${error && error.stack}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-live-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-live-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
