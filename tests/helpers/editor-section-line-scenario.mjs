/**
 * The editor's "current section" line (src/components/features/documents/SectionLine.jsx,
 * codemirror/sectionPath.js), as steps on a Playwright Page: shared by
 * tests/editor-section-line-live.test.mjs (Chromium, WebKit) and
 * tests/editor-section-line-electron.test.mjs (the desktop app). Synthetic documents only.
 */
import { seed, sleep } from './tab-side-preview-scenario.mjs';

export { sleep };

const para = (tag, n = 34) => Array.from({ length: n }, (_, i) => `${tag} paragraph ${i + 1}: alpha bravo charlie delta echo foxtrot golf hotel india.`).join('\n\n');
const LONG_ONE = 'Operations handbook for the quarterly platform upgrade across every staging and production environment we run';
const LONG_TWO = 'Preparation steps that have to be completed by the on-call engineer before the maintenance window opens';
const LONG_THREE = 'Verification of every service endpoint after the rollout has finished and the traffic has been restored';
export const HEADINGS = { day: 'Day 3 - Build a Docker Image', steps: 'Steps', run: 'Run', verify: 'Verify', notes: 'Notes', second: 'Second day', markup: 'Using kubectl and bold link', long: [LONG_ONE, LONG_TWO, LONG_THREE] };
export const CONTENT = [
  '---', 'title: Front matter title', 'tags: demo', '---', '',
  para('MARKINTRO', 12), '',
  `# ${HEADINGS.day}`, '', para('MARKDAY'), '',
  `## ${HEADINGS.steps}`, '', para('MARKSTEPS'), '',
  `### ${HEADINGS.run}`, '', para('MARKRUN', 6), '',
  '```bash', '# comment one in bash', '## not a heading either', 'docker build -t example/app:1 .   # MARKCODE',
  ...Array.from({ length: 45 }, (_, i) => `echo "step ${i + 1}"   # a comment at the end of line ${i + 1}`), '# the last comment', '```', '',
  para('MARKAFTERCODE', 8), '',
  `### ${HEADINGS.verify}`, '', para('MARKVERIFY'), '',
  `## ${HEADINGS.notes}`, '', para('MARKNOTES'), '',
  HEADINGS.second, '==========', '', para('MARKSECOND'), '',
  '## Using `kubectl` and **bold** [link](https://docs.example.com/page)', '', para('MARKMARKUP'), '',
  `# ${LONG_ONE}`, '', para('MARKLONGONE', 6), '', `## ${LONG_TWO}`, '', para('MARKLONGTWO', 6), '', `### ${LONG_THREE}`, '', para('MARKLONGTHREE', 40), '',
].join('\n');
export const DOCS = [
  { key: 'guide', title: 'Section guide', content: CONTENT },
  { key: 'plain', title: 'No headings', content: `${para('MARKPLAIN', 60)}\n\n\`\`\`bash\n# only a comment\n\`\`\`\n` },
];

const LINE = '[data-testid="editor-section-line"]';
/** The line as it is: null when not shown; else its segments, tooltip, geometry and what is around it. */
export const line = (page) => page.evaluate((sel) => {
  const pane = document.querySelector('[data-testid="documents-pane-left"]') || document;
  const cm = pane.querySelector('.sc-editor-cm');
  const scroller = cm ? cm.querySelector('.cm-scroller') : null;
  const content = cm ? cm.querySelector('.cm-content') : null;
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10, left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height * 10) / 10 }; };
  const nav = pane.querySelector(sel);
  const toolbar = pane.querySelector('[data-testid="editor-toolbar"]');
  const banners = Array.from(pane.querySelectorAll('[data-testid^="document-"][data-testid$="-banner"]')).filter((b) => b.offsetParent !== null);
  const base = {
    scroller: rect(scroller), scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
    // where the text starts, whatever the scroll: it must not move when the line appears
    contentOrigin: content && scroller ? Math.round((content.getBoundingClientRect().top + scroller.scrollTop) * 10) / 10 : null,
    toolbar: rect(toolbar), banners: banners.map((b) => ({ id: b.getAttribute('data-testid'), ...rect(b) })),
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
  };
  if (!nav) return { shown: false, chain: [], ...base };
  const buttons = Array.from(nav.querySelectorAll('[data-testid="editor-section-segment"]'));
  return {
    shown: true, ...base,
    chain: buttons.map((b) => b.textContent.trim()),
    titles: buttons.map((b) => b.getAttribute('title')),
    labels: buttons.map((b) => b.getAttribute('aria-label')),
    truncated: buttons.map((b) => b.scrollWidth > b.clientWidth + 1),
    title: nav.getAttribute('title'), ariaLabel: nav.getAttribute('aria-label'), ariaLive: nav.getAttribute('aria-live'), role: nav.tagName,
    nav: rect(nav), navOverflows: nav.scrollWidth > nav.clientWidth + 1, oneLine: buttons.every((b) => Math.abs(b.getBoundingClientRect().top - buttons[0].getBoundingClientRect().top) < 2),
    fontSize: parseFloat(getComputedStyle(nav).fontSize), background: getComputedStyle(nav).backgroundColor, position: getComputedStyle(nav).position,
  };
}, LINE);
const waitLine = async (page, test, timeoutMs = 4000) => { const deadline = Date.now() + timeoutMs; let l = await line(page); while (!test(l) && Date.now() < deadline) { await sleep(80); l = await line(page); } return l; };

