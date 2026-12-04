#!/usr/bin/env node
/**
 * Typing latency with the code blocks' Run buttons, in the REAL Electron app: a 20,000-line Markdown document
 * with 500 fenced ```bash blocks (one every 40 lines), a fake "bash" on a temp PATH so that every one of those
 * blocks is runnable and gets its button (the interpreter scan is ON, over the temp PATH and HOME only).
 *
 * The buttons are CodeMirror decorations built from the Markdown tree for the VISIBLE ranges only
 * (src/components/features/documents/codemirror/runBlocks.js), so a keystroke must cost what it cost before:
 *
 *   - typing at the END of the document (every block off screen);
 *   - typing INSIDE a block in the middle of the document (its button on screen, the caret in the block);
 *   - keystroke -> the next animation frame after the input event (median and p95 over ~160 keystrokes), long
 *     tasks while typing, how many lines and how many buttons are in the DOM (only the screen's).
 *
 * The same file runs on a checkout WITHOUT the feature (main): it then reports the same numbers with no
 * buttons - that is the baseline this branch is compared with (RUN_BLOCKS_PERF_JSON=<file> writes the numbers;
 * RUN_BLOCKS_PERF_BASELINE=<file> compares with a baseline written that way: the median may not be more than
 * 30 % + 3 ms slower, which is above the noise of two runs of the same build). Without a baseline the absolute
 * limits of tests/editor-codemirror-performance.test.mjs apply (development build: median under 60 ms, p95
 * under 150 ms, at most 20 long tasks).
 *
 * SAFETY: a throwaway profile with the mock keychain, a temp HOME and PATH, JACARIUM_LOGIN_ENV=off; nothing
 * is run (no button is pressed). SKIPs (exit 0) when the app cannot be launched.
 * Run: node tests/run-blocks-performance.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, createNewDocument, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
if (process.platform === 'win32') { console.log('SKIP: the fake interpreter is a POSIX shell script'); process.exit(0); }
const LINES = Number(process.env.RUN_BLOCKS_PERF_LINES || 20000);
const LIMITS = { medianMs: 60, p95Ms: 150, longTasks: 20, domLines: 500 };
const BASELINE = process.env.RUN_BLOCKS_PERF_BASELINE || '';
const OUT = process.env.RUN_BLOCKS_PERF_JSON || '';

const WORDS = 'the quick brown fox jumps over the lazy dog while the operator checks the cluster node status and restarts the failed pod before the deadline'.split(' ');
function makeDoc(lines) {
  const out = ['# Title', '', 'synthetic prose', ''];
  let w = 0;
  for (let i = out.length; i < lines; i++) {
    if (i % 40 === 0) out.push(`## Section ${i / 40}`);
    else if (i % 40 === 1) out.push('');
    else if (i % 40 >= 30 && i % 40 < 36) out.push(i % 40 === 30 ? '```bash' : i % 40 === 35 ? '```' : `echo "synthetic command ${i}" | /usr/bin/tr a-z A-Z # ${i}`);
    else { const parts = []; for (let k = 0; k < 14; k++) parts.push(WORDS[(w++) % WORDS.length]); out.push((i % 7 === 0 ? '- ' : '') + parts.join(' ') + '.'); }
  }
  return out.join('\n');
}
const TYPED = 'echo a smple sentence with a few words to typ in the document now. ';
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const fmt = (n) => Math.round(n * 10) / 10;

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-run-blocks-perf-')));
const HOME = path.join(WORK, 'home');
const BIN = path.join(WORK, 'bin');
await fsp.mkdir(HOME, { recursive: true });
await fsp.mkdir(BIN, { recursive: true });
await fsp.writeFile(path.join(BIN, 'bash'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "GNU bash, version 5.2.0(1)-release"; exit 0; fi\nexit 0\n', { mode: 0o755 });
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });

const launched = await launchElectronApp({
  profilePrefix: 'electron-run-blocks-perf-',
  ownPort: Number(process.env.RUN_BLOCKS_PERF_PORT || 5490),
  env: { HOME, PATH: BIN, SHELL: '/bin/sh', NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1', JACARIUM_RUN_TEMP_DIR: WORK },
});
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { page, close } = launched;
const SURFACE_EXPR = "((document.querySelector('.sc-editor-cm') && document.querySelector('.sc-editor-cm').editorSurface) || null)";

/** Type TYPED twice at `where` ('end' | 'block': inside the block nearest the middle); the latencies. */
async function typeAt(where, doc) {
  await page.evaluate(([expr, text]) => { const s = eval(expr); s.focus(); s.value = text; }, [SURFACE_EXPR, doc]);
  await sleep(2500);
  const at = await page.evaluate(([expr, place]) => {
    const s = eval(expr);
    const text = s.value;
    let pos = text.length;
    if (place === 'block') { const fence = text.indexOf('```bash', Math.floor(text.length / 2)); pos = text.indexOf('\n', text.indexOf('\n', fence) + 1); }
    s.focus();
    s.setSelectionRange(pos, pos);
    s.scrollToPos(pos, { center: true });
    return pos;
  }, [SURFACE_EXPR, where]);
  await sleep(1200);   // (the parse reaches the place, the buttons are drawn)
  await page.evaluate((expr) => {
    const s = eval(expr);
    const el = s.contentDOM;
    if (window.__probe) window.__probe.abort();
    window.__probe = new AbortController();
    window.__lat = []; window.__long = []; let t = 0;
    el.addEventListener('keydown', () => { t = performance.now(); }, { capture: true, signal: window.__probe.signal });
    el.addEventListener('input', () => { requestAnimationFrame(() => { window.__lat.push(performance.now() - t); }); }, { capture: true, signal: window.__probe.signal });
    try { if (window.__obs) window.__obs.disconnect(); window.__obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }); window.__obs.observe({ entryTypes: ['longtask'] }); } catch { /* n/a */ }
  }, SURFACE_EXPR);
  await sleep(300);
  await page.keyboard.type(TYPED + TYPED, { delay: 30 });
  await sleep(1000);
  const probe = await page.evaluate((expr) => {
    const s = eval(expr);
    try { window.__obs && window.__obs.disconnect(); } catch { /* n/a */ }
    const buttons = Array.from(document.querySelectorAll('.sc-editor-cm .cm-run-block-btn'));
    return { lat: window.__lat, long: window.__long, dom: document.querySelectorAll('.sc-editor-cm .cm-line').length, buttons: buttons.length, shown: buttons.filter((b) => getComputedStyle(b).opacity === '1').length, length: s.value.length };
  }, SURFACE_EXPR);
  return { where, at, keys: probe.lat.length, medianMs: fmt(pct(probe.lat, 0.5)), p95Ms: fmt(pct(probe.lat, 0.95)), maxMs: fmt(Math.max(0, ...probe.lat)), longTasks: probe.long.length, longTotalMs: probe.long.reduce((a, b) => a + b, 0), domLines: probe.dom, buttons: probe.buttons, shownButtons: probe.shown, typedOk: probe.length === doc.length + (TYPED + TYPED).length };
}

