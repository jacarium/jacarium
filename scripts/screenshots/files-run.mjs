#!/usr/bin/env node
/**
 * The README's screenshots of the desktop-only features - the Files library, the code mode, the PDF viewer,
 * Find in Files, the Run panel (Output and Terminal), a Markdown code block that runs - reproducible, with
 * synthetic content only (files-content.mjs: the "Demo Project" folder; content.mjs: the marketing shots' documents).
 *
 *   node scripts/screenshots/files-run.mjs [--out <dir>] [--only a,b] [--port <n>] [--width <px>] [--png] [--keep-png]
 *
 * It starts the REAL desktop app (Electron, in development mode) through the tests' launcher
 * (tests/helpers/electron-app.mjs): a throwaway profile, the mock keychain, a Vite dev server of its own on a
 * spare port. The app gets a temp HOME and a temp PATH and never reads the login shell (JACARIUM_LOGIN_ENV=off):
 * the PATH holds a "python3" and a "bash" that hand over to this machine's own (so the output in the pictures is
 * what the programs really print) and links to a few standard tools (ls, awk, sort ...); the interpreter scan
 * looks at that PATH alone (JACARIUM_RUN_PATH_ONLY). The folder picker and the "may code from this folder run?"
 * question are answered by stand-ins in the app's main process. Nothing is copied to the clipboard, no file
 * outside the temp directory is read or written, and the temp directory is removed at the end.
 *
 * Each shot is taken at 1440x900 @2x in the Jacaranda dark theme and written as WebP, scaled to 1600 px wide
 * like the README's other pictures (cwebp -q 82; --png keeps PNG, also the fallback when cwebp is missing).
 *
 * Shots: files-code-run, files-terminal, run-code-block, files-pdf, find-in-files.
 * See README.md next to this file.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launchElectronApp, REPO, sleep } from '../../tests/helpers/electron-app.mjs';
import * as C from './content.mjs';
import * as F from './files-content.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const SHOTS = ['files-code-run', 'files-terminal', 'run-code-block', 'files-pdf', 'find-in-files'];
if (flag('--help') || flag('-h')) {
  console.log(`usage: node scripts/screenshots/files-run.mjs [--out <dir>] [--only <ids>] [--port <n>] [--width <px>] [--png] [--keep-png]

  --out <dir>    output directory (default docs/screenshots)
  --only <ids>   comma-separated shot ids: ${SHOTS.join(', ')}
  --port <n>     the first port tried for the run's own Vite dev server (default 5490)
  --width <px>   width of the WebP (default 1600; 2880 keeps every pixel)
  --png          write PNG (2880x1800) instead of WebP
  --keep-png     keep the PNG next to the WebP
`);
  process.exit(0);
}
const OUT = path.resolve(opt('--out', path.join(REPO, 'docs', 'screenshots')));
const ONLY = opt('--only', '') ? new Set(opt('--only', '').split(',').map((s) => s.trim())) : null;
const wanted = (id) => !ONLY || ONLY.has(id);
const PORT = Number(opt('--port', 5490));
const WIDTH = Number(opt('--width', 1600));
const PNG = flag('--png');
const KEEP_PNG = flag('--keep-png');
const VIEW = { width: 1440, height: 900 };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const die = (why) => { console.error(why); process.exit(1); };
if (process.platform === 'win32') die('the stand-in interpreters are POSIX shell scripts: run this on macOS or Linux');
const cwebp = PNG ? null : (spawnSync('cwebp', ['-version'], { stdio: 'ignore' }).status === 0 ? 'cwebp' : null);
if (!PNG && !cwebp) console.warn('cwebp not found: writing PNG (brew install webp, or --png to silence this)');

// ---- this machine's own programs, found on the PATH this script was started with ----
const onPath = (name, skip = []) => { for (const dir of (process.env.PATH || '').split(path.delimiter)) { const file = path.join(dir, name); if (!dir || skip.includes(file)) continue; try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch { /* not here */ } } return null; };
const PYTHON = onPath('python3');
const BASH = ['/bin/bash', '/usr/bin/bash'].find((f) => fs.existsSync(f)) || onPath('bash');
if (!PYTHON || !BASH) die('python3 and bash are needed on the PATH: the pictures show what they really print');
const TOOLS = ['ls', 'cat', 'cut', 'tail', 'head', 'sort', 'uniq', 'awk', 'grep', 'sed', 'sh', 'wc'];

// ---- the temp directory: HOME, the Files folder, the PATH, the block files, the synthetic reports ----
const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-shots-')));
const HOME = path.join(WORK, 'home');
const ROOT = path.join(HOME, F.FOLDER_NAME);
const BIN = path.join(HOME, 'bin');   // (under HOME: the app then names it ~/bin, not the temp directory)
const TMP = path.join(WORK, 'tmp');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this run's own temp directory
const write = async (file, body, mode = 0o644) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, body, { mode }); };