/** Scroll the editor so that the line holding `marker` is the first line under the section line (or `extra` px further). */
export const scrollToMarker = (page, marker, extra = 0) => page.evaluate(([m, px]) => {
  const pane = document.querySelector('[data-testid="documents-pane-left"]') || document;
  const s = pane.querySelector('.sc-editor-cm').editorSurface;
  const at = s.value.indexOf(m);
  if (at < 0) return false;
  const block = s.view.lineBlockAt(at);
  s.view.scrollDOM.scrollTop = Math.max(0, block.top + s.view.documentPadding.top - s.sectionLineHeight() + px);
  return true;
}, [marker, extra]);
const scrollTop = (page, y) => page.evaluate((top) => { const pane = document.querySelector('[data-testid="documents-pane-left"]') || document; pane.querySelector('.sc-editor-cm .cm-scroller').scrollTop = top; }, y);
// where the line holding `marker` is on screen, relative to the scroller's top
const markerOffset = (page, marker) => page.evaluate((m) => { const pane = document.querySelector('[data-testid="documents-pane-left"]') || document; const s = pane.querySelector('.sc-editor-cm').editorSurface; const at = s.value.indexOf(m); const c = s.view.coordsAtPos(at); return c ? Math.round((c.top - s.view.scrollDOM.getBoundingClientRect().top) * 10) / 10 : null; }, marker);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** After a load: the editor is there and the first-run "What's New" window, when it comes up, is closed. */
export async function settled(page, ms = 2500) {
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 15000 });
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const b = page.getByRole('button', { name: /^Got it!$/ });
    if (await b.count()) { await b.first().click().catch(() => {}); await sleep(300); break; }
    await sleep(250);
  }
  await sleep(Math.max(0, deadline - Date.now()));
}

export async function openGuide(page, options = {}) {
  const ids = await seed(page, { docs: DOCS, storage: { innerSidebarVisible: 'false', ...(options.storage || {}) } });
  await page.waitForSelector('.sc-editor-cm .cm-content', { timeout: 15000 });
  await sleep(500);
  return ids;
}

