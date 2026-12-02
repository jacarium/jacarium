#!/usr/bin/env node
/**
 * A refresh of the documents list never replaces what is being typed.
 *
 * The Documents page re-reads its list on a rename, a lock, a delete, a
 * sync, an import, a tab opened from another device. The effect that
 * reconciles the open tabs with the list (src/components/DocumentsPage.jsx,
 * "Restore open tabs and current document") also re-read the RIGHT pane's
 * document from the stored copy on every such refresh - so text typed there
 * inside the autosave's second (or while a save was in flight) was replaced
 * by the stored copy and lost, in the editor and for good.
 *
 * Chromium AND WebKit (Playwright against the Vite dev server, no backend),
 * for the right pane and for the left pane:
 *
 *   1. type in the pane's editor and, before the autosave has written it
 *      (the stored copy is read to prove that), rename ANOTHER document in
 *      the sidebar: the typed text is still in the editor, the rename shows
 *      in the sidebar and on the tab, and the autosave then saves the text;
 *   2. the same with a delete of another open document: its tab closes, the
 *      typed text stays and is saved;
 *   3. what must keep working: a pane with nothing unsaved takes a newer
 *      stored copy on a refresh, and an app reload restores both panes from
 *      storage (the right pane from the stored document, not from its
 *      remembered state).
 *
 * Port PANE_REFRESH_TEST_PORT (5366); PANE_REFRESH_ENGINES picks the engines.
 * Synthetic documents only.
 * Run: node tests/pane-refresh-keeps-typing-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { openTabMenu, seed, sleep, state } from './helpers/tab-side-preview-scenario.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.PANE_REFRESH_TEST_PORT || 5366);
const ENGINES = (process.env.PANE_REFRESH_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1000) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (PANE_REFRESH_TEST_PORT)`); process.exit(0); }
const browsers = {};
for (const engine of ENGINES) {
  try { browsers[engine] = await pw[engine].launch(); } catch (e) { console.log(`SKIP (${engine}): it could not start (${String(e.message).split('\n')[0]})`); }
}
if (!Object.keys(browsers).length) { console.log('SKIP: no browser engine could start'); process.exit(0); }
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { for (const b of Object.values(browsers)) { try { await b.close(); } catch { /* gone */ } } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const DOCS = [
  { key: 'alpha', title: 'Alpha notes', content: '# Alpha heading\n\nAlpha paragraph.\n' },
  { key: 'bravo', title: 'Bravo notes', content: '# Bravo heading\n\nBravo paragraph.\n' },
  { key: 'charlie', title: 'Charlie notes', content: '# Charlie heading\n\nCharlie paragraph.\n' },
  { key: 'delta', title: 'Delta notes', content: '# Delta heading\n\nDelta paragraph.\n' },
  { key: 'echo', title: 'Echo notes', content: '# Echo heading\n\nEcho paragraph.\n' },
];
const stored = (page, id) => page.evaluate(async (docId) => { const { db } = await import('/src/db/database.js'); const d = await db.documents.get(docId); return d ? { title: d.title, content: d.content } : null; }, id);
const editorText = async (page, pane) => { const s = await state(page); return s[pane] ? s[pane].editorText : null; };
const focusEnd = (page, pane) => page.evaluate((name) => { const s = document.querySelector(`[data-testid="documents-pane-${name}"] .sc-editor-cm`).editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); }, pane);
// the sidebar row of a document: its inline rename opened (double-click), or its context menu
const openRename = (page, title) => page.evaluate(async (t) => {
  const row = Array.from(document.querySelectorAll('.sc-row')).find((r) => r.textContent.includes(t));
  if (!row) return false;
  const label = Array.from(row.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent.trim() === t);
  (label || row).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
  for (let i = 0; i < 40; i++) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}, title);
const SELECT_ALL = process.platform === 'darwin' ? 'Meta+a' : 'Control+a';

/**
 * Type `sentinel` at the end of `pane`'s editor (document `id`) and, inside the autosave's window, do `act`
 * (a refresh of the documents list). The text must survive in the editor and then be saved.
 */