for (const [rel, text] of Object.entries(F.FILES)) await write(path.join(ROOT, rel), text, rel.endsWith('.sh') ? 0o755 : 0o644);
{
  // docs/capacity-report.pdf, drawn here (pdf-lib, a dependency of the app)
  const { PDFDocument, StandardFonts, rgb } = createRequire(path.join(REPO, 'package.json'))('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(F.PDF.title); pdf.setProducer('files-run.mjs'); pdf.setCreator('files-run.mjs');
  pdf.setCreationDate(new Date(Date.UTC(2026, 9, 14, 9))); pdf.setModificationDate(new Date(Date.UTC(2026, 9, 14, 9)));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.13, 0.13, 0.16); const soft = rgb(0.42, 0.42, 0.48); const accent = rgb(0.42, 0.31, 0.64);
  F.PDF.pages.forEach((spec, index) => {
    const page = pdf.addPage([595, 842]);
    let y = 780;
    if (index === 0) {
      page.drawText(F.PDF.title, { x: 56, y, size: 28, font: bold, color: ink }); y -= 26;
      page.drawText(F.PDF.subtitle, { x: 56, y, size: 13, font, color: soft }); y -= 18;
      page.drawRectangle({ x: 56, y, width: 483, height: 2, color: accent }); y -= 44;
    }
    page.drawText(spec.heading, { x: 56, y, size: 17, font: bold, color: ink }); y -= 30;
    for (const line of spec.lines) { if (line) page.drawText(line, { x: 56, y, size: 11.5, font, color: ink }); y -= 18; }
    if (spec.table) {
      y -= 14;
      spec.table.forEach((row, r) => {
        if (r === 0) page.drawRectangle({ x: 56, y: y - 7, width: 483, height: 24, color: rgb(0.93, 0.91, 0.97) });
        row.forEach((cell, c) => page.drawText(cell, { x: 66 + c * 120, y, size: 11.5, font: r === 0 ? bold : font, color: ink }));
        page.drawRectangle({ x: 56, y: y - 8, width: 483, height: 0.6, color: rgb(0.8, 0.8, 0.84) });
        y -= 24;
      });
    }
    page.drawText(`${F.PDF.title} - page ${index + 1} of ${F.PDF.pages.length}`, { x: 56, y: 40, size: 9, font, color: soft });
  });
  await write(path.join(ROOT, F.PDF.path), Buffer.from(await pdf.save()));
}
await write(path.join(BIN, 'python3'), `#!/bin/sh\nexec "${PYTHON}" "$@"\n`, 0o755);
await write(path.join(BIN, 'bash'), `#!/bin/sh\nexec "${BASH}" "$@"\n`, 0o755);
for (const tool of TOOLS) { const real = ['/bin', '/usr/bin'].map((d) => path.join(d, tool)).find((f) => fs.existsSync(f)); if (real) await fsp.symlink(real, path.join(BIN, tool)); }
await fsp.mkdir(TMP, { recursive: true });
// the terminal's shell: zsh with a prompt of its own when there is one, else sh
const ZSH = ['/bin/zsh', '/usr/bin/zsh'].find((f) => fs.existsSync(f)) || null;
if (ZSH) await write(path.join(HOME, '.zshrc'), "PROMPT='%F{magenta}demo%f %F{cyan}%1~%f %# '\nunsetopt PROMPT_SP\n");
fs.mkdirSync(OUT, { recursive: true });