try {
  check('a document was created', await createNewDocument(page));
  await page.waitForFunction((expr) => !!eval(expr), SURFACE_EXPR, { timeout: 20000 });
  const feature = await page.evaluate(() => !!(window.electronAPI && window.electronAPI.run && typeof window.electronAPI.run.startBlock === 'function'));
  // (the scan found the fake bash: the blocks are runnable)
  if (feature) await page.waitForFunction(async () => { const a = await window.electronAPI.run.status(); return !!(a && a.ok && a.state.blockLanguages && a.state.blockLanguages.includes('bash')); }, null, { timeout: 20000, polling: 300 });
  const doc = makeDoc(LINES);
  const blocks = (doc.match(/^```bash$/gm) || []).length;
  console.log(`INFO: ${LINES} lines, ${Math.round(doc.length / 1024)} KB, ${blocks} bash blocks; the Run buttons are ${feature ? 'ON (this build has them)' : 'not in this build (a baseline run)'}`);
  const rows = {};
  // (two rounds, the better one kept: a first round pays for the grammar's and the app's warm-up)
  for (const where of ['end', 'block']) {
    const first = await typeAt(where, doc);
    const second = await typeAt(where, doc);
    rows[where] = second.medianMs <= first.medianMs ? second : first;
    console.log(`INFO: ${JSON.stringify(rows[where])}`);
  }
  for (const where of ['end', 'block']) {
    const row = rows[where];
    const label = where === 'end' ? 'typing at the end (every block off screen)' : 'typing inside a block in the middle';
    check(`${label}: every keystroke landed`, row.typedOk && row.keys >= TYPED.length * 2 * 0.9, JSON.stringify(row));
    check(`${label}: keystroke-to-frame median under ${LIMITS.medianMs} ms, p95 under ${LIMITS.p95Ms} ms`, row.medianMs < LIMITS.medianMs && row.p95Ms < LIMITS.p95Ms, `median ${row.medianMs} ms, p95 ${row.p95Ms} ms, max ${row.maxMs} ms`);
    check(`${label}: at most ${LIMITS.longTasks} long tasks`, row.longTasks <= LIMITS.longTasks, `${row.longTasks} long task(s), ${row.longTotalMs} ms`);
    check(`${label}: only the screen's lines are in the DOM (under ${LIMITS.domLines})`, row.domLines < LIMITS.domLines, `${row.domLines} DOM lines`);
  }
  if (feature) {
    check(`the buttons are drawn for the blocks on screen only: a handful of the ${blocks}`, rows.block.buttons >= 1 && rows.block.buttons <= 12 && rows.end.buttons <= 12, `${rows.end.buttons} at the end, ${rows.block.buttons} in the middle`);
    check('the button of the block the caret is in shows', rows.block.shownButtons === 1, String(rows.block.shownButtons));
  }
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ feature, lines: LINES, blocks, rows }, null, 2));
  if (BASELINE && fs.existsSync(BASELINE)) {
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
    for (const where of ['end', 'block']) {
      const now = rows[where]; const was = base.rows[where];
      console.log(`INFO: ${where}: median ${was.medianMs} -> ${now.medianMs} ms, p95 ${was.p95Ms} -> ${now.p95Ms} ms, long tasks ${was.longTasks} -> ${now.longTasks} (baseline without the buttons -> this build)`);
      check(`against the baseline (${where}): the median keystroke is not slower than the baseline's by more than 30 % + 3 ms`, now.medianMs <= was.medianMs * 1.3 + 3, `${was.medianMs} ms -> ${now.medianMs} ms`);
    }
  }
} catch (error) {
  check('the test ran to the end', false, error?.stack || String(error));
} finally {
  await close();
  await cleanup();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