async function typedTextSurvives(tag, page, pane, id, sentinel, prepare, act, what) {
  await prepare();                                   // the slow part first (a rename field opened, a menu found)
  await focusEnd(page, pane);
  await page.keyboard.insertText(`\n\n${sentinel}`);
  const typedAt = Date.now();
  await act();
  const actedMs = Date.now() - typedAt;
  const before = await stored(page, id);             // read right after: the autosave has not run yet
  const readMs = Date.now() - typedAt;
  const inWindow = !!before && !before.content.includes(sentinel);
  check(`${tag}: ${what} happened inside the autosave's window (${actedMs} ms after the typing; the stored copy read at ${readMs} ms has no typed text yet)`, inWindow, JSON.stringify({ actedMs, readMs, storedTail: before && before.content.slice(-40) }));
  await sleep(450);                                  // the list refresh and the re-read it caused have landed
  const soon = await editorText(page, pane);
  check(`${tag}: the typed text is still in the editor after ${what}`, !!soon && soon.includes(sentinel), JSON.stringify((soon || '').slice(-60)));
  await sleep(2200);                                 // past the autosave
  const later = await editorText(page, pane);
  const after = await stored(page, id);
  check(`${tag}: ... it stays there, and the autosave then saves it`, !!later && later.includes(sentinel) && !!after && after.content.includes(sentinel), JSON.stringify({ editor: (later || '').slice(-60), stored: after && after.content.slice(-60) }));
}

