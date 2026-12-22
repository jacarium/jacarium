#!/usr/bin/env node
/**
 * A file's name in FILES is what the user typed, and a .webm is audio or
 * video by what is inside it - in the real desktop app, over a folder in a
 * temp directory.
 *
 * New File and Rename:
 *   - New File (the +, the section's menu, a folder's right-click) starts as
 *     "Untitled.md" in a naming field with the base name selected;
 *   - a name typed with an extension is used exactly: "script.py", ".env",
 *     "config.yaml"; so is a well-known name without one: "Makefile". The
 *     name on disk is exact (no ".md" added) and the file opens in the right
 *     mode - the code mode with its language;
 *   - a bare name with no extension ("Plan") becomes a Markdown file
 *     ("Plan.md") and opens in the Markdown editor;
 *   - Rename never adds or changes an extension: "a.md" renamed "a.txt"
 *     is "a.txt" and its open tab switches to the code mode; a Markdown file
 *     renamed to a bare name keeps that bare name.
 *
 * .webm:
 *   - an audio-only .webm opens in the audio player;
 *   - a .webm with a video track says "Opening .webm files isn't supported
 *     yet" and opens nothing.
 *
 * SAFETY: only the temp directory this test creates is used; the native
 * folder picker, the trash and the quit dialog are replaced in the app's
 * main process.
 *
 * Run: node tests/documents-files-naming-electron.test.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

// (the head of a Matroska file: the EBML header, then a track entry with its type - 1 video, 2 audio - and codec id)
const webm = (trackType, codec) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x84]), Buffer.from('webm'), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x16, 0x54, 0xae, 0x6b, 0xae, 0x83, 0x81, trackType, 0x86, 0x80 + codec.length]), Buffer.from(codec), Buffer.alloc(64, 7)]);
const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-naming-')));
const ROOT = path.join(WORK, 'Naming library');
const FIXTURE = {
  'a.md': Buffer.from('# a\n'),
  'b.md': Buffer.from('# b\n'),
  'Docs/keep.md': Buffer.from('# keep\n'),
  'voice.webm': webm(2, 'A_OPUS'),
  'clip.webm': webm(1, 'V_VP9'),
};
for (const [rel, bytes] of Object.entries(FIXTURE)) { await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true }); await fsp.writeFile(path.join(ROOT, rel), bytes); }
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-naming-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const names = (folder = '') => fs.readdirSync(path.join(ROOT, folder)).sort();
const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 100) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const folderRow = (name) => page.locator('[data-testid="files-folder"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const input = () => page.locator('[data-testid="files-section"] input[type="text"]').first();
const text = async (id) => ((await tid(id).count()) ? (await tid(id).first().textContent()).trim() : null);
const message = async () => (await tid('status-bar-message').textContent()).trim();
const pane = () => page.evaluate(() => {
  const left = document.querySelector('[data-testid="documents-pane-left"]');
  const editor = left?.querySelector('.sc-editor-cm');
  return {
    tabs: left?.firstElementChild?.textContent || '',
    code: editor?.editorSurface ? editor.editorSurface.codeMode : null,
    language: left?.querySelector('.cm-content')?.dataset.language || null,
    markdownToolbar: !!left?.querySelector('[data-testid="editor-mode-toggle"]'),
    codeToolbar: !!left?.querySelector('[data-testid="tb-word-wrap"]'),
    audio: !!left?.querySelector('[data-testid="audio-player"]'),
  };
});
/** The naming field of a file that was just created: its value and what is selected in it. */
const naming = async () => { await input().waitFor({ timeout: 6000 }); return input().evaluate((el) => ({ value: el.value, selected: el.value.slice(el.selectionStart, el.selectionEnd), focused: document.activeElement === el })); };
const nameIt = async (name) => { await input().fill(name); await input().press('Enter'); };
const openMenu = async () => { await page.locator('[data-testid="files-header"] button[aria-label="Menu"]').click(); await page.locator('.sc-menu').first().waitFor({ timeout: 4000 }); };

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root }) => {
    global.__filesTest = { picks: [root], trashed: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBoxSync = () => 1;
    shell.trashItem = async (absolute) => { global.__filesTest.trashed.push(absolute); };
    shell.openPath = async () => '';
    shell.showItemInFolder = () => {};
    return shell.trashItem.toString().includes('__filesTest');
  }, { root: ROOT });
  check('the folder picker and the trash are stand-ins for this run', stubbed === true);
  if (!stubbed) throw new Error('the stand-ins could not be installed: stopping');

  await page.locator('[data-testid="documents-header"] button[aria-label="Menu"]').click();
  await tid('view-menu').hover();
  await tid('view-menu-files').click();
  await tid('storage-folder-choose').click();
  await tid('storage-folder-preview').waitFor({ timeout: 20000 });
  await tid('storage-folder-open').click();
  await tid('files-section').waitFor({ timeout: 20000 });
  await fileRow('a.md').waitFor({ timeout: 10000 });

  // === New File: the + ==============================================================================================
  // (the + opens a menu: New File / New Sheet)
  await page.locator('[data-testid="files-header"] button[aria-label^="New file"]').click();
  await page.locator('[data-menu-item="new-file"]').click();
  let field = await naming();
  check('New File starts as "Untitled.md" in a naming field, the base name selected', field.value === 'Untitled.md' && field.selected === 'Untitled' && field.focused, JSON.stringify(field));
  await nameIt('script.py');
  check('typed "script.py": the file on disk is exactly script.py (no .md added)', (await waitFor(() => exists('script.py') && !exists('Untitled.md'), 6000)) === true && !exists('script.py.md'), names().join(', '));
  let p = await waitFor(async () => { const now = await pane(); return now.code === true && now.language === 'python' ? now : null; }, 8000);
  check('...and it opens in the code mode, as Python', !!p && /script\.py/.test(p.tabs) && p.codeToolbar && !p.markdownToolbar && (await text('status-bar-language')) === 'Python', JSON.stringify(await pane()));

  // === New File: the section's menu - a dotfile ========================================================================
  await page.mouse.click(900, 500);
  await page.locator('[data-testid="files-section"] [data-testid="files-root-target"], [data-testid="files-tree"]').first().click({ position: { x: 20, y: 5 } }).catch(() => {});
  await openMenu();
  await page.locator('.sc-menu button', { hasText: /^New File/ }).first().click();
  field = await naming();
  await nameIt('.env');
  const envPath = await waitFor(() => { const all = [...names().map((n) => n), ...names('Docs').map((n) => `Docs/${n}`)]; return all.find((n) => n === '.env' || n === 'Docs/.env') || null; }, 6000);
  check('typed ".env" (the menu\'s New File): the file on disk is exactly .env', !!envPath && !exists(`${envPath}.md`) && field.value === 'Untitled.md', `${names().join(', ')} | Docs: ${names('Docs').join(', ')}`);
  p = await waitFor(async () => { const now = await pane(); return /\.env/.test(now.tabs) && now.code === true ? now : null; }, 8000);
  check('...and it opens in the code mode (Properties)', !!p && (await waitFor(async () => (await text('status-bar-language')) === 'Properties', 6000)) === true, `${JSON.stringify(await pane())} ${await text('status-bar-language')}`);

  // === New File: a folder's right-click - a well-known name without an extension =======================================
  await folderRow('Docs').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-folder-new-file').click();
  field = await naming();
  await nameIt('Makefile');
  check('typed "Makefile" (a folder\'s New File): the file on disk is exactly Docs/Makefile', (await waitFor(() => exists('Docs/Makefile'), 6000)) === true && !exists('Docs/Makefile.md') && field.value === 'Untitled.md', names('Docs').join(', '));
  p = await waitFor(async () => { const now = await pane(); return /Makefile/.test(now.tabs) && now.code === true ? now : null; }, 8000);
  check('...and it opens in the code mode, named Makefile in the status bar', !!p && (await waitFor(async () => (await text('status-bar-language')) === 'Makefile', 6000)) === true, `${JSON.stringify(await pane())} ${await text('status-bar-language')}`);

  // === a typed extension of another text kind, and a bare name ===========================================================
  await folderRow('Docs').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-folder-new-file').click();
  await naming();
  await nameIt('config.yaml');
  check('typed "config.yaml": exactly that, opened as YAML', (await waitFor(() => exists('Docs/config.yaml'), 6000)) === true && !exists('Docs/config.yaml.md') && (await waitFor(async () => (await text('status-bar-language')) === 'YAML', 8000)) === true, names('Docs').join(', '));
  await folderRow('Docs').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-folder-new-file').click();
  await naming();
  await nameIt('Plan');
  check('typed "Plan" (no extension at all): a Markdown file, Plan.md', (await waitFor(() => exists('Docs/Plan.md'), 6000)) === true && !exists('Docs/Plan'), names('Docs').join(', '));
  p = await waitFor(async () => { const now = await pane(); return /Plan\.md/.test(now.tabs) && now.code === false ? now : null; }, 8000);
  check('...which opens in the Markdown editor', !!p && p.markdownToolbar && !p.codeToolbar && (await text('status-bar-language')) === 'Markdown', JSON.stringify(await pane()));
  // kept as it is: Untitled.md
  await folderRow('Docs').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-folder-new-file').click();
  await naming();
  await input().press('Enter');
  check('Enter without typing keeps "Untitled.md"', (await waitFor(() => exists('Docs/Untitled.md'), 6000)) === true, names('Docs').join(', '));

  // === Rename never adds or changes an extension =========================================================================
  await fileRow('a.md').click();
  await waitFor(async () => { const now = await pane(); return /a\.md/.test(now.tabs) && now.code === false; }, 8000);
  await fileRow('a.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-rename').click();
  await input().waitFor({ timeout: 4000 });
  check('Rename shows the whole name', (await input().inputValue()) === 'a.md');
  await nameIt('a.txt');
  check('renaming a.md to a.txt: the file on disk is exactly a.txt', (await waitFor(() => exists('a.txt') && !exists('a.md'), 6000)) === true && !exists('a.txt.md') && fs.readFileSync(path.join(ROOT, 'a.txt'), 'utf8') === '# a\n', names().join(', '));
  p = await waitFor(async () => { const now = await pane(); return /a\.txt/.test(now.tabs) && now.code === true ? now : null; }, 8000);
  check('...and its open tab switches to the code mode (Plain Text): no Markdown toolbar any more', !!p && p.codeToolbar && !p.markdownToolbar && (await text('status-bar-language')) === 'Plain Text', JSON.stringify(await pane()));
  await fileRow('b.md').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-rename').click();
  await input().waitFor({ timeout: 4000 });
  await nameIt('b');
  check('renaming b.md to "b": exactly "b" - a rename never adds an extension', (await waitFor(() => exists('b') && !exists('b.md'), 6000)) === true, names().join(', '));
  await waitFor(async () => (await fileRow('a.txt').count()) === 1, 4000);
  await fileRow('a.txt').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await tid('files-rename').click();
  await input().waitFor({ timeout: 4000 });
  await nameIt('a.md');
  p = await waitFor(async () => { const now = await pane(); return /a\.md/.test(now.tabs) && now.code === false ? now : null; }, 8000);
  check('...and back to a.md: Markdown again', !!p && exists('a.md') && p.markdownToolbar, JSON.stringify(await pane()));

  // === .webm: by what is inside ============================================================================================
  const tabsBefore = (await pane()).tabs;
  await fileRow('clip.webm').click();
  check('a .webm with a video track says "isn\'t supported yet" and opens nothing', (await waitFor(async () => (await message()) === "Opening .webm files isn't supported yet", 6000)) === true && (await pane()).tabs === tabsBefore && !(await pane()).audio, `${await message()} | ${(await pane()).tabs}`);
  await fileRow('voice.webm').click();
  p = await waitFor(async () => { const now = await pane(); return now.audio && /voice\.webm/.test(now.tabs) ? now : null; }, 8000);
  check('an audio-only .webm opens in the audio player', !!p && (await message()) !== "Opening .webm files isn't supported yet" || (!!p && p.audio), JSON.stringify(await pane()));
  check('nothing was written to either file', fs.readFileSync(path.join(ROOT, 'voice.webm')).equals(FIXTURE['voice.webm']) && fs.readFileSync(path.join(ROOT, 'clip.webm')).equals(FIXTURE['clip.webm']));
} catch (error) {
  failed += 1;
  console.log(`FAIL: the run stopped: ${error && error.stack ? error.stack : error}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-naming-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-naming-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