const launched = await launchElectronApp({
  profilePrefix: 'electron-files-shots-',
  ownPort: PORT,   // (a dev server of this run's own: never another checkout's on :5173)
  env: {
    HOME, PATH: BIN, SHELL: ZSH || '/bin/sh', ZDOTDIR: HOME, PS1: 'demo $ ', ENV: '', USER: 'demo', LOGNAME: 'demo', TMPDIR: TMP,
    JACARIUM_RUN_TEMP_DIR: TMP, NVM_DIR: path.join(WORK, 'none'), PYENV_ROOT: path.join(WORK, 'none'), RBENV_ROOT: path.join(WORK, 'none'), CONDA_EXE: '',
    PYTHONDONTWRITEBYTECODE: '1', JACARIUM_LOGIN_ENV: 'off', JACARIUM_RUN_SCAN: 'on', JACARIUM_RUN_PATH_ONLY: '1',
  },
});
if (launched.skip) { await cleanup(); die(launched.skip); }
const { app, page, close } = launched;
const errors = [];
page.on('pageerror', (e) => errors.push(e && e.message ? e.message : String(e)));

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 10000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const folderRow = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const outputText = async () => ((await tid('run-output').count()) ? tid('run-output').innerText() : '');
const runEnded = () => waitFor(async () => (await tid('run-end').count()) > 0, 30000);
const goTo = async (label) => { const b = page.locator(`nav.w-16 button[aria-label="${label}"]`); if (await b.count()) { await b.first().click(); } else { await page.locator('[data-testid="rail-more"]').click(); await sleep(200); await page.locator('[data-testid="rail-more-menu"] button', { hasText: label }).first().click(); } await sleep(900); };
const dismiss = async () => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); await sleep(150); } else break; } };
// no motion, no caret, no scrollbars, no central-server dot in the sidebar headers (red while no central server is
// linked, as in capture.mjs); the pointer is parked in the corner unless a shot says where it is
const stabilize = () => page.evaluate(() => { if (document.getElementById('__shots')) return; const s = document.createElement('style'); s.id = '__shots'; s.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; scroll-behavior: auto !important; } ::-webkit-scrollbar { display: none; } .w-2.h-2.rounded-full[class*="chart-bad"] { display: none; }'; document.head.appendChild(s); });
const files = [];
async function shot(id, { pointer = null } = {}) {
  await stabilize();
  await page.evaluate(() => { for (const el of document.querySelectorAll('[role="alert"]')) el.remove(); });
  if (pointer) await page.mouse.move(pointer.x, pointer.y); else await page.mouse.move(2, VIEW.height - 2);
  await sleep(400);
  const png = path.join(OUT, `${id}.png`);
  await page.screenshot({ path: png, clip: { x: 0, y: 0, ...VIEW } });
  if (cwebp) {
    const webp = path.join(OUT, `${id}.webp`);
    const r = spawnSync(cwebp, ['-quiet', '-q', '82', '-metadata', 'none', '-resize', String(WIDTH), '0', png, '-o', webp], { stdio: 'inherit' });
    if (r.status === 0) { if (!KEEP_PNG) fs.unlinkSync(png); files.push(webp); log('shot', path.basename(webp), `${(fs.statSync(webp).size / 1024).toFixed(0)} KB`); return; }
  }
  files.push(png); log('shot', path.basename(png), `${(fs.statSync(png).size / 1024).toFixed(0)} KB`);
}

try {
  // ---- stand-ins for the native dialogs: the folder picker picks the demo folder, "may code run here?" says yes ----
  const stubbed = await app.evaluate(({ dialog, shell, BrowserWindow }, { root, view }) => {
    global.__shots = { picks: [root] };
    dialog.showOpenDialog = async () => { const pick = global.__shots.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBox = async () => ({ response: 0 });
    dialog.showMessageBoxSync = () => 0;
    shell.trashItem = async () => {};
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    shell.openExternal = async () => {};
    for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.closeDevTools(); w.setContentSize(view.width, view.height); } catch { /* as it is */ } }
    return dialog.showOpenDialog.toString().includes('__shots');
  }, { root: ROOT, view: VIEW });
  if (!stubbed) throw new Error('the native dialogs could not be replaced: stopping');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 2, mobile: false });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });

  // ---- the seed: the marketing shots' documents plus the one whose code block runs; Jacaranda dark ----
  await page.evaluate(async ({ CATEGORIES, DOCUMENTS, RUN }) => {
    const { db } = await import('/src/db/database.js');
    const now = new Date().toISOString();
    let pos = 0;
    for (const c of CATEGORIES) await db.documentCategories.add({ name: c.name, icon: c.icon, position: pos++, createdAt: now, updatedAt: now });
    for (const d of DOCUMENTS) await db.documents.add({ title: d.title, content: d.content, category: d.category, locked: false, updatedAt: d.updatedAt, stableId: crypto.randomUUID() });
    await db.documents.add({ title: RUN.title, content: RUN.content, category: RUN.category, locked: false, updatedAt: now, stableId: crypto.randomUUID() });
    localStorage.setItem('whatsNewLastSeen', '99.0.0');
    localStorage.setItem('app-theme', 'dark');
    localStorage.setItem('expandedDocumentCategories', JSON.stringify([]));
    localStorage.setItem('document-sidebar-split:documents+files', '36');   // (the Documents section's share of the sidebar, in percent)
  }, { CATEGORIES: C.CATEGORIES, DOCUMENTS: C.DOCUMENTS, RUN: F.RUN_DOCUMENT });
  await page.reload({ waitUntil: 'load' }); await sleep(2500); await dismiss(); await stabilize();

  // ---- show Files over the demo folder (the section's menu > View > Files, then the folder dialog) ----
  await goTo('Documents');
  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 8000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 10000 });
  for (const folder of ['config', 'data', 'docs', 'scripts']) { await folderRow(folder).click(); await sleep(350); }
  await waitFor(async () => (await fileRow('scripts/capacity_report.py').count()) > 0);

  if (wanted('files-code-run') || wanted('files-terminal')) {
    // a Python file in the code mode, run with the toolbar's Run: the Output tab under the editor
    await fileRow('config/app.yaml').click(); await sleep(700);
    await fileRow('scripts/capacity_report.py').click();
    await tid('tb-run').waitFor({ timeout: 15000 });
    await tid('tb-run').click();
    await tid('run-panel').waitFor({ timeout: 10000 });
    if (!(await runEnded())) throw new Error('the Python file did not finish: ' + (await outputText()).slice(0, 400));
    if (wanted('files-code-run')) await shot('files-code-run');
  }
  if (wanted('files-terminal')) {
    // the Terminal tab: the shell in the Files folder, a few commands typed
    await tid('run-tab-terminal').click();
    if (await tid('terminal-empty-new').count()) await tid('terminal-empty-new').click();
    await page.locator('[data-testid="terminal-view"] .xterm-rows').waitFor({ timeout: 15000 });
    await sleep(1500);
    const screen = () => page.evaluate(() => { const rows = document.querySelector('[data-testid="terminal-view"] .xterm-rows'); return rows ? Array.from(rows.children, (r) => r.textContent.trimEnd()).join('\n') : ''; });
    for (const line of F.TERMINAL_LINES) {
      await page.locator('[data-testid="terminal-view"] .xterm-helper-textarea').focus();
      await page.keyboard.type(line, { delay: 8 });
      await page.keyboard.press('Enter');
      await sleep(1500);
    }
    await waitFor(async () => /Busiest node/.test(await screen()), 15000);
    await sleep(500);
    await shot('files-terminal');
    await tid('run-tab-output').click(); await sleep(300);
  }
  if (wanted('files-pdf')) {
    await fileRow(F.PDF.path).click();
    await tid('pdf-viewer').waitFor({ timeout: 15000 });
    await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-testid="pdf-page"][data-rendered="true"]').length > 0), 15000);
    if (await tid('run-panel').count()) { await tid('status-bar-run-panel').click(); await sleep(400); }
    await sleep(1200);
    await shot('files-pdf');
  }
  if (wanted('find-in-files')) {
    await fileRow('README.md').click(); await sleep(900);
    if (await tid('run-panel').count()) { await tid('status-bar-run-panel').click(); await sleep(400); }
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Shift+F`);
    const win = page.locator('[data-floating-window="findInFilesWindow"]');
    await win.waitFor({ timeout: 8000 });
    await win.locator('input[placeholder="Search"]').fill(F.FIND_QUERY);
    await sleep(2500);
    await shot('find-in-files');
    await page.keyboard.press('Escape'); await sleep(400);
  }
  if (wanted('run-code-block')) {
    // a Document (the local database) in Preview: the pointer on its bash block shows the block's Run button
    await page.getByText(F.RUN_DOCUMENT.category, { exact: true }).first().click(); await sleep(500);
    const row = page.locator('.sc-row', { hasText: F.RUN_DOCUMENT.title }).first();
    await row.click(); await sleep(1200);
    const toggle = page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first();
    await toggle.click();
    const PREVIEW = '[data-testid="documents-pane-left"] .markdown-preview';
    await page.locator(`${PREVIEW} pre .sc-run-block-btn`).first().waitFor({ timeout: 15000 });
    const block = page.locator(`${PREVIEW} pre:has(.sc-run-block-btn)`).first();
    await block.hover();
    await block.locator('.sc-run-block-btn').click();
    await tid('run-block-confirm').waitFor({ timeout: 8000 });
    await tid('run-block-always').click();
    await tid('run-panel').waitFor({ timeout: 10000 });
    if (!(await runEnded())) throw new Error('the code block did not finish: ' + (await outputText()).slice(0, 400));
    const box = await block.boundingBox();
    await shot('run-code-block', { pointer: { x: box.x + box.width - 60, y: box.y + box.height - 10 } });
  }
  if (errors.length) log('page exceptions:', errors.slice(0, 5).join(' | ').slice(0, 800));
} catch (error) {
  console.error('FAILED', error.stack || error);
  if (process.env.FILES_SHOTS_DEBUG) { try { await page.screenshot({ path: path.join(OUT, 'failed.png') }); } catch { /* no window */ } }
  process.exitCode = 1;
} finally {
  await close();
  await cleanup();
}
log('done:', files.length ? files.map((f) => path.relative(REPO, f)).join(', ') : 'nothing written');
