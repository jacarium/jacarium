#!/usr/bin/env node
/**
 * An update from another device for the document that is open: the editor takes it, unless something was typed
 * there and is not saved yet.
 *
 * The cloud sync stores an incoming document and then tells the Documents page which documents changed (the
 * "cloudDocumentsReceived" event with per-document results; src/components/DocumentsPage.jsx,
 * handleCloudDocumentsReceived). The page updates just those documents - the open editors included:
 *
 *   1. an open, active editor with nothing unsaved shows the update (text and title), in the left pane and in
 *      the right pane;
 *   2. an editor with text typed and not saved yet keeps it - also when the update arrives inside the
 *      autosave's second, which is when the page's handler used to compare the text it had when the document
 *      was opened (not what was typed since) and replaced the typing with the incoming copy - and the autosave
 *      then saves the typed text;
 *   3. after that save the editor is clean again and takes the next update.
 *
 * The update is what the cloud sync does on arrival: the stored document is written, then the event is sent.
 * Chromium AND WebKit (Playwright against the Vite dev server, no backend), both panes.
 *
 * Port CLOUD_UPDATE_TEST_PORT (5399); CLOUD_UPDATE_ENGINES picks the engines. Synthetic documents only.
 * Run: node tests/cloud-update-open-editor-live.test.mjs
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
const PORT = Number(process.env.CLOUD_UPDATE_TEST_PORT || 5399);
const ENGINES = (process.env.CLOUD_UPDATE_ENGINES || 'chromium,webkit').split(',').map((s) => s.trim()).filter(Boolean);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 1000) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (CLOUD_UPDATE_TEST_PORT)`); process.exit(0); }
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
];
const stored = (page, id) => page.evaluate(async (docId) => { const { db } = await import('/src/db/database.js'); const d = await db.documents.get(docId); return d ? { title: d.title, content: d.content } : null; }, id);
const editorText = async (page, pane) => { const s = await state(page); return s[pane] ? s[pane].editorText : null; };
const focusEnd = (page, pane) => page.evaluate((name) => { const s = document.querySelector(`[data-testid="documents-pane-${name}"] .sc-editor-cm`).editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end); }, pane);
// what the cloud sync does when a document arrives: the stored copy is written, then the page is told which one
const remoteUpdate = (page, id, change) => page.evaluate(async ([docId, fields]) => {
  const { db } = await import('/src/db/database.js');
  await db.documents.update(docId, { ...fields, updatedAt: Date.now() });
  window.dispatchEvent(new CustomEvent('cloudDocumentsReceived', { detail: { total: 1, processed: 1, errors: 0, results: [{ action: 'updated', documentId: docId, title: fields.title }] } }));
}, [id, change]);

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
  await openTabMenu(page, 'left', String(ids.charlie));
  await page.locator('.fixed button', { hasText: /^Open in Right Side$/ }).first().click();
  await sleep(900);
  const s = await state(page);
  check(`${engine}: two panes: Alpha in the left editor, Charlie in the right editor`, !!s.left && !!s.right && /Alpha heading/.test(s.left.editorText || '') && /Charlie heading/.test(s.right.editorText || ''), JSON.stringify({ left: s.left && s.left.documentTabs, right: s.right && s.right.documentTabs }));

  for (const [pane, key, name] of [['left', 'alpha', 'Alpha'], ['right', 'charlie', 'Charlie']]) {
    const tag = `${engine}, ${pane} pane`;
    const id = ids[key];

    // ---- 1. nothing unsaved: the open editor takes the update
    const first = `# ${name} heading\n\n${name} paragraph, as another device wrote it.\n`;
    await remoteUpdate(page, id, { title: `${name} notes`, content: first });
    await sleep(700);
    let text = await editorText(page, pane);
    check(`${tag}: an open editor with nothing unsaved shows an update from another device`, text === first, JSON.stringify(text));

    // ---- 2. typed and not saved yet: the typing stays, and is saved
    const sentinel = `${name} typed and not saved yet.`;
    await focusEnd(page, pane);
    await page.keyboard.insertText(`\n${sentinel}`);
    const typedAt = Date.now();
    const incoming = `# ${name} heading\n\n${name} paragraph, a second remote version.\n`;
    await remoteUpdate(page, id, { title: `${name} notes`, content: incoming });
    const sentMs = Date.now() - typedAt;
    check(`${tag}: the next update arrives inside the autosave's window (${sentMs} ms after the typing)`, sentMs < 800, String(sentMs));
    await sleep(500);
    text = await editorText(page, pane);
    check(`${tag}: text typed and not saved yet stays in the editor when an update for its document arrives`, !!text && text.includes(sentinel), JSON.stringify(text));
    await sleep(2400);                                 // past the autosave
    text = await editorText(page, pane);
    const saved = await stored(page, id);
    check(`${tag}: ... it is still there afterwards, and the autosave saved it`, !!text && text.includes(sentinel) && !!saved && saved.content.includes(sentinel), JSON.stringify({ editor: text, stored: saved && saved.content }));

    // ---- 3. saved: the editor is clean again and takes the next update
    const third = `# ${name} heading\n\n${name} paragraph, a third remote version.\n`;
    await remoteUpdate(page, id, { title: `${name} notes updated`, content: third });
    await sleep(700);
    text = await editorText(page, pane);
    const after = await state(page);
    check(`${tag}: once that is saved, the editor takes the next update - its text and its tab's title`, text === third && after[pane].documentTabs.includes(`${name} notes updated`), JSON.stringify({ text, tabs: after[pane].documentTabs }));
  }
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