/** The whole behaviour on a desktop-width window. */
export async function runScenario(tag, page, check) {
  const H = HEADINGS;
  // ---- hidden above the first heading; the front matter is not a heading
  let l = await waitLine(page, (x) => x.scroller !== null);
  check(`${tag}: at the top of the document no section line is shown`, !l.shown && l.scrollTop === 0, JSON.stringify({ shown: l.shown, chain: l.chain }));
  const atRest = l;
  await scrollToMarker(page, 'MARKINTRO paragraph 6');
  l = await waitLine(page, (x) => x.scrollTop > 50);
  check(`${tag}: scrolled into the text before the first heading (past the front matter) it is still hidden: the front matter's last line is not read as a heading`, !l.shown && l.scrollTop > 50, JSON.stringify({ shown: l.shown, chain: l.chain, scrollTop: l.scrollTop }));

  // ---- each section shows its chain
  const expectChain = async (marker, chain, what) => {
    await scrollToMarker(page, marker);
    const got = await waitLine(page, (x) => x.shown && same(x.chain, chain));
    check(`${tag}: ${what}: ${chain.join(' > ')}`, got.shown && same(got.chain, chain), JSON.stringify(got.chain));
    return got;
  };
  l = await expectChain('MARKDAY paragraph 8', [H.day], 'in the first section the line shows its heading');
  const shown = l;
  check(`${tag}: no layout shift: the editor's box and the place where its text starts are where they were before the line appeared`, same(shown.scroller, atRest.scroller) && shown.contentOrigin === atRest.contentOrigin, JSON.stringify({ before: { scroller: atRest.scroller, origin: atRest.contentOrigin }, after: { scroller: shown.scroller, origin: shown.contentOrigin } }));
  check(`${tag}: the line lies over the top of the editor: directly under the toolbar, at the editor's top edge, ${1.75} rem high, not past the editor's right edge`, shown.position === 'absolute' && Math.abs(shown.nav.top - shown.toolbar.bottom) <= 1 && Math.abs(shown.nav.top - shown.scroller.top) <= 1 && Math.abs(shown.nav.height - 1.75 * shown.rem) <= 1 && shown.nav.right <= shown.scroller.right + 1 && shown.nav.left >= shown.scroller.left - 1, JSON.stringify({ nav: shown.nav, toolbar: shown.toolbar, scroller: shown.scroller, rem: shown.rem }));
  check(`${tag}: it is interface chrome: the small interface text size (0.75 rem), an opaque themed background`, Math.abs(shown.fontSize - 0.75 * shown.rem) <= 0.6 && !/rgba\(0, 0, 0, 0\)|transparent/.test(shown.background), JSON.stringify({ fontSize: shown.fontSize, rem: shown.rem, background: shown.background }));
  check(`${tag}: a navigation landmark named "Current section", not a live region; each heading a button with a label and its text as tooltip`, shown.role === 'NAV' && shown.ariaLabel === 'Current section' && shown.ariaLive === 'off' && same(shown.labels, [`Go to heading: ${H.day}`]) && same(shown.titles, [H.day]), JSON.stringify({ role: shown.role, ariaLabel: shown.ariaLabel, ariaLive: shown.ariaLive, labels: shown.labels }));
  await expectChain('MARKSTEPS paragraph 8', [H.day, H.steps], 'a second-level section shows the hierarchy');
  await expectChain('MARKRUN paragraph 3', [H.day, H.steps, H.run], 'a third-level section shows all three');
  // inside the fenced bash block, its "# comment" lines scrolled past: still the section of the block
  await expectChain('echo "step 20"', [H.day, H.steps, H.run], 'inside the bash block, below its "# comment" and "## not a heading" lines, the chain is unchanged');
  await expectChain('MARKAFTERCODE paragraph 4', [H.day, H.steps, H.run], 'after the block (its last line another "# comment") still the same section');
  await expectChain('MARKVERIFY paragraph 8', [H.day, H.steps, H.verify], 'the next third-level heading replaces its sibling');
  await expectChain('MARKNOTES paragraph 8', [H.day, H.notes], 'a second-level heading closes the third level');
  await expectChain('MARKSECOND paragraph 8', [H.second], 'a Setext (underlined) first-level heading starts a new chain');
  await expectChain('MARKMARKUP paragraph 8', [H.second, H.markup], 'a heading with inline code, bold and a link shows as plain text');

  // ---- scrolling updates it, and a heading joins the chain as its line goes under the line
  await scrollToMarker(page, `## ${H.steps}`);
  l = await waitLine(page, (x) => x.shown && same(x.chain, [H.day]));
  const offsetAtTop = await markerOffset(page, `## ${H.steps}`);
  check(`${tag}: a heading that is the first line under the section line is not yet in the chain (it is right there: ${offsetAtTop} px from the editor's top)`, same(l.chain, [H.day]) && Math.abs(offsetAtTop - l.nav.height) <= 3, JSON.stringify({ chain: l.chain, offsetAtTop, bar: l.nav.height }));
  await scrollToMarker(page, `## ${H.steps}`, 12);
  l = await waitLine(page, (x) => x.shown && same(x.chain, [H.day, H.steps]));
  check(`${tag}: ... and joins it as soon as its line slides under the section line`, same(l.chain, [H.day, H.steps]), JSON.stringify(l.chain));

  // ---- clicking a segment scrolls to its heading
  await scrollToMarker(page, 'MARKRUN paragraph 3');
  await waitLine(page, (x) => same(x.chain, [H.day, H.steps, H.run]));
  await page.locator(`${LINE} [data-testid="editor-section-segment"]`).nth(1).click();
  l = await waitLine(page, (x) => x.shown && same(x.chain, [H.day]));
  let offset = await markerOffset(page, `## ${H.steps}`);
  check(`${tag}: clicking "Steps" scrolls the editor to that heading: it is the first line under the section line (${offset} px from the top), which now shows its parent`, same(l.chain, [H.day]) && Math.abs(offset - l.nav.height) <= 3, JSON.stringify({ chain: l.chain, offset, bar: l.nav.height }));
  await scrollToMarker(page, 'MARKVERIFY paragraph 8');
  await waitLine(page, (x) => same(x.chain, [H.day, H.steps, H.verify]));
  await page.locator(`${LINE} [data-testid="editor-section-segment"]`).nth(0).click();
  l = await waitLine(page, (x) => !x.shown);
  offset = await markerOffset(page, `# ${H.day}`);
  check(`${tag}: clicking the first heading goes to it; nothing is above it but text, so the line hides and the heading is at the top (${offset} px)`, !l.shown && offset !== null && offset >= 0 && offset <= 1.75 * l.rem + 4, JSON.stringify({ shown: l.shown, offset }));
  check(`${tag}: the caret was not moved by the clicks (the selection is the document's start)`, await page.evaluate(() => { const s = (document.querySelector('[data-testid="documents-pane-left"]') || document).querySelector('.sc-editor-cm').editorSurface; return s.selectionStart === 0 && s.selectionEnd === 0; }));

  // ---- a long chain is shortened on one line, with tooltips
  await scrollToMarker(page, 'MARKLONGTHREE paragraph 20');
  l = await waitLine(page, (x) => x.shown && x.chain.length === 3 && x.chain[0] === H.long[0]);
  check(`${tag}: a chain too long for the line stays on one line inside the editor's width: headings are cut with an ellipsis`, l.shown && same(l.chain, H.long) && l.oneLine && !l.navOverflows && l.truncated.some(Boolean) && l.nav.right <= l.scroller.right + 1 && Math.abs(l.nav.height - 1.75 * l.rem) <= 1, JSON.stringify({ truncated: l.truncated, navOverflows: l.navOverflows, nav: l.nav }));
  check(`${tag}: ... the whole chain is the line's tooltip and each heading's full text is its own`, l.title === H.long.join(' › ') && same(l.titles, H.long), JSON.stringify({ title: l.title }));

  // ---- typing a heading updates the chain (the tree, not a rescan on scroll)
  await scrollToMarker(page, 'MARKNOTES paragraph 8');
  await waitLine(page, (x) => same(x.chain, [H.day, H.notes]));
  await page.evaluate(() => { const s = (document.querySelector('[data-testid="documents-pane-left"]') || document).querySelector('.sc-editor-cm').editorSurface; const at = s.value.indexOf('MARKNOTES paragraph 6'); s.focus(); s.setSelectionRange(at, at, 'none', { scrollIntoView: false }); });
  await page.keyboard.insertText('### Typed heading\n\n');
  l = await waitLine(page, (x) => same(x.chain, [H.day, H.notes, 'Typed heading']));
  check(`${tag}: a heading typed above the top of the view joins the chain at once`, same(l.chain, [H.day, H.notes, 'Typed heading']), JSON.stringify(l.chain));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  l = await waitLine(page, (x) => same(x.chain, [H.day, H.notes]));
  check(`${tag}: ... and leaves it when it is undone`, same(l.chain, [H.day, H.notes]), JSON.stringify(l.chain));

  // ---- the toolbar's Preview has no section line; back in the editor it is there again
  await scrollToMarker(page, 'MARKSTEPS paragraph 8');
  await waitLine(page, (x) => same(x.chain, [H.day, H.steps]));
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  await sleep(600);
  check(`${tag}: the preview shows no section line (editor only)`, (await page.locator(LINE).count()) === 0);
  await sleep(700);
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  l = await waitLine(page, (x) => x.shown && x.chain.length > 0, 6000);
  check(`${tag}: back in the editor the line is shown again for the place the editor is at`, l.shown && l.chain[0] === H.day, JSON.stringify(l.chain));

  // ---- a document without headings: never shown
  await page.locator('[data-testid="documents-pane-left"] [data-testid="document-tab"]').nth(1).click({ position: { x: 24, y: 12 } });
  await sleep(900);
  await scrollToMarker(page, 'MARKPLAIN paragraph 30');
  await sleep(400);
  l = await line(page);
  check(`${tag}: a document with no heading (only a "# comment" in a code block) never shows the line, and the other document's chain is gone`, !l.shown && l.scrollTop > 100, JSON.stringify({ shown: l.shown, chain: l.chain, scrollTop: l.scrollTop }));
  await scrollToMarker(page, '# only a comment', 60);
  await sleep(400);
  check(`${tag}: ... also scrolled past that comment`, !(await line(page)).shown);
  await page.locator('[data-testid="documents-pane-left"] [data-testid="document-tab"]').nth(0).click({ position: { x: 24, y: 12 } });
  await sleep(900);
}

