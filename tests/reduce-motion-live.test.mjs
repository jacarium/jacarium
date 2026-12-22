#!/usr/bin/env node
/**
 * Reduce motion, live (Playwright against the Vite dev server, no backend).
 * Settings > Accessibility > Everywhere > Reduce motion: Follow system
 * (the default) / On / Off, on this device. One switch - ra-reduce-motion on
 * <html> - and every animation and transition ends at once under it: the
 * shared panel motion (one duration and easing for the Run panel's
 * sections, a sidebar column's slide in and out, the zen overlay's), a
 * spinner (animate-spin), a skeleton (animate-pulse), a colour
 * transition; smooth scrolling asks scrollBehavior(). With the motion on,
 * a sidebar opened beside its page slides in over 300 ms and slides out
 * when closed (open and close end states, a quick open-close-open, the
 * focus), a column that comes with its page shows in place. Follow system follows the
 * OS live (the media query's change event, no reload); Off keeps the
 * motion when the OS asks for less; the Calm profile reduces motion; the
 * Reading shortcut flips it once bound; the Settings control shows the
 * three choices. By default, with the OS not asking, nothing changes.
 * Every surface that opens, closes or changes its size is then WATCHED
 * frame by frame (every animation the document runs, the boxes, styles
 * written by scripts): the eight pages' sidebars, a sidebar's section,
 * the rail's panels, the settings dialog, the side preview, the Run
 * panel, the zen overlays and edge tab, the phone's drawer and More
 * sheet - still under On and under Follow system with the OS asking,
 * moving by the shared tokens otherwise. The standalone windows
 * (?standalone=<page>) carry the switch too and follow a change made in
 * the main window.
 *
 * Needs playwright-core with Chromium. Port REDUCE_MOTION_TEST_PORT (5236).
 * Run: node tests/reduce-motion-live.test.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { reapOnExit } from './helpers/reap.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const PORT = Number(process.env.REDUCE_MOTION_TEST_PORT || 5236);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); process.exit(0); }
let pw;
try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(0); }
const portFree = (port) => new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
if (!(await portFree(PORT))) { console.log(`SKIP: port ${PORT} is busy (REDUCE_MOTION_TEST_PORT)`); process.exit(0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { console.log(`SKIP: Chromium could not start (${String(e.message).split('\n')[0]})`); process.exit(0); }
const vite = reapOnExit(spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' }));
const URL_ = `http://localhost:${PORT}/`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(URL_)).ok; } catch { await sleep(250); } }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };
if (!ready) { console.log('SKIP: the Vite dev server did not come up'); await stop(); process.exit(0); }

// the OS not asking for less motion: the default look must not change
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'no-preference', colorScheme: 'dark' });
await context.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'dark'); } catch { /* storage */ } });
await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
await context.route('**/socket.io/**', (r) => r.abort());
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\//.test(m)) errors.push(m); });
const dismiss = async () => { for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); } };
const domClick = (locator) => locator.first().evaluate((el) => el.click());
const goTo = async (label) => { await domClick(page.locator(`nav.w-16 button[aria-label="${label}"]`)); await page.mouse.move(700, 450); await sleep(600); };
const setAids = (patch) => page.evaluate(async (patch) => { const m = await import('/src/utils/readingAids.js'); m.saveReadingAids(patch); }, patch);
const zen = (on) => page.evaluate(async (on) => { const m = await import('/src/utils/readingAids.js'); m.zenMode.set(on); }, on);
const ms = (v) => (/ms$/.test(v) ? parseFloat(v) : parseFloat(v) * 1000);
// what the page's motion computes to right now: the switch, the sidebar column's slide, a spinner, a skeleton, a
// colour transition (probes injected once, so the measure is the stylesheet's and not a page's choice), the token,
// the scroll behaviour the scripts would ask for
const state = () => page.evaluate(async () => {
  const m = await import('/src/utils/readingAids.js');
  let probe = document.getElementById('rm-probe');
  if (!probe) {
    probe = document.createElement('div'); probe.id = 'rm-probe'; probe.style.cssText = 'position:fixed;left:-9999px;top:0';
    probe.innerHTML = '<span class="animate-spin inline-block">s</span><span class="animate-pulse inline-block">p</span><button type="button" class="transition-colors">t</button><div class="sc-motion-panel-height">h</div>';
    document.body.appendChild(probe);
  }
  const anim = (el) => { const cs = getComputedStyle(el); return { name: cs.animationName, duration: cs.animationDuration, count: cs.animationIterationCount }; };
  const column = document.querySelector('[data-side="left"][data-ra-area]');
  const overlay = document.querySelector('[data-testid="zen-sidebar-overlay"]');
  const root = getComputedStyle(document.documentElement);
  return {
    on: document.documentElement.classList.contains('ra-reduce-motion'),
    column: column ? anim(column) : null,
    overlay: overlay ? anim(overlay) : null,
    spin: anim(probe.children[0]), pulse: anim(probe.children[1]),
    transition: getComputedStyle(probe.children[2]).transitionDuration,
    // the Run panel's sections (VerticalResizableDivider): the shared class on a probe, and on the page's own divider
    height: { duration: getComputedStyle(probe.children[3]).transitionDuration, property: getComputedStyle(probe.children[3]).transitionProperty, ease: getComputedStyle(probe.children[3]).transitionTimingFunction },
    sections: Array.from(document.querySelectorAll('[data-side="left"][data-ra-area] .sc-motion-panel-height')).map((el) => getComputedStyle(el).transitionDuration),
    ease: root.getPropertyValue('--motion-panel-ease').trim(),
    token: root.getPropertyValue('--motion-panel-duration').trim(),
    scroll: m.scrollBehavior(),
    setting: m.loadReadingAids().reduceMotion,
  };
});
// at rest the sidebar column carries no animation either way (its slide runs only while it opens: data-motion); the
// shared token is 300 ms with the motion on and 0 ms under the switch, and the Run panel's sections follow it
const moving = (s) => s.column && s.column.name === 'none' && s.spin.name !== 'none' && ms(s.spin.duration) >= 500 && s.spin.count === 'infinite' && s.pulse.count === 'infinite' && ms(s.transition) >= 100 && ms(s.token) === 300 && ms(s.height.duration) === 300 && s.height.property === 'height' && s.sections.length >= 2 && s.sections.every((d) => ms(d) === 300) && s.scroll === 'smooth' && !s.on;
const still = (s) => s.on && s.column && s.column.name === 'none' && ms(s.spin.duration) <= 0.01 && s.spin.count === '1' && s.pulse.count === '1' && ms(s.transition) <= 0.01 && ms(s.token) === 0 && ms(s.height.duration) === 0 && s.sections.every((d) => ms(d) === 0) && s.scroll === 'auto';
// the page sidebar's toggle (the rail's "Toggle Sidebar"), and what the row looks like two frames later: the column
// (sliding in?), the closing stand-in, where the content column and the status bar's place start, where the focus is
const snapshot = () => {
  const column = document.querySelector('[data-side="left"][data-ra-area]'); const ghost = document.querySelector('.sc-panel-ghost');
  const shell = document.querySelector('.sc-content-shell'); const bar = document.querySelector('[data-testid="status-bar-place"]');
  const cs = column && getComputedStyle(column); const gs = ghost && getComputedStyle(ghost); const active = document.activeElement;
  return {
    column: column ? { motion: column.getAttribute('data-motion'), name: cs.animationName, duration: cs.animationDuration, ease: cs.animationTimingFunction, willChange: cs.willChange, right: column.getBoundingClientRect().right, width: column.getBoundingClientRect().width } : null,
    ghost: ghost ? { width: ghost.getBoundingClientRect().width, duration: gs.transitionDuration, property: gs.transitionProperty, ease: gs.transitionTimingFunction, hidden: ghost.getAttribute('aria-hidden'), children: ghost.childElementCount } : null,
    shellLeft: shell ? shell.getBoundingClientRect().left : null, barLeft: bar ? bar.getBoundingClientRect().left : null,
    focus: active === document.body ? 'body' : (active && active.closest('.sc-panel-ghost, [data-state="closing"]') ? 'in a closing panel' : (active && active.closest('[data-side][data-ra-area]') ? 'in the sidebar' : 'elsewhere')),
    token: getComputedStyle(document.documentElement).getPropertyValue('--motion-panel-duration').trim(),
  };
};
const frames = (n = 2) => page.evaluate((n) => new Promise((resolve) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve()); step(); }), n);
const toggleButton = () => page.getByRole('button', { name: /Toggle Sidebar/i }).first();
const toggle = async () => { await domClick(toggleButton()); await frames(2); return page.evaluate(snapshot); };
const settled = async () => { await page.waitForFunction(() => !document.querySelector('.sc-panel-ghost, [data-motion]'), null, { timeout: 5000 }); await frames(2); return page.evaluate(snapshot); };

