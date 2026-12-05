/**
 * Help > Give Feedback and Help > Check for Updates... clicked in the REAL
 * Electron app's application menu (Playwright _electron through
 * tests/helpers/electron-app.mjs: a throwaway userData directory, the mock
 * keychain, a dev server of the test's own).
 *
 * Hermetic: before any click the main process's net.fetch, shell.openExternal
 * and dialog.showMessageBox are replaced by recorders (and the test stops
 * with a SKIP if they could not be) - no request reaches GitHub, no browser
 * opens, no native dialog is drawn.
 *
 *   - Give Feedback hands exactly https://github.com/jacarium/jacarium/issues
 *     to shell.openExternal, and shows no dialog;
 *   - Check for Updates... with the automatic check off: the window says
 *     "Checking for updates..." while the request is out, two more clicks
 *     make no second request, then "You have the latest version";
 *   - with Settings open: the answer is on top of it;
 *   - GitHub refusing: "Could not check for updates" with the reason;
 *   - a newer release: the "A new version is available" window with its
 *     notes;
 *   - the request is the releases endpoint with the fixed User-Agent.
 *
 * Skips cleanly without playwright-core, with SKIP_ELECTRON_TESTS, or when
 * the app cannot start.
 */
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const launched = await launchElectronApp({ profilePrefix: 'help-menu-electron-', ownPort: process.env.JACARIUM_TEST_OWN_PORT || 5390 });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); process.exit(0); }
const { app, page, close } = launched;
const ISSUES = 'https://github.com/jacarium/jacarium/issues';

const waitFor = async (fn, arg, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(fn, arg);
    if (last) return last;
    await sleep(150);
  }
  return last;
};
const helpClick = (label) => app.evaluate(({ Menu }, wanted) => {
  const help = Menu.getApplicationMenu().items.find((i) => i.label === 'Help');
  const item = help && help.submenu.items.find((i) => i.label === wanted);
  if (!item) return false;
  item.click();
  return true;
}, label);
const state = () => app.evaluate(() => ({ ...global.__helpTest, gate: undefined, waiting: global.__helpTest.waiting.length }));
const answerWith = (mode) => app.evaluate((_, m) => { global.__helpTest.mode = m; const w = global.__helpTest.waiting.splice(0); for (const go of w) go(); }, mode);
const windowText = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent || '', sel);