/** Settings > Editor > "Show current section": on by default, live in the open editor, kept across a reload. */
export async function settingScenario(tag, page, check) {
  const H = HEADINGS;
  const stored = () => page.evaluate(() => localStorage.getItem('documentsSectionLine'));
  const toggle = page.locator('[data-testid="editor-section-line-toggle"]');
  // (opened again if it went away: right after a load the app shell may still be settling and close a dialog once)
  const openSettings = async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.evaluate(async () => { (await import('/src/utils/openSettings.js')).openAppSettings('editor'); });
      await toggle.waitFor({ timeout: 8000 });
      await sleep(900);
      if (await toggle.count()) return;
    }
  };
  const closeSettings = async () => { await page.keyboard.press('Escape'); await sleep(400); if (await toggle.count()) { await page.keyboard.press('Escape'); await sleep(400); } };
  await scrollToMarker(page, 'MARKSTEPS paragraph 8');
  let l = await waitLine(page, (x) => x.shown && same(x.chain, [H.day, H.steps]));
  check(`${tag}: nothing stored and the line is shown: on by default (so on for everyone after the upgrade)`, (await stored()) === null && l.shown, JSON.stringify({ stored: await stored(), shown: l.shown }));
  await openSettings();
  const row = await page.evaluate(() => { const b = document.querySelector('[data-testid="editor-section-line-toggle"]'); const label = b.closest('label'); return { role: b.getAttribute('role'), checked: b.getAttribute('aria-checked'), text: label ? label.textContent : '', shared: !!label && label.classList.contains('sc-toggle'), section: !!b.closest('[data-testid="editor-section"]') }; });
  check(`${tag}: Settings > Editor has the shared switch "Show current section" with its description, on`, row.role === 'switch' && row.checked === 'true' && row.shared && row.section && /Show current section/.test(row.text) && /heading path of the section you are in above the text/.test(row.text), JSON.stringify(row));
  await toggle.click();
  l = await waitLine(page, (x) => !x.shown);
  check(`${tag}: switching it off hides the line in the open editor at once (the settings still open, no reload)`, !l.shown && (await toggle.getAttribute('aria-checked')) === 'false' && (await stored()) === 'false' && (await toggle.count()) === 1, JSON.stringify({ shown: l.shown, stored: await stored() }));
  await closeSettings();
  await scrollToMarker(page, 'MARKVERIFY paragraph 8');
  await sleep(500);
  check(`${tag}: ... and it stays hidden while scrolling`, !(await line(page)).shown);
  await page.reload({ waitUntil: 'load' });
  await settled(page);
  await scrollToMarker(page, 'MARKSTEPS paragraph 8');
  await sleep(600);
  l = await line(page);
  check(`${tag}: the setting is kept across a reload: still off, no line`, !l.shown && l.scrollTop > 100 && (await stored()) === 'false', JSON.stringify({ shown: l.shown, scrollTop: l.scrollTop, stored: await stored() }));
  await openSettings();
  check(`${tag}: ... and the switch shows it off`, (await toggle.getAttribute('aria-checked')) === 'false');
  await toggle.click();
  l = await waitLine(page, (x) => x.shown && same(x.chain, [H.day, H.steps]));
  check(`${tag}: switching it on shows the line again at once, for the place the editor is at`, l.shown && same(l.chain, [H.day, H.steps]) && (await stored()) === 'true', JSON.stringify({ chain: l.chain, stored: await stored() }));
  await closeSettings();
}

/** Zen mode: nothing but the text - the line is hidden while zen is on. */
export async function zenScenario(tag, page, check) {
  await scrollToMarker(page, 'MARKSTEPS paragraph 8');
  await waitLine(page, (x) => x.shown);
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(true); });
  let l = await waitLine(page, (x) => !x.shown);
  check(`${tag}: zen mode hides the section line`, !l.shown && (await page.evaluate(() => document.documentElement.classList.contains('zen-mode'))));
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(false); });
  await scrollToMarker(page, 'MARKSTEPS paragraph 9');
  l = await waitLine(page, (x) => x.shown);
  check(`${tag}: ... and leaving zen brings it back`, l.shown && l.chain.length === 2, JSON.stringify(l.chain));
}

export { waitLine };