try {
  await page.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  await dismiss();
  await goTo('Tasks');
  let s = await state();
  check('by default (Follow system, the OS not asking): no switch on <html>; the shared panel token is 300 ms and the Run panel\'s sections (VerticalResizableDivider, here the sidebar\'s own) move their height by it; a spinner spins (infinite), a skeleton pulses, a colour transition lasts, scripts scroll smoothly', s.setting === 'system' && moving(s), JSON.stringify(s));
  check('...the Run panel\'s easing is the token\'s (the one its Tailwind transition had)', s.ease === 'cubic-bezier(0.4, 0, 0.2, 1)' && s.height.ease === 'cubic-bezier(0.4, 0, 0.2, 1)', JSON.stringify([s.ease, s.height]));

  // ---- the sidebar's motion: in place with its page, sliding when opened and closed beside it
  const arrived = await page.evaluate(snapshot);
  check('a sidebar that arrives with its page shows in place: no slide, no stand-in', arrived.column && arrived.column.motion === null && arrived.column.name === 'none' && !arrived.ghost, JSON.stringify(arrived));
  const openAt = arrived.shellLeft; const fullWidth = arrived.column.width;
  let t = await toggle();
  check('closing: the column is gone at once and an empty stand-in closes in its place over the token\'s 300 ms and easing (width), hidden from assistive technology; the content column and the status bar\'s place follow it', !t.column && t.ghost && ms(t.ghost.duration) === 300 && t.ghost.property === 'width' && t.ghost.ease === 'cubic-bezier(0.4, 0, 0.2, 1)' && t.ghost.hidden === 'true' && t.ghost.children === 0 && t.ghost.width > 0 && t.ghost.width <= fullWidth && t.shellLeft < openAt + 0.5 && Math.abs(t.shellLeft - t.barLeft) < 0.5, JSON.stringify(t));
  check('...the focus is not in the closing panel', t.focus !== 'in a closing panel' && t.focus !== 'in the sidebar', t.focus);
  let end = await settled();
  const closedAt = end.shellLeft;
  check('...closed: no column, no stand-in, the content column and the status bar start where the sidebar did', !end.column && !end.ghost && Math.abs(closedAt - (openAt - fullWidth)) < 1 && Math.abs(end.barLeft - closedAt) < 0.5, JSON.stringify(end));
  t = await toggle();
  check('opening: the column slides in (data-motion, the sc-panel-in-left keyframes, 300 ms, the token\'s easing) at its full width from the first frame, will-change only for the slide; the content column starts where the column ends', t.column && t.column.motion === 'in' && t.column.name === 'sc-panel-in-left' && ms(t.column.duration) === 300 && t.column.ease === 'cubic-bezier(0.4, 0, 0.2, 1)' && /margin-left/.test(t.column.willChange) && Math.abs(t.column.width - fullWidth) < 0.5 && t.column.right < openAt && Math.abs(t.shellLeft - t.column.right) < 0.5 && Math.abs(t.barLeft - t.shellLeft) < 0.5, JSON.stringify(t));
  end = await settled();
  check('...open: the column is where it was, no leftover of the slide (data-motion, will-change, the start variable)', end.column && end.column.motion === null && end.column.name === 'none' && end.column.willChange === 'auto' && Math.abs(end.shellLeft - openAt) < 0.5 && Math.abs(end.column.width - fullWidth) < 0.5 && (await page.evaluate(() => document.querySelector('[data-side="left"][data-ra-area]').style.getPropertyValue('--motion-panel-from'))) === '', JSON.stringify(end));
  // a quick toggle: close, open again while it closes (the column carries on from where the stand-in was), and the
  // other way round - each ends in the state asked for last
  await domClick(toggleButton()); await sleep(100);
  const mid = await page.evaluate(snapshot);
  t = await toggle();
  check('close, then open 100 ms later: the stand-in is taken over by the column, which slides on from about there (no jump back to the edge)', mid.ghost && !t.ghost && t.column && t.column.motion === 'in' && t.column.right > closedAt + 20 && t.column.right <= openAt + 0.5, JSON.stringify({ mid, t }));
  end = await settled();
  check('...and ends open', end.column && Math.abs(end.shellLeft - openAt) < 0.5 && !end.ghost, JSON.stringify(end));
  await domClick(toggleButton()); await sleep(80); await domClick(toggleButton()); await sleep(80); await domClick(toggleButton()); await sleep(80); await domClick(toggleButton());
  end = await settled();
  check('four toggles within 300 ms (close, open, close, open): open at the end, one column, no stand-in left', end.column && !end.ghost && Math.abs(end.shellLeft - openAt) < 0.5 && (await page.locator('[data-side="left"][data-ra-area]').count()) === 1, JSON.stringify(end));
  await domClick(toggleButton()); await sleep(80); await domClick(toggleButton()); await sleep(80); await domClick(toggleButton());
  end = await settled();
  check('three toggles (close, open, close): closed at the end', !end.column && !end.ghost && Math.abs(end.shellLeft - closedAt) < 0.5, JSON.stringify(end));
  await domClick(toggleButton()); await settled();
  // a panel on the right (AI Chat): the same, from the right edge
  await domClick(page.locator('[data-testid="rail-ai-chat"]')); await frames(2);
  const panel = await page.evaluate(() => { const el = document.querySelector('[data-testid="panel-ai-chat"]'); const cs = el && getComputedStyle(el); return el ? { side: el.getAttribute('data-side'), motion: el.getAttribute('data-motion'), name: cs.animationName, duration: cs.animationDuration } : null; });
  check('a panel opened from the rail (AI Chat) slides in from its own edge by the same token', panel && panel.motion === 'in' && panel.name === `sc-panel-in-${panel.side}` && ms(panel.duration) === 300, JSON.stringify(panel));
  await settled();
  await domClick(page.locator('[data-testid="rail-ai-chat"]')); await frames(2);
  const panelGhost = await page.evaluate(() => { const g = document.querySelector('.sc-panel-ghost'); return { ghost: g ? g.getAttribute('data-side') : null, panel: !!document.querySelector('[data-testid="panel-ai-chat"]') }; });
  check('...and closes behind a stand-in on that edge', panelGhost.ghost === (panel && panel.side) && !panelGhost.panel, JSON.stringify(panelGhost));
  await settled();
  // going to another page and back: the sidebars come with their pages, nothing slides
  await domClick(page.locator('nav.w-16 button[aria-label="Documents"]')); await frames(3);
  const onDocuments = await page.evaluate(snapshot);
  await goTo('Tasks');
  const back = await page.evaluate(snapshot);
  check('a page change slides nothing: the new page\'s sidebar is in place on its first frames, the old one leaves no stand-in', (!onDocuments.column || onDocuments.column.motion === null) && !onDocuments.ghost && back.column && back.column.motion === null && !back.ghost, JSON.stringify({ onDocuments, back }));

  // ---- On: everything ends at once
  await setAids({ reduceMotion: 'on' }); await sleep(300);
  s = await state();
  check('On: html.ra-reduce-motion; the column has no slide, the spinner and the skeleton stop (0.01 ms, one iteration), the transition ends at once, the panel token is 0 ms and the Run panel\'s sections move at once, scripts scroll without smoothing', still(s), JSON.stringify(s));
  t = await toggle();
  check('On: the sidebar closes at once - no stand-in, the content column already at the edge', !t.column && !t.ghost && Math.abs(t.shellLeft - closedAt) < 0.5 && Math.abs(t.barLeft - closedAt) < 0.5, JSON.stringify(t));
  t = await toggle();
  check('On: and opens at once - in place on the next frame, no slide', t.column && t.column.motion === null && t.column.name === 'none' && Math.abs(t.shellLeft - openAt) < 0.5 && !t.ghost, JSON.stringify(t));
  await zen(true); await sleep(300);
  await domClick(page.locator('[data-testid="zen-sidebar-button"]')); await sleep(300);
  s = await state();
  const overlayNow = () => page.evaluate(() => { const o = document.querySelector('[data-testid="zen-sidebar-overlay"]'); const c = document.querySelector('.sc-zen-side-overlay[data-state="closing"]'); return { open: o ? { left: o.getBoundingClientRect().left, duration: getComputedStyle(o).transitionDuration, property: getComputedStyle(o).transitionProperty } : null, closing: c ? { inert: c.inert, role: c.getAttribute('role'), id: c.id, hidden: c.getAttribute('aria-hidden'), focusInside: c.contains(document.activeElement) } : null }; });
  let o = await overlayNow();
  check('On, zen: the sidebar overlay opens without the slide (at the edge, no transition time)', s.overlay && s.overlay.name === 'none' && o.open && o.open.left === 0 && ms(o.open.duration) === 0, JSON.stringify(o));
  await page.keyboard.press('Escape'); await frames(2);
  o = await overlayNow();
  check('On, zen: Esc closes it at once - nothing left sliding out', !o.open && !o.closing, JSON.stringify(o));
  await zen(false); await sleep(300);

  // ---- Off: the motion stays even when the OS asks for less
  await setAids({ reduceMotion: 'off' }); await page.emulateMedia({ reducedMotion: 'reduce' }); await sleep(400);
  s = await state();
  check('Off with the OS asking for less motion: no switch, everything moves (the setting wins; no media query in the stylesheet)', moving(s), JSON.stringify(s));
  t = await toggle();
  check('Off with the OS asking: the sidebar still slides out (the stand-in, 300 ms)...', !t.column && t.ghost && ms(t.ghost.duration) === 300, JSON.stringify(t));
  await settled();
  t = await toggle();
  check('...and in (300 ms)', t.column && t.column.motion === 'in' && ms(t.column.duration) === 300, JSON.stringify(t));
  await settled();
  // zen with the motion on: the overlay slides in over the page and out again by the same token
  await zen(true); await sleep(300);
  await domClick(page.locator('[data-testid="zen-sidebar-button"]')); await frames(2);
  o = await overlayNow();
  check('Off, zen: the sidebar overlay slides in from the left edge (a transform, 300 ms)', o.open && o.open.left < 0 && ms(o.open.duration) === 300 && o.open.property === 'transform', JSON.stringify(o));
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid="zen-sidebar-overlay"]'); return el && el.getBoundingClientRect().left === 0; }, null, { timeout: 5000 });
  const insideBefore = await page.evaluate(() => document.querySelector('[data-testid="zen-sidebar-overlay"]').contains(document.activeElement));
  await page.keyboard.press('Escape'); await frames(2);
  o = await overlayNow();
  const focusAfterEsc = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'));
  check('...Esc: it slides out as no dialog any more (inert, hidden, without its role and id), and the focus is on the tab, not in it', insideBefore && !o.open && o.closing && o.closing.inert === true && o.closing.role === null && o.closing.id === '' && o.closing.hidden === 'true' && !o.closing.focusInside && focusAfterEsc === 'zen-sidebar-button', JSON.stringify({ o, focusAfterEsc }));
  await sleep(150);   // (well into the slide: a turn-round takes as long as the way it has gone)
  await domClick(page.locator('[data-testid="zen-sidebar-button"]')); await frames(2);
  o = await overlayNow();
  check('...opened again while it slides out: the same panel turns round (a dialog again, not at the edge yet)', o.open && !o.closing && o.open.left < 0 && o.open.left > -400, JSON.stringify(o));
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid="zen-sidebar-overlay"]'); return el && el.getBoundingClientRect().left === 0; }, null, { timeout: 5000 });
  await page.mouse.click(1000, 500);
  await page.waitForFunction(() => !document.querySelector('.sc-zen-side-overlay'), null, { timeout: 5000 });
  check('...a click outside closes it, and it is gone when the slide has ended', (await page.locator('.sc-zen-side-overlay').count()) === 0);
  await zen(false); await sleep(300);

  // ---- Follow system: the OS decides, live
  await setAids({ reduceMotion: 'system' }); await sleep(400);
  s = await state();
  check('Follow system with the OS asking: the switch is on, everything ends at once', still(s), JSON.stringify(s));
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await sleep(400);
  s = await state();
  check('...the OS stops asking: the switch goes, the motion is back - live, no reload (the media query\'s change event)', moving(s), JSON.stringify(s));
  await page.emulateMedia({ reducedMotion: 'reduce' }); await sleep(400);
  s = await state();
  check('...and asks again: reduced again', still(s), JSON.stringify(s));
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await sleep(300);

  // ---- the Calm profile reduces motion; Default puts it back to Follow system
  await page.evaluate(async () => { const m = await import('/src/utils/readingAidProfiles.js'); m.applyProfile('calm'); }); await sleep(400);
  s = await state();
  check('the Calm profile: motion reduced (On) with its 60 % saturation and hidden images', s.setting === 'on' && still(s), JSON.stringify(s));
  await page.evaluate(async () => { const m = await import('/src/utils/readingAidProfiles.js'); m.applyProfile('default'); }); await sleep(400);
  s = await state();
  check('the Default profile: back to Follow system, the motion back', s.setting === 'system' && moving(s), JSON.stringify(s));

  // ---- the Settings control
  await page.locator('[data-testid="sidebar-brand-mark"]').click(); await page.locator('[data-testid="settings-modal"]').waitFor({ timeout: 15000 });
  await page.locator('[data-testid="settings-modal"] .sc-rail-tab', { hasText: 'Accessibility' }).click(); await sleep(300);
  const seg = page.locator('[data-testid="ra-reduce-motion"]');
  const labels = await seg.locator('button').allTextContents();
  const pressed = async () => seg.locator('button[aria-pressed="true"]').textContent();
  check('Settings > Accessibility > Everywhere: Reduce motion offers Follow system / On / Off, Follow system pressed', labels.join() === 'Follow system,On,Off' && (await pressed()) === 'Follow system', labels.join());
  const group = await page.evaluate(() => { const seg = document.querySelector('[data-testid="ra-reduce-motion"]'); const grp = seg && seg.closest('[data-testid^="ra-group-"]'); return grp ? grp.getAttribute('data-testid') : null; });
  check('...in the Everywhere group', group === 'ra-group-app', String(group));
  await seg.locator('button', { hasText: 'On' }).click(); await sleep(400);
  s = await state();
  check('pressing On: the switch is on at once, the dialog\'s own transitions included', (await pressed()) === 'On' && still(s), JSON.stringify(s));
  await seg.locator('button', { hasText: 'Off' }).click(); await sleep(400);
  s = await state();
  check('pressing Off: the motion is back', (await pressed()) === 'Off' && moving(s), JSON.stringify(s));
  await seg.locator('button', { hasText: 'Follow system' }).click(); await sleep(300);
  await page.keyboard.press('Escape'); await sleep(300);

  // ---- the shortcut (unbound by default): bound to Mod+Alt+M it flips what is in effect
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const rowsBefore = await page.evaluate(async () => { const m = await import('/src/shortcuts/registry.js'); const a = m.ACTIONS.find((x) => x.id === 'reading.reduceMotion'); return a && m.defaultChord(a, 'mac') === null && m.defaultChord(a, 'other') === null; });
  check('the Reading shortcut "Reduce motion" has no default chord', rowsBefore === true);
  await page.evaluate(async () => { const m = await import('/src/shortcuts/store.js'); m.setOverrides({ ...m.getOverrides(), 'reading.reduceMotion': 'Mod+Alt+KeyM' }); });
  await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
  await page.keyboard.press(`${mod}+Alt+KeyM`); await sleep(400);
  s = await state();
  const first = s.setting;
  await page.keyboard.press(`${mod}+Alt+KeyM`); await sleep(400);
  const second = (await state()).setting;
  check('bound to Mod+Alt+M: the first press turns it On (Follow system with the OS not asking was off), the second Off', first === 'on' && second === 'off', JSON.stringify({ first, second }));
  await page.evaluate(async () => { const m = await import('/src/shortcuts/store.js'); const o = { ...m.getOverrides() }; delete o['reading.reduceMotion']; m.setOverrides(o); });
  await setAids({ reduceMotion: 'system' });

  // ---- a second context: the OS asking from the start, the default setting - reduced from the first paint
  const ctx2 = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  await ctx2.addInitScript(() => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'dark'); } catch { /* storage */ } });
  await ctx2.route('**/api/**', (r) => r.fulfill({ status: 404, json: {} })); await ctx2.route('**/socket.io/**', (r) => r.abort());
  const p2 = await ctx2.newPage(); await p2.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
  const fromStart = await p2.evaluate(() => ({ on: document.documentElement.classList.contains('ra-reduce-motion'), token: getComputedStyle(document.documentElement).getPropertyValue('--motion-panel-duration').trim() }));
  check('a fresh window with the OS asking for less motion (Follow system): the switch is on from the start, the panel token 0 ms', fromStart.on && ms(fromStart.token) === 0, JSON.stringify(fromStart));
  await ctx2.close();

  // ---- every surface that opens, closes or changes its size, watched (2026-12-22: the audit of the sidebars, panels
  // and overlays). Not the stylesheet's promise but what the page does: on every frame for 450 ms after the action,
  // every animation the document runs (CSS transitions, CSS animations, script ones: document.getAnimations()), the
  // boxes of the surface and of what sits beside it, and every element whose inline style a script writes frame after
  // frame. "Still": no animation longer than 1 ms, no box seen at more than its start and its end (and one frame of
  // layout between them), no style written on four frames or more. On and Follow system with the OS asking must be
  // still everywhere; Follow system with the OS not asking is the control - the same steps move there, so a "still"
  // above is the switch's doing and not a step that did nothing.
  const WATCHER = `(() => {
    const desc = (el) => { if (!el) return '?'; const t = el.getAttribute && (el.getAttribute('data-testid') || ''); const c = typeof el.className === 'string' ? el.className.split(/\\s+/).filter((x) => /^sc-|^animate-|^transition/.test(x)).slice(0, 3).join('.') : ''; return el.tagName.toLowerCase() + (t ? '[' + t + ']' : '') + (c ? '.' + c : ''); };
    let run = null;
    window.__motionWatch = {
      start(selectors) {
        const rec = { anims: {}, boxes: {}, styled: new Map(), frames: 0, on: true };
        for (const sel of selectors) rec.boxes[sel] = [];
        rec.mo = new MutationObserver((list) => { for (const m of list) { let set = rec.styled.get(m.target); if (!set) rec.styled.set(m.target, set = new Set()); set.add(rec.frames); } });
        rec.mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'], subtree: true });
        const step = () => {
          if (!rec.on) return;
          rec.frames++;
          for (const a of document.getAnimations()) {
            const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : {};
            const d = Number(t.duration) || 0;
            if (d > 1) rec.anims[a.constructor.name + ':' + (a.animationName || a.transitionProperty || a.id || '') + '@' + desc(a.effect && a.effect.target)] = Math.round(d);
          }
          for (const sel of selectors) {
            const el = document.querySelector(sel); let v = 'none';
            if (el) { const r = el.getBoundingClientRect(); v = [r.left, r.top, r.width, r.height].map((n) => Math.round(n)).join(','); }
            const seen = rec.boxes[sel]; if (seen[seen.length - 1] !== v) seen.push(v);
          }
          requestAnimationFrame(step);
        };
        run = rec; requestAnimationFrame(step);
      },
      stop() {
        const rec = run; rec.on = false; rec.mo.disconnect();
        const out = Object.entries(rec.anims).map(([k, d]) => k + ' ' + d + 'ms');
        for (const [sel, seen] of Object.entries(rec.boxes)) if (seen.length > 3) out.push(sel + ': ' + seen.length + ' boxes');
        for (const [el, set] of rec.styled) if (set.size >= 4) out.push('style written on ' + set.size + ' frames: ' + desc(el));
        return out;
      },
    };
  })();`;
  const openWatched = async ({ setting, os, phone = false, query = '' }) => {
    const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone, reducedMotion: os, colorScheme: 'dark' });
    await ctx.addInitScript((setting) => { try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', 'dark'); if (!sessionStorage.getItem('rm-seeded')) { sessionStorage.setItem('rm-seeded', '1'); if (setting === 'system') localStorage.removeItem('documentsReadingAids'); else localStorage.setItem('documentsReadingAids', JSON.stringify({ reduceMotion: setting })); } } catch { /* storage */ } }, setting);
    await ctx.addInitScript(WATCHER);
    await ctx.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
    await ctx.route('**/socket.io/**', (r) => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { const m = String(e.message || e); if (!/Failed to fetch|\/api\/|ResizeObserver/.test(m)) errors.push(m); });
    await p.goto(URL_ + query, { waitUntil: 'load' }); await sleep(1500);
    const got = async () => { for (let i = 0; i < 6; i++) { const b = p.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(250); } };
    await got();
    return { ctx, p, got };
  };
  const SURFACES = [];   // (the names, in the order walked: the same list in every state)
  // one walk over the desktop's surfaces; resolves to { name: what moved (a list; empty = still) | 'not there' }
  const walkDesktop = async ({ setting, os }) => {
    const { ctx, p, got } = await openWatched({ setting, os });
    const out = {};
    const click = (sel) => p.locator(sel).first().evaluate((el) => el.click());
    const has = async (sel) => (await p.locator(sel).count()) > 0;
    const step = async (name, selectors, act, there = null) => {
      if (!SURFACES.includes(name)) SURFACES.push(name);
      try {
        await p.evaluate((sels) => window.__motionWatch.start(sels), selectors);
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await act(); await sleep(450);
        const moved = await p.evaluate(() => window.__motionWatch.stop());
        out[name] = there && !(await there()) ? 'not there' : moved;
      } catch (e) { out[name] = `not there (${String(e.message).split('\n')[0].slice(0, 120)})`; }
    };
    const ROW = ['.sc-content-shell', '.sc-panel-ghost', '[data-side="left"][data-ra-area]', '[data-side="right"][data-ra-area]'];
    const column = '[data-side="left"][data-ra-area]';
    const toggleSidebar = () => p.getByRole('button', { name: /Toggle Sidebar/i }).first().evaluate((el) => el.click());
    const rail = async (label) => { await click(`nav.w-16 button[aria-label="${label}"]`); await p.mouse.move(700, 450); await sleep(700); };
    // the page sidebars: every page of the rail
    for (const label of ['Documents', 'Calendars', 'Kanban', 'Tasks', 'Workflow Builder', 'Diagnostics', 'JQL Search', 'Tools']) {
      await rail(label);
      await step(`${label}: the sidebar closes`, ROW, toggleSidebar, async () => !(await has(column)));
      await step(`${label}: the sidebar opens`, ROW, toggleSidebar, () => has(column));
    }
    // a sidebar's sections (VerticalResizableDivider: the Tasks page's Filters)
    await rail('Tasks');
    const filters = p.locator(`${column} button`, { hasText: /^Filters$/ });
    await step('Tasks: a sidebar section collapses', ['.sc-motion-panel-height'], () => filters.first().evaluate((el) => el.click()));
    await step('Tasks: a sidebar section opens', ['.sc-motion-panel-height'], () => filters.first().evaluate((el) => el.click()));
    // the panels of the rail
    for (const id of ['ai-chat', 'quick-notes', 'team-chat', 'notifications']) {
      const before = await p.locator('[data-side][data-ra-area]').count();
      await step(`the ${id} panel opens`, ROW, () => click(`[data-testid="rail-${id}"]`), async () => (await p.locator('[data-side][data-ra-area]').count()) === before + 1);
      await step(`the ${id} panel closes`, ROW, () => click(`[data-testid="rail-${id}"]`), async () => (await p.locator('[data-side][data-ra-area]').count()) === before);
    }
    // the settings dialog
    const modal = '[data-testid="settings-modal"]';
    await step('Settings: the dialog opens', [modal], () => click('[data-testid="sidebar-brand-mark"]'), () => has(modal));
    await step('Settings: another tab', [modal], () => p.locator(`${modal} .sc-rail-tab`, { hasText: 'Accessibility' }).first().evaluate((el) => el.click()), () => has('[data-testid="ra-reduce-motion"]'));
    await step('Settings: the dialog closes', [modal], () => p.keyboard.press('Escape'), async () => !(await has(modal)));
    // Documents with two invented documents: the side preview, the Run panel (a stand-in bridge: nothing runs)
    await p.evaluate(async () => {
      const { db } = await import('/src/db/database.js');
      await db.documents.clear(); const tabs = [];
      for (const k of ['Alpha', 'Bravo']) { const id = await db.documents.add({ title: `${k} notes`, content: `# ${k}\n\nInvented text.\n`, category: 'General', stableId: `sid-rm-${k}`, createdAt: new Date(), updatedAt: new Date() }); tabs.push({ id, title: `${k} notes`, category: 'General', inCloud: false }); }
      localStorage.setItem('documentOpenTabs', JSON.stringify(tabs)); localStorage.setItem('currentDocumentId', JSON.stringify(tabs[0].id)); localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
    });
    await p.reload({ waitUntil: 'load' }); await sleep(2000); await got();
    await rail('Documents');
    const DOC = ['[data-testid="documents-pane-left"]', '[data-testid="documents-pane-right"]', '[data-testid="side-preview"]', '[data-testid="run-panel"]', '.sc-run-layout .sc-motion-panel-height'];
    await p.locator('[data-testid="documents-pane-left"] [data-testid="document-tab"]').first().click({ button: 'right', position: { x: 24, y: 12 } }).catch(() => {}); await sleep(300);
    await step('Documents: the side preview opens', DOC, () => click('[data-testid="tab-preview-other-pane"]'), () => has('[data-testid="side-preview"]'));
    await step('Documents: the side preview closes', DOC, async () => { const tab = p.locator('[data-testid="document-tab"][data-preview-of]').first(); await tab.hover(); await tab.locator('button').last().evaluate((el) => el.click()); }, async () => !(await has('[data-testid="side-preview"]')));
    await p.mouse.move(700, 450);
    await p.evaluate(async () => {
      const { installServerBridge } = await import('/src/transport/hostBridge.js');
      const ok = async () => ({ ok: true, runs: [], terminals: [], interpreters: [] }); const off = () => () => {};
      installServerBridge({ fsLibrary: undefined, terminal: null, session: null, run: new Proxy({ onEvent: off, onStateChanged: off, status: ok, runs: ok }, { get: (t, k) => (k === 'then' ? undefined : t[k] || ok) }) });
      (await import('/src/utils/runPanel.js')).setRunPanelOpen(false);
    });
    await rail('Tasks'); await rail('Documents'); await sleep(500);
    const runPanel = (on) => p.evaluate(async (on) => { (await import('/src/utils/runPanel.js')).setRunPanelOpen(on); }, on);
    await step('Documents: the Run panel opens', DOC, () => runPanel(true), () => has('[data-testid="run-panel-layout"][data-run-panel="open"]'));
    await step('Documents: the Run panel closes', DOC, () => runPanel(false), () => has('[data-testid="run-panel-layout"][data-run-panel="closed"]'));
    // zen: the two overlays and the edge tab
    const zenTo = (on) => p.evaluate(async (on) => { (await import('/src/utils/readingAids.js')).zenMode.set(on); }, on);
    const overlaySel = '.sc-zen-side-overlay';
    await step('zen: entered', ROW, () => zenTo(true), () => has('[data-testid="zen-sidebar-button"]'));
    await step('zen: the sidebar overlay opens', [overlaySel], () => click('[data-testid="zen-sidebar-button"]'), () => has('[data-testid="zen-sidebar-overlay"]'));
    await step('zen: the sidebar overlay closes', [overlaySel], () => p.keyboard.press('Escape'), async () => !(await has('[data-testid="zen-sidebar-overlay"]')));
    await step('zen: the Navigation overlay opens', [overlaySel], () => click('[data-testid="zen-panels-button"]'), () => has('[data-testid="zen-go-to-overlay"]'));
    await step('zen: the Navigation overlay closes', [overlaySel], () => p.keyboard.press('Escape'), async () => !(await has('[data-testid="zen-go-to-overlay"]')));
    await step('zen: the edge tab under the pointer', ['.sc-zen-tab'], async () => { const b = await p.locator('[data-testid="zen-sidebar-button"]').boundingBox(); await p.mouse.move(b.x + 2, b.y + 10); });
    await p.mouse.move(700, 450);
    await step('zen: left', ROW, () => zenTo(false), async () => !(await has('[data-testid="zen-sidebar-button"]')));
    await ctx.close();
    return out;
  };
  // the phone layout: the page's drawer, the More sheet
  const walkPhone = async ({ setting, os }) => {
    const { ctx, p } = await openWatched({ setting, os, phone: true });
    const out = {};
    const click = (sel) => p.locator(sel).first().evaluate((el) => el.click());
    const has = async (sel) => (await p.locator(sel).count()) > 0;
    const step = async (name, selectors, act, there) => {
      if (!SURFACES.includes(name)) SURFACES.push(name);
      try {
        await p.evaluate((sels) => window.__motionWatch.start(sels), selectors);
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await act(); await sleep(450);
        const moved = await p.evaluate(() => window.__motionWatch.stop());
        out[name] = (await there()) ? moved : 'not there';
      } catch (e) { out[name] = `not there (${String(e.message).split('\n')[0].slice(0, 120)})`; }
    };
    const drawer = '[data-testid="mobile-drawer"]'; const sheet = '[data-testid="mobile-more-sheet"]';
    await step('phone: the drawer opens', [`${drawer} aside`], () => click('[data-testid="mobile-open-sidebar"]'), () => has(drawer));
    await step('phone: the drawer closes', [`${drawer} aside`], () => click('[data-testid="mobile-drawer-scrim"]'), async () => !(await has(drawer)));
    await step('phone: the More sheet opens', [sheet], () => click('[data-testid="mobile-nav-more"]'), () => has(sheet));
    await step('phone: the More sheet closes', [sheet], () => click('[data-testid="mobile-more-backdrop"]'), async () => !(await has(sheet)));
    await ctx.close();
    return out;
  };
  const stillEverywhere = (walk) => SURFACES.filter((name) => name in walk).every((name) => Array.isArray(walk[name]) && walk[name].length === 0);
  const notStill = (walk) => JSON.stringify(Object.fromEntries(Object.entries(walk).filter(([, v]) => !(Array.isArray(v) && v.length === 0))));
  const control = { ...(await walkDesktop({ setting: 'system', os: 'no-preference' })), ...(await walkPhone({ setting: 'system', os: 'no-preference' })) };
  // what moves with the motion on - the surfaces the app animates; the others change in place by design (a page's
  // drawer and the More sheet on a phone, the dialogs, the side preview, entering and leaving zen)
  const MOVING = SURFACES.filter((name) => /sidebar (closes|opens)$|sidebar section|panel (opens|closes)$|overlay (opens|closes)$|edge tab/.test(name));
  check(`the control (Follow system, the OS not asking): every surface is there (${SURFACES.length} steps), and the ones the app animates move - the eight pages' sidebars, a sidebar's section, the four panels of the rail, the Run panel, the two zen overlays and the edge tab (${MOVING.length})`,
    SURFACES.length >= 40 && MOVING.length >= 33 && SURFACES.every((name) => Array.isArray(control[name])) && MOVING.every((name) => control[name].length > 0), JSON.stringify(Object.fromEntries(Object.entries(control).filter(([name, v]) => !Array.isArray(v) || (MOVING.includes(name) && v.length === 0)))));
  check('...by the shared tokens only: a sidebar and a panel by the column\'s keyframes and its stand-in, a section and the Run panel by the height transition, an overlay by its transform - 300 ms each, no script writing styles frame by frame',
    MOVING.filter((name) => !/edge tab/.test(name)).every((name) => control[name].some((m) => /^CSSAnimation:sc-panel-in-(left|right)@.* 300ms$|^CSSTransition:width@div\.sc-panel-ghost 300ms$|^CSSTransition:height@div\.sc-motion-panel-height 300ms$|^CSSTransition:transform@.*sc-zen-side-overlay 300ms$/.test(m)) && !control[name].some((m) => /^style written/.test(m))), JSON.stringify(Object.fromEntries(MOVING.map((name) => [name, control[name]]))).slice(0, 1500));
  for (const [title, state] of [['On', { setting: 'on', os: 'no-preference' }], ['Follow system with the OS asking for less', { setting: 'system', os: 'reduce' }]]) {
    const walk = { ...(await walkDesktop(state)), ...(await walkPhone(state)) };
    check(`${title}: nothing moves on any of them - no animation, no box in between, no style written frame by frame; every step still did what it does (the surface is there, or gone, at once)`, SURFACES.every((name) => name in walk) && stillEverywhere(walk), notStill(walk).slice(0, 1500));
  }
  const offWalk = await walkPhone({ setting: 'off', os: 'reduce' });
  check('Off with the OS asking, the phone layout: the drawer and the More sheet are there and change in place, as with the motion on (they have none)', stillEverywhere(offWalk) && Object.keys(offWalk).length === 4, notStill(offWalk));

  // ---- the standalone windows (?standalone=<page>: the desktop app's page windows, which have no shell): each carries
  // the switch on its own <html> (App.jsx's frame), so the same rules hold there
  const windowState = (p) => p.evaluate(() => {
    const probe = document.createElement('div'); probe.style.cssText = 'position:fixed;left:-9999px;top:0';
    probe.innerHTML = '<span class="animate-spin inline-block">s</span><button type="button" class="transition-colors">t</button><div class="sc-motion-panel-height">h</div>'; document.body.appendChild(probe);
    const time = (v) => (/ms$/.test(v) ? parseFloat(v) : parseFloat(v) * 1000);
    const r = { on: document.documentElement.classList.contains('ra-reduce-motion'), app: document.documentElement.classList.contains('ra-app'), token: time(getComputedStyle(document.documentElement).getPropertyValue('--motion-panel-duration').trim()), spin: time(getComputedStyle(probe.children[0]).animationDuration), transition: time(getComputedStyle(probe.children[1]).transitionDuration), height: time(getComputedStyle(probe.children[2]).transitionDuration) };
    probe.remove(); return r;
  });
  const windowStill = (w) => w.on && w.app && w.token === 0 && w.spin <= 0.01 && w.transition === 0 && w.height === 0;
  const windowMoving = (w) => !w.on && w.app && w.token === 300 && w.spin >= 500 && w.transition >= 100 && w.height === 300;
  const WINDOWS = ['tools', 'diagnostics', 'search', 'ai-chat', 'calendars', 'kanban', 'workflow', 'tasks'];
  const windows = {};
  for (const [id, state] of [['on', { setting: 'on', os: 'no-preference' }], ['system+reduce', { setting: 'system', os: 'reduce' }], ['system', { setting: 'system', os: 'no-preference' }], ['off+reduce', { setting: 'off', os: 'reduce' }]]) {
    windows[id] = {};
    for (const mode of WINDOWS) { const { ctx, p } = await openWatched({ ...state, query: `?standalone=${mode}` }); await sleep(800); windows[id][mode] = await windowState(p); await ctx.close(); }
  }
  check('the standalone windows (Tools, Diagnostics, JQL Search, AI Chat, Calendars, Kanban, Workflow, Tasks), On: each carries the switch - the panel token 0 ms, a spinner, a colour transition and a section\'s height at once', WINDOWS.every((m) => windowStill(windows.on[m])), JSON.stringify(windows.on));
  check('...Follow system with the OS asking: the same, in every one', WINDOWS.every((m) => windowStill(windows['system+reduce'][m])), JSON.stringify(windows['system+reduce']));
  check('...Follow system with the OS not asking, and Off with the OS asking: the motion, in every one (300 ms)', WINDOWS.every((m) => windowMoving(windows.system[m]) && windowMoving(windows['off+reduce'][m])), JSON.stringify([windows.system, windows['off+reduce']]));
  {
    // a standalone Tasks window: its sidebar's section, watched; and the setting changed in the MAIN window reaches it
    const { ctx, p } = await openWatched({ setting: 'on', os: 'no-preference', query: '?standalone=tasks' });
    const collapse = async () => {
      await p.evaluate(() => window.__motionWatch.start(['.sc-motion-panel-height']));
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await p.locator('[data-side="left"] button', { hasText: /^Filters$/ }).first().evaluate((el) => el.click()); await sleep(450);
      return p.evaluate(() => window.__motionWatch.stop());
    };
    const heights = () => p.evaluate(() => Array.from(document.querySelectorAll('.sc-motion-panel-height')).map((el) => Math.round(el.getBoundingClientRect().height)));
    const h0 = await heights(); const stillSection = await collapse(); const h1 = await heights();
    check('a standalone Tasks window, On: its sidebar\'s section collapses at once (watched: nothing in between)', stillSection.length === 0 && h0.length === 2 && h1.join() !== h0.join(), JSON.stringify({ stillSection, h0, h1 }));
    const main = await ctx.newPage(); await main.goto(URL_, { waitUntil: 'load' }); await sleep(1500);
    const say = (value) => main.evaluate(async (value) => { (await import('/src/utils/readingAids.js')).saveReadingAids({ reduceMotion: value }); }, value);
    const seen = [];
    await say('off'); await sleep(500); seen.push((await windowState(p)).on);
    const movingSection = await collapse();
    await say('on'); await sleep(500); seen.push((await windowState(p)).on);
    await say('system'); await sleep(500); seen.push((await windowState(p)).on);
    await p.emulateMedia({ reducedMotion: 'reduce' }); await sleep(500); seen.push((await windowState(p)).on);
    check('...the setting changed in the main window reaches the open standalone window, live (the storage event): Off - the section moves by the token; On - reduced; Follow system - the motion back, and reduced when the OS asks', seen.join() === 'false,true,false,true' && movingSection.some((m) => /^CSSTransition:height@div\.sc-motion-panel-height 300ms$/.test(m)), JSON.stringify({ seen, movingSection }));
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('the run completed', false, e && e.stack ? e.stack.split('\n').slice(0, 14).join(' ') : String(e));
} finally {
  await stop();
}
console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