try {
  const stubbed = await app.evaluate(({ net, shell, dialog, app: electronApp }) => {
    const version = electronApp.getVersion();
    const [major, minor] = version.split('.').map(Number);
    const t = global.__helpTest = { version, next: `${major}.${minor + 1}.0`, requests: [], external: [], dialogs: [], waiting: [], mode: 'hold-latest' };
    const release = (v) => ({ tag_name: `v${v}`, name: `Jacarium ${v}`, body: `Synthetic notes for ${v}.`, draft: false, prerelease: false, published_at: '2026-12-01T10:00:00Z', html_url: `https://github.com/jacarium/jacarium/releases/tag/v${v}`, assets: [] });
    const fetchStub = async (url, init) => {
      t.requests.push({ url: String(url), agent: init && init.headers && init.headers['User-Agent'] });
      if (t.mode.startsWith('hold')) await new Promise((resolve) => { t.waiting.push(resolve); });
      if (t.mode.endsWith('refused')) return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
      const list = t.mode.endsWith('newer') ? [release(t.next), release(version)] : [release(version)];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => list };
    };
    const openStub = async (url) => { t.external.push(String(url)); };
    const dialogStub = async (...args) => { t.dialogs.push(args[args.length - 1]); return { response: 1 }; };
    try { net.fetch = fetchStub; shell.openExternal = openStub; dialog.showMessageBox = dialogStub; } catch { /* reported below */ }
    return net.fetch === fetchStub && shell.openExternal === openStub && dialog.showMessageBox === dialogStub;
  });
  if (!stubbed) { console.log('SKIP: the main process\'s net.fetch / shell.openExternal / dialog could not be replaced - nothing clicked.'); await close(); process.exit(0); }

  // Give Feedback
  check('the Help menu has Give Feedback', await helpClick('Give Feedback'));
  await sleep(400);
  let s = await state();
  check('Give Feedback hands the GitHub issues page to the browser, once, and shows no dialog', s.external.length === 1 && s.external[0] === ISSUES && s.dialogs.length === 0, JSON.stringify(s));

  // Check for Updates..., the automatic check off (a new profile)
  check('the Help menu has Check for Updates...', await helpClick('Check for Updates...'));
  const checking = await waitFor(() => !!document.querySelector('[data-update-check="checking"]'));
  check('the window says "Checking for updates..." while the request is out', !!checking && /Checking for updates\.\.\./.test(await windowText('[data-update-check]')), await windowText('body'));
  await helpClick('Check for Updates...');
  await helpClick('Check for Updates...');
  await sleep(2200);   // (past the main process's wait for the window: no native dialog may follow)
  s = await state();
  check('two more clicks while it runs: still one request, one window, no native dialog', s.requests.length === 1 && s.dialogs.length === 0 && (await page.evaluate(() => document.querySelectorAll('[data-floating-window="updateCheckWindow"]').length)) === 1, JSON.stringify(s));
  check('the request: the releases of jacarium/jacarium on api.github.com, with the fixed User-Agent', s.requests[0].url === 'https://api.github.com/repos/jacarium/jacarium/releases?per_page=30' && s.requests[0].agent === 'jacarium-update-check', JSON.stringify(s.requests));
  await answerWith('latest');
  const latest = await waitFor(() => !!document.querySelector('[data-update-check="latest"]'));
  check('nothing newer: "You have the latest version" with the running version', !!latest && new RegExp(`You have the latest version.*Jacarium ${s.version.replace(/\./g, '\\.')} is the newest release`).test(await windowText('[data-update-check]')), await windowText('[data-update-check]'));
  await page.evaluate(() => document.querySelector('[data-update-check-close]').click());

  // with Settings open, GitHub refusing
  await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('about'); });
  await sleep(1200);
  await answerWith('refused');
  await helpClick('Check for Updates...');
  const refused = await waitFor(() => !!document.querySelector('[data-update-check="error"]'));
  const onTop = await page.evaluate(() => {
    const win = document.querySelector('[data-floating-window="updateCheckWindow"]');
    if (!win) return null;
    const r = win.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: !!at && win.contains(at), dialogs: document.querySelectorAll('[role="dialog"]').length };
  });
  check('GitHub refusing: "Could not check for updates" with the reason', !!refused && /Could not check for updates/.test(await windowText('[data-update-check]')) && (await windowText('[data-testid="update-check-reason"]')) === 'GitHub answered 503', await windowText('[data-update-check]'));
  check('with Settings open: the answer is drawn on top of it', !!onTop && onTop.top && onTop.dialogs >= 2, JSON.stringify(onTop));

  // a newer release
  await answerWith('newer');
  await page.evaluate(() => document.querySelector('[data-update-check-retry]').click());
  const update = await waitFor(() => !!document.querySelector('[data-update-available]'));
  s = await state();
  check('a newer release: the "A new version is available" window with the two versions and the notes', !!update && (await windowText('[data-update-available]')).includes(`Jacarium ${s.next} is out - you have ${s.version}.`) && (await windowText('[data-update-notes]')).includes(`Synthetic notes for ${s.next}.`), await windowText('[data-update-available]'));
  check('three checks made three requests, nothing went to the browser but the issues page, and no native dialog was needed', s.requests.length === 3 && s.external.length === 1 && s.dialogs.length === 0, JSON.stringify(s));
} catch (error) {
  check('the scenario ran', false, error?.stack || error);
} finally {
  await close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
