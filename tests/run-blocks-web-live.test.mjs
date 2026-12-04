#!/usr/bin/env node
/**
 * Code blocks cannot be run in a BROWSER or on the phone: the app there has no desktop bridge, so there is no
 * Run button and no way to a run (Chromium against the Vite dev server, no backend; a desktop-width window and
 * a phone-sized one):
 *
 *   - a document with ```bash and ```python blocks shows no Run button in the editor, in the preview, or in
 *     the side preview's place;
 *   - the editor's menu has no "Run code block"; the shortcut does nothing; no question is ever asked;
 *   - the page has no `run` bridge at all, and the feature's own check says "not available".
 *
 * Synthetic documents only. Port RUN_BLOCKS_WEB_TEST_PORT (5484).
 * Run: node tests/run-blocks-web-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';
import { seed, sleep } from './helpers/tab-side-preview-scenario.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.RUN_BLOCKS_WEB_TEST_PORT || 5484);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (RUN_BLOCKS_WEB_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
// (the dev server is this test's own child: stopped through its handle below, and with this process however it ends)
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

const F = '```';
const DOCS = [{ key: 'runbook', title: 'Runbook', content: `# Runbook\n\n${F}bash\necho "one"\n${F}\n\nText.\n\n${F}python\nprint(1)\n${F}\n` }];

async function scenario(tag, contextOptions) {
  const context = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'light', ...contextOptions });
  await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); } catch { /* storage */ } });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(URL_, { waitUntil: 'load' });
    await seed(page, { docs: DOCS });
    await page.waitForFunction(() => { const cm = document.querySelector('.sc-editor-cm'); return !!cm && !!cm.editorSurface && cm.editorSurface.value.includes('echo "one"'); }, null, { timeout: 20000 });
    await sleep(800);
    const facts = await page.evaluate(async () => {
      const { codeBlocksAvailable, runPanelAvailable } = await import('/src/utils/runPanel.js');
      return { bridge: !!(window.electronAPI && window.electronAPI.run), available: codeBlocksAvailable(), panel: runPanelAvailable(), mobile: document.documentElement.getAttribute('data-mobile') === 'true', blocks: document.querySelectorAll('.sc-editor-cm .cm-code-block-first').length, buttons: document.querySelectorAll('.sc-run-block-btn').length };
    });
    check(`${tag}: there is no desktop bridge, and the feature says so`, facts.bridge === false && facts.available === false && facts.panel === false, JSON.stringify(facts));
    check(`${tag}: the editor shows the code blocks and no Run button`, facts.blocks === 2 && facts.buttons === 0, JSON.stringify(facts));
    // the caret in the bash block, then the shortcut: nothing happens
    await page.evaluate(() => { const s = document.querySelector('.sc-editor-cm').editorSurface; const at = s.value.indexOf('echo "one"') + 2; s.focus(); s.setSelectionRange(at, at); });
    await sleep(300);
    for (const chord of ['Control+Alt+Enter', 'Meta+Alt+Enter']) await page.keyboard.press(chord);
    await sleep(500);
    const after = await page.evaluate(() => ({ buttons: document.querySelectorAll('.sc-run-block-btn').length, dialog: !!document.querySelector('[data-testid="run-block-confirm"]'), panel: !!document.querySelector('[data-testid="run-panel"]'), text: document.querySelector('.sc-editor-cm').editorSurface.value }));
    check(`${tag}: the caret in a block shows no button; the shortcut asks nothing, opens nothing and changes nothing`, after.buttons === 0 && !after.dialog && !after.panel && after.text === DOCS[0].content, JSON.stringify(after));
    if (!facts.mobile) {
      await page.locator('.sc-editor-cm .cm-line', { hasText: 'echo "one"' }).first().click({ button: 'right' });
      await page.locator('[data-testid="editor-context-menu"]').waitFor({ timeout: 5000 });
      check(`${tag}: the editor's menu has no "Run code block"`, (await page.locator('[data-testid="menu-run-block"]').count()) === 0 && !/Run code block/.test(await page.locator('[data-testid="editor-context-menu"]').innerText()));
      await page.keyboard.press('Escape');
    }
    // the preview
    const toggle = page.locator('[data-testid="editor-mode-toggle"]').first();
    if (await toggle.count()) {
      await toggle.click();
      await page.waitForFunction(() => document.querySelectorAll('.markdown-preview pre').length >= 2, null, { timeout: 15000 });
      await sleep(500);
      const pv = await page.evaluate(() => ({ pres: document.querySelectorAll('.markdown-preview pre').length, buttons: document.querySelectorAll('.markdown-preview .sc-run-block-btn, .markdown-preview pre button').length }));
      check(`${tag}: the preview shows the blocks and no Run button`, pv.pres === 2 && pv.buttons === 0, JSON.stringify(pv));
    } else check(`${tag}: the preview could be opened`, false, 'no Preview button');
    check(`${tag}: no page error`, errors.length === 0, errors.join(' || '));
  } catch (e) {
    check(`${tag}: the run completed`, false, e && e.stack ? e.stack.split('\n').slice(0, 5).join(' ') : String(e));
  } finally {
    await context.close();
  }
}

try {
  await scenario('web', { viewport: { width: 1400, height: 900 } });
  await scenario('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