async function run(engine, browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); });
  await page.goto(URL_, { waitUntil: 'load' });
  await sleep(1500);
  const ids = await seed(page, { docs: DOCS });
  // Charlie to the right pane: Alpha (in front), Bravo, Delta, Echo stay in the left pane
  await openTabMenu(page, 'left', String(ids.charlie));
  await page.locator('.fixed button', { hasText: /^Open in Right Side$/ }).first().click();
  await sleep(900);
  let s = await state(page);
  check(`${engine}: two panes: Alpha in the left editor, Charlie in the right editor`, !!s.left && !!s.right && /Alpha heading/.test(s.left.editorText || '') && /Charlie heading/.test(s.right.editorText || ''), JSON.stringify({ left: s.left && s.left.documentTabs, right: s.right && s.right.documentTabs }));

  // ---- 1. a rename of another document inside the autosave's window: the right pane, then the left pane
  for (const [pane, key, sentinel, target, renamed] of [['right', 'charlie', 'Right typed sentinel one.', 'Bravo notes', 'Bravo renamed'], ['left', 'alpha', 'Left typed sentinel two.', 'Delta notes', 'Delta renamed']]) {
    const tag = `${engine}, ${pane} pane, rename`;
    await typedTextSurvives(tag, page, pane, ids[key], sentinel,
      async () => {},
      async () => {
        // as a user would, only faster: straight from the editor to the sidebar's inline rename
        const opened = await openRename(page, target);
        await page.keyboard.press(SELECT_ALL);
        await page.keyboard.insertText(renamed);
        await page.keyboard.press('Enter');
        if (!opened) check(`${tag}: the sidebar's inline rename of "${target}" opened`, false);
      },
      'the rename');
    s = await state(page);
    const sidebar = await page.evaluate((t) => Array.from(document.querySelectorAll('.sc-row')).some((r) => r.textContent.includes(t)), renamed);
    const record = await stored(page, ids[target.startsWith('Bravo') ? 'bravo' : 'delta']);
    check(`${tag}: the rename itself worked: the sidebar, the tab and the stored document carry the new name`, sidebar && s.left.documentTabs.includes(renamed) && !!record && record.title === renamed, JSON.stringify({ sidebar, tabs: s.left.documentTabs, record: record && record.title }));
  }

  // ---- 2. a delete of another open document inside the window: its tab closes, the typed text stays
  for (const [pane, key, sentinel, target] of [['right', 'charlie', 'Right typed sentinel three.', 'Bravo renamed'], ['left', 'alpha', 'Left typed sentinel four.', 'Delta renamed']]) {
    const tag = `${engine}, ${pane} pane, delete`;
    await typedTextSurvives(tag, page, pane, ids[key], sentinel,
      async () => {
        // the delete up to its confirmation dialog: only the Delete button is left to press
        const opened = await page.evaluate(async (t) => {
          const row = Array.from(document.querySelectorAll('.sc-row')).find((r) => r.textContent.includes(t));
          if (!row) return 'no row';
          const r = row.getBoundingClientRect();
          row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 20, clientY: r.top + 6, view: window }));
          await new Promise((res) => setTimeout(res, 300));
          const item = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Delete Document');
          if (!item) return 'no Delete Document item';
          item.click();
          await new Promise((res) => setTimeout(res, 400));
          const confirm = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent.trim() === 'Delete');
          if (!confirm) return 'no confirm button';
          window.__confirmDelete = confirm;
          return 'ready';
        }, target);
        check(`${tag}: the delete of "${target}" is at its confirmation`, opened === 'ready', opened);
      },
      async () => { await page.evaluate(() => window.__confirmDelete.click()); },
      'the delete');
    s = await state(page);
    check(`${tag}: the deleted document's tab is closed, the other tabs stay`, !s.left.documentTabs.includes(target) && s.left.documentTabs.includes('Alpha notes') && s.right.documentTabs.includes('Charlie notes'), JSON.stringify({ left: s.left.documentTabs, right: s.right.documentTabs }));
  }

  // ---- 3a. a pane with nothing unsaved still takes a newer stored copy when the list is refreshed
  await page.evaluate(async (id) => { const { db } = await import('/src/db/database.js'); const d = await db.documents.get(id); await db.documents.update(id, { content: `${d.content}\n\nStored elsewhere five.` }); }, ids.charlie);
  check(`${engine}: (a rename to refresh the list) the inline rename of "Echo notes" opened`, await openRename(page, 'Echo notes'));
  await page.keyboard.press(SELECT_ALL); await page.keyboard.insertText('Echo renamed'); await page.keyboard.press('Enter');
  await sleep(1200);
  let right = await editorText(page, 'right');
  check(`${engine}: a right pane with nothing unsaved takes the newer stored copy on a refresh (the re-read is still there), keeping what was saved before`, !!right && right.includes('Stored elsewhere five.') && right.includes('Right typed sentinel three.'), JSON.stringify((right || '').slice(-90)));
  await sleep(1500);
  const kept = await stored(page, ids.charlie);
  check(`${engine}: ... and nothing is written back over it`, !!kept && kept.content.includes('Stored elsewhere five.') && kept.content.includes('Right typed sentinel three.'), JSON.stringify(kept && kept.content.slice(-90)));

  // ---- 3b. an app reload restores both panes from storage
  await page.evaluate(async ([a, c]) => { const { db } = await import('/src/db/database.js'); for (const [id, text] of [[a, 'Alpha stored six.'], [c, 'Charlie stored seven.']]) { const d = await db.documents.get(id); await db.documents.update(id, { content: `${d.content}\n\n${text}` }); } }, [ids.alpha, ids.charlie]);
  await page.reload({ waitUntil: 'load' });
  await sleep(2500);
  s = await state(page);
  check(`${engine}: after a reload both panes are back with their tabs`, !!s.left && !!s.right && s.left.documentTabs.join(',') === 'Alpha notes,Echo renamed' && s.right.documentTabs.join(',') === 'Charlie notes', JSON.stringify({ left: s.left && s.left.documentTabs, right: s.right && s.right.documentTabs }));
  check(`${engine}: ... each editor showing the stored document (the right pane's remembered text does not win over storage)`, !!s.left && !!s.right && (s.left.editorText || '').includes('Alpha stored six.') && (s.left.editorText || '').includes('Left typed sentinel four.') && (s.right.editorText || '').includes('Charlie stored seven.') && (s.right.editorText || '').includes('Right typed sentinel three.'), JSON.stringify({ left: (s.left && s.left.editorText || '').slice(-70), right: (s.right && s.right.editorText || '').slice(-70) }));
  // typing after the reload is protected like before it
  await typedTextSurvives(`${engine}, right pane, rename after a reload`, page, 'right', ids.charlie, 'Right typed sentinel eight.',
    async () => {},
    async () => { const opened = await openRename(page, 'Echo renamed'); await page.keyboard.press(SELECT_ALL); await page.keyboard.insertText('Echo again'); await page.keyboard.press('Enter'); if (!opened) check(`${engine}: the inline rename of "Echo renamed" opened`, false); },
    'the rename');
  check(`${engine}: no page error`, errors.length === 0, errors.join(' || '));
  await context.close();
}

try {
  for (const [engine, browser] of Object.entries(browsers)) await run(engine, browser);
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 6).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
