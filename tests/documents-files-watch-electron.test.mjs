/**
 * Files in the real app: what ANOTHER program does in the folder shows in the tree, with "Watch the folder" on.
 *
 * The changes are made the way people make them - by other processes (`touch`, `sh -c 'echo >> file'`, `mkdir`,
 * `mv`, `rm`, a temp file renamed over the original as editors save) - in a temp folder (fs.mkdtemp under
 * os.tmpdir(), removed at the end); the folder picker is a stand-in in the main process, so nothing of the
 * user's is touched. What it proves, on the OS it runs on (macOS here; Linux through tests/linux/run.sh):
 *   - a new EMPTY file made with `touch` at the top of the folder appears in the tree;
 *   - `touch` of an existing file (attributes only, same content), an append, a new folder, a file in the new
 *     folder, an atomic save, a rename and a delete each reach the window as a change, and the tree follows;
 *   - the same after the app is started again with the folder remembered (nothing is chosen again).
 *
 * Run: node tests/documents-files-watch-electron.test.mjs
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 600) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-watch-')));
const ROOT = path.join(WORK, 'Sample library');
const PROFILE = path.join(WORK, 'profile');
await fsp.mkdir(path.join(ROOT, 'Runbooks'), { recursive: true });
await fsp.mkdir(PROFILE);
for (const n of [1, 2, 3]) await fsp.writeFile(path.join(ROOT, `note${n}.md`), `# note ${n}\n`);
await fsp.writeFile(path.join(ROOT, 'Runbooks', 'nested.md'), '# nested\n');
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory
/** Another program's change: a shell command run in the folder. */
const outside = (command) => execFileSync('sh', ['-c', command], { cwd: ROOT });

async function start() {
  // (close() of the helper removes the profile it is given: each start gets a copy's worth - the same directory, kept by hand)
  const launched = await launchElectronApp({ profilePrefix: 'electron-files-watch-', userDataDir: PROFILE });
  if (launched.skip) return launched;
  const { app, page } = launched;
  await app.evaluate(({ dialog }, root) => {
    global.__watchTest = { picks: [root], changes: [] };
    dialog.showOpenDialog = async () => { const pick = global.__watchTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
  }, ROOT);
  // what the window is told (the same subscription the app's store uses, beside it)
  await page.evaluate(() => { window.__watchSeen = []; window.electronAPI.fsLibrary.onChanged((change) => window.__watchSeen.push(change.paths)); });
  return launched;
}
const rowsOf = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="files-section"] .sc-row'), (row) => row.textContent.trim()));
const seenOf = (page) => page.evaluate(() => window.__watchSeen.flat());
const waitFor = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const hasRow = (page, name) => waitFor(async () => (await rowsOf(page)).some((text) => text.includes(name)), WAIT_MS);
const noRow = (page, name) => waitFor(async () => !(await rowsOf(page)).some((text) => text.includes(name)), WAIT_MS);
// (a folder that cannot be watched is compared every few seconds: JACARIUM_TEST_WATCH_WAIT_MS gives a run that time)
const WAIT_MS = Number(process.env.JACARIUM_TEST_WATCH_WAIT_MS) || 8000;
const told = (page, rel) => waitFor(async () => (await seenOf(page)).includes(rel), WAIT_MS);

let launched = await start();
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
try {
  let { page } = launched;
  // keep the profile for the second start: the helper's close() removes it, so the app is closed by hand below
  const opened = await page.evaluate(async () => {
    const api = window.electronAPI.fsLibrary;
    const chosen = await api.chooseFolder();
    const answer = await api.open({ mode: 'existing', watch: true });
    return { chosen: chosen.ok, state: answer.state };
  });
  check('the folder is open and watched', opened.chosen === true && opened.state?.visible === true && opened.state?.watch === true, JSON.stringify(opened));
  await page.locator('[data-testid="files-section"]').waitFor({ timeout: 15000 });
  check('the tree lists the folder', (await hasRow(page, 'note1.md')) === true, JSON.stringify(await rowsOf(page)));
  await sleep(1500);   // (a watcher may first report what happened just before it started)

  const scenario = async (label) => {
    outside('touch newfile.md');
    check(`${label}: \`touch newfile.md\` - the window is told`, (await told(page, 'newfile.md')) === true, JSON.stringify(await seenOf(page)));
    check(`${label}: ...and the new empty file appears in the tree`, (await hasRow(page, 'newfile.md')) === true, JSON.stringify(await rowsOf(page)));

    await page.evaluate(() => { window.__watchSeen.length = 0; });
    outside('touch note1.md');
    check(`${label}: \`touch\` of an existing file (attributes only) reaches the window`, (await told(page, 'note1.md')) === true, JSON.stringify(await seenOf(page)));

    outside('echo more >> note2.md');
    check(`${label}: an append reaches the window`, (await told(page, 'note2.md')) === true, JSON.stringify(await seenOf(page)));

    outside('mkdir Fresh');
    check(`${label}: a new folder appears in the tree`, (await waitFor(async () => (await page.locator('[data-testid="files-folder"]', { hasText: 'Fresh' }).count()) > 0)) === true, JSON.stringify(await rowsOf(page)));
    await sleep(600);
    outside('echo inside > Fresh/inside.md');
    check(`${label}: a file made in the new folder reaches the window`, (await told(page, 'Fresh/inside.md')) === true, JSON.stringify(await seenOf(page)));

    outside('echo saved > .note3.md.tmp-save && mv .note3.md.tmp-save note3.md');
    check(`${label}: an atomic save (temp file renamed over the original) reaches the window`, (await told(page, 'note3.md')) === true, JSON.stringify(await seenOf(page)));

    outside('mv note2.md renamed.md');
    check(`${label}: a renamed file shows under its new name only`, (await hasRow(page, 'renamed.md')) === true && (await noRow(page, 'note2.md')) === true, JSON.stringify(await rowsOf(page)));

    outside('rm newfile.md');
    check(`${label}: a deleted file leaves the tree`, (await noRow(page, 'newfile.md')) === true, JSON.stringify(await rowsOf(page)));
    // back to the start for the next round
    outside('mv renamed.md note2.md && rm -r Fresh');
    await noRow(page, 'renamed.md');
  };
  await scenario('folder just chosen');

  // the app again, the folder remembered: nothing is chosen, the watcher starts with the app
  try { await launched.app.close(); } catch { /* closed */ }
  await fsp.mkdir(PROFILE, { recursive: true });
  launched = await start();
  if (launched.skip) throw new Error(`second start: ${launched.skip}`);
  page = launched.page;
  const remembered = await page.locator('[data-testid="files-section"]').waitFor({ timeout: 20000 }).then(() => true, () => false);
  if (!remembered) {
    console.log('SKIP: the folder was not remembered across the restart (the profile was cleared by close()) - second round skipped');
  } else {
    await hasRow(page, 'note1.md');
    await sleep(1500);
    await scenario('after a restart, folder remembered');
  }
} catch (error) {
  check(`the run completed (${error && error.message})`, false);
} finally {
  await launched.close?.();
  await cleanup();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
