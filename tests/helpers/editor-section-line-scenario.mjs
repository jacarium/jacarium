/**
 * The "current section" line of the editor (src/components/features/documents/SectionLine.jsx,
 * codemirror/sectionPath.js) and of the preview (previewSection.js, usePreviewSection.js: the toolbar's Preview
 * and the side preview), as steps on a Playwright Page: shared by
 * tests/editor-section-line-live.test.mjs (Chromium, WebKit) and
 * tests/editor-section-line-electron.test.mjs (the desktop app). Synthetic documents only.
 */
import { openTabMenu, seed, sleep } from './tab-side-preview-scenario.mjs';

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

/* ---- the preview's line (the toolbar's Preview, the side preview) ---- */

/** The preview's line in a pane: `shown` false when there is none; else its segments, attributes, geometry and the preview's box. */
export const previewLine = (page, pane = 'left') => page.evaluate(([sel, name]) => {
  const root = document.querySelector(`[data-testid="documents-pane-${name}"]`) || document;
  const box = root.querySelector('.markdown-preview');
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10, left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height * 10) / 10 }; };
  const first = box ? box.querySelector('[data-source-line]') : null;
  const base = {
    preview: rect(box), scrollTop: box ? Math.round(box.scrollTop) : null, scrollbar: box ? box.offsetWidth - box.clientWidth : 0,
    // where the preview's content starts, whatever the scroll: it must not move when the line appears
    contentOrigin: box && first ? Math.round((first.getBoundingClientRect().top + box.scrollTop) * 10) / 10 : null,
    previewBackground: box ? getComputedStyle(box).backgroundColor : null,
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    editorLines: root.querySelectorAll(`${sel}[data-view="editor"]`).length,
  };
  const nav = box ? box.parentElement.querySelector(`${sel}[data-view="preview"]`) : null;
  if (!nav) return { shown: false, chain: [], ...base };
  const buttons = Array.from(nav.querySelectorAll('[data-testid="editor-section-segment"]'));
  const cs = getComputedStyle(nav);
  return {
    shown: true, ...base,
    chain: buttons.map((b) => b.textContent.trim()),
    titles: buttons.map((b) => b.getAttribute('title')),
    labels: buttons.map((b) => b.getAttribute('aria-label')),
    levels: buttons.map((b) => b.getAttribute('data-level')),
    title: nav.getAttribute('title'), ariaLabel: nav.getAttribute('aria-label'), ariaLive: nav.getAttribute('aria-live'), role: nav.tagName,
    nav: rect(nav), navOverflows: nav.scrollWidth > nav.clientWidth + 1, oneLine: buttons.every((b) => Math.abs(b.getBoundingClientRect().top - buttons[0].getBoundingClientRect().top) < 2),
    fontSize: parseFloat(cs.fontSize), background: cs.backgroundColor, color: cs.color, border: cs.borderBottomColor, position: cs.position,
  };
}, [LINE, pane]);
export const waitPreviewLine = async (page, test, pane = 'left', timeoutMs = 4000) => { const deadline = Date.now() + timeoutMs; let l = await previewLine(page, pane); while (!test(l) && Date.now() < deadline) { await sleep(80); l = await previewLine(page, pane); } return l; };

// (in the page) where the rendered text `m` - or the heading whose whole text is `m` - starts, in the preview's content
const previewPlace = (page, pane, marker, heading) => page.evaluate(([name, m, isHeading]) => {
  const root = document.querySelector(`[data-testid="documents-pane-${name}"]`) || document;
  const box = root.querySelector('.markdown-preview');
  if (!box) return null;
  let top = null;
  if (isHeading) {
    const h = Array.from(box.querySelectorAll('h1, h2, h3, h4, h5, h6')).find((el) => el.textContent.trim() === m);
    if (h) top = h.getBoundingClientRect().top;
  } else {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.nodeValue.indexOf(m);
      if (at < 0) continue;
      const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + m.length);
      top = range.getBoundingClientRect().top;
      break;
    }
  }
  if (top === null) return null;
  return { offset: top - box.getBoundingClientRect().top + box.scrollTop, scrollTop: box.scrollTop, bar: 1.75 * parseFloat(getComputedStyle(document.documentElement).fontSize) };
}, [pane, marker, heading]);
/** Scroll the preview of a pane so that the rendered text `marker` (or the heading `marker`) is right under the section line (or `extra` px further). */
export async function scrollPreviewTo(page, marker, { pane = 'left', extra = 0, heading = false } = {}) {
  const place = await previewPlace(page, pane, marker, heading);
  if (!place) return false;
  await page.evaluate(([name, top]) => { (document.querySelector(`[data-testid="documents-pane-${name}"]`) || document).querySelector('.markdown-preview').scrollTop = top; }, [pane, Math.max(0, place.offset - place.bar + extra)]);
  return true;
}
// where the heading `text` is on screen, relative to the preview's top edge
const previewHeadingOffset = async (page, text, pane = 'left') => { const place = await previewPlace(page, pane, text, true); return place ? Math.round((place.offset - place.scrollTop) * 10) / 10 : null; };
const setSetting = (page, on) => page.evaluate(async (value) => { (await import('/src/utils/editorSurface.js')).setSectionLineEnabled(value); }, on);

/**
 * The preview's line, in the pane's preview as it is open now: the toolbar's Preview of the guide, opened with
 * the editor at "MARKSTEPS paragraph 8" (`arrives`: the preview opens at that place, with the editor's chain).
 */
export async function previewScenario(tag, page, check, { pane = 'left', arrives = true } = {}) {
  const H = HEADINGS;
  const t = `${tag}, preview`;
  const wait = (test, ms) => waitPreviewLine(page, test, pane, ms);
  let l;
  if (arrives) {
    l = await wait((x) => x.shown && same(x.chain, [H.day, H.steps]), 6000);
    check(`${t}: the preview opens at the editor's place and shows the line the editor showed there: ${[H.day, H.steps].join(' > ')}`, l.shown && same(l.chain, [H.day, H.steps]) && l.editorLines === 0, JSON.stringify({ shown: l.shown, chain: l.chain, editorLines: l.editorLines }));
  }
  // (the preview settles on the reader's place over its first frames - previewPlace.js settleScroll: let it)
  await sleep(600);
  // ---- hidden at the top and above the first heading
  await page.evaluate((name) => { (document.querySelector(`[data-testid="documents-pane-${name}"]`) || document).querySelector('.markdown-preview').scrollTop = 0; }, pane);
  l = await wait((x) => !x.shown && x.scrollTop === 0);
  check(`${t}: at the top of the preview no section line is shown`, !l.shown && l.scrollTop === 0, JSON.stringify({ shown: l.shown, chain: l.chain, scrollTop: l.scrollTop }));
  const atRest = l;
  await scrollPreviewTo(page, 'MARKINTRO paragraph 6', { pane });
  await wait((x) => x.scrollTop > 50);
  await sleep(250);
  l = await previewLine(page, pane);
  check(`${t}: in the text before the first heading it is still hidden`, !l.shown && l.scrollTop > 50, JSON.stringify({ shown: l.shown, chain: l.chain, scrollTop: l.scrollTop }));

  // ---- scrolling the preview: each section shows the chain the editor shows for it
  const expectChain = async (marker, chain, what) => {
    await scrollPreviewTo(page, marker, { pane });
    const got = await wait((x) => x.shown && same(x.chain, chain));
    check(`${t}: ${what}: ${chain.join(' > ')}`, got.shown && same(got.chain, chain), JSON.stringify(got.chain));
    return got;
  };
  const shown = await expectChain('MARKDAY paragraph 8', [H.day], 'scrolled into the first section the line shows its heading');
  check(`${t}: no layout shift: the preview's box and the place where its content starts are where they were before the line appeared`, same(shown.preview, atRest.preview) && shown.contentOrigin === atRest.contentOrigin, JSON.stringify({ before: { preview: atRest.preview, origin: atRest.contentOrigin }, after: { preview: shown.preview, origin: shown.contentOrigin } }));
  check(`${t}: the line lies over the top of the preview: at its top edge, 1.75 rem high, short of its scrollbar`, shown.position === 'absolute' && Math.abs(shown.nav.top - shown.preview.top) <= 1 && Math.abs(shown.nav.height - 1.75 * shown.rem) <= 1 && shown.nav.left === shown.preview.left && Math.abs(shown.nav.right - (shown.preview.right - shown.scrollbar)) <= 1, JSON.stringify({ nav: shown.nav, preview: shown.preview, scrollbar: shown.scrollbar, position: shown.position }));
  check(`${t}: the same look as the editor's line: the small interface text size, the theme's card surface (the preview's own), opaque`, Math.abs(shown.fontSize - 0.75 * shown.rem) <= 0.6 && shown.background === shown.previewBackground && !/rgba\(0, 0, 0, 0\)|transparent/.test(shown.background), JSON.stringify({ fontSize: shown.fontSize, background: shown.background, preview: shown.previewBackground }));
  check(`${t}: the same semantics: a navigation landmark named "Current section", not a live region; each heading a button with a label and its text as tooltip`, shown.role === 'NAV' && shown.ariaLabel === 'Current section' && shown.ariaLive === 'off' && same(shown.labels, [`Go to heading: ${H.day}`]) && same(shown.titles, [H.day]) && same(shown.levels, ['1']), JSON.stringify({ role: shown.role, ariaLabel: shown.ariaLabel, ariaLive: shown.ariaLive, labels: shown.labels, titles: shown.titles }));
  await expectChain('MARKSTEPS paragraph 8', [H.day, H.steps], 'a second-level section shows the hierarchy');
  await expectChain('MARKRUN paragraph 3', [H.day, H.steps, H.run], 'a third-level section shows all three');
  await expectChain('echo "step 20"', [H.day, H.steps, H.run], 'inside the rendered bash block, below its "# comment" and "## not a heading" lines, the chain is unchanged');
  await expectChain('MARKAFTERCODE paragraph 4', [H.day, H.steps, H.run], 'after the block still the same section');
  await expectChain('MARKVERIFY paragraph 8', [H.day, H.steps, H.verify], 'the next third-level heading replaces its sibling');
  await expectChain('MARKNOTES paragraph 8', [H.day, H.notes], 'a second-level heading closes the third level');
  await expectChain('MARKSECOND paragraph 8', [H.second], 'a Setext (underlined) first-level heading starts a new chain');
  await expectChain('MARKMARKUP paragraph 8', [H.second, H.markup], 'a heading with inline code, bold and a link shows as plain text');
  l = await expectChain('MARKLONGTHREE paragraph 20', H.long, 'a long chain');
  check(`${t}: ... stays on one line inside the preview's width, with the whole chain as tooltip`, l.oneLine && !l.navOverflows && l.title === H.long.join(' › ') && l.nav.right <= l.preview.right + 1, JSON.stringify({ oneLine: l.oneLine, navOverflows: l.navOverflows, title: l.title }));

  // ---- a heading joins the chain as its block goes under the line
  await scrollPreviewTo(page, H.steps, { pane, heading: true });
  l = await wait((x) => x.shown && same(x.chain, [H.day]));
  let offset = await previewHeadingOffset(page, H.steps, pane);
  check(`${t}: a heading that is the first block under the section line is not yet in the chain (${offset} px from the preview's top)`, same(l.chain, [H.day]) && Math.abs(offset - l.nav.height) <= 3, JSON.stringify({ chain: l.chain, offset, bar: l.nav && l.nav.height }));
  await scrollPreviewTo(page, H.steps, { pane, heading: true, extra: 12 });
  l = await wait((x) => x.shown && same(x.chain, [H.day, H.steps]));
  check(`${t}: ... and joins it as soon as it slides under the section line`, same(l.chain, [H.day, H.steps]), JSON.stringify(l.chain));

  // ---- a selection in the preview does not move the line: like the editor's, it follows the place, not the caret
  await scrollPreviewTo(page, 'MARKRUN paragraph 3', { pane });
  await wait((x) => same(x.chain, [H.day, H.steps, H.run]));
  const selected = await page.evaluate((name) => {
    const box = (document.querySelector(`[data-testid="documents-pane-${name}"]`) || document).querySelector('.markdown-preview');
    const p = Array.from(box.querySelectorAll('p')).find((el) => el.textContent.startsWith('MARKVERIFY paragraph 1:'));
    if (!p) return null;
    const range = document.createRange(); range.selectNodeContents(p);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    return sel.toString().slice(0, 22);
  }, pane);
  await sleep(300);
  l = await previewLine(page, pane);
  check(`${t}: text selected in another section ("${selected}") leaves the line as it is - it follows the place in view, as the editor's does`, selected === 'MARKVERIFY paragraph 1' && same(l.chain, [H.day, H.steps, H.run]), JSON.stringify(l.chain));
  await page.evaluate(() => window.getSelection().removeAllRanges());

  // ---- a segment scrolls the preview to its heading (a click, the keyboard)
  const segment = (i) => page.locator(`[data-testid="documents-pane-${pane}"] ${LINE}[data-view="preview"] [data-testid="editor-section-segment"]`).nth(i);
  await segment(1).click();
  l = await wait((x) => x.shown && same(x.chain, [H.day]));
  await sleep(300);
  offset = await previewHeadingOffset(page, H.steps, pane);
  check(`${t}: clicking "Steps" scrolls the preview to that heading: it is the first block under the section line (${offset} px from the top), which now shows its parent`, same(l.chain, [H.day]) && Math.abs(offset - l.nav.height) <= 3, JSON.stringify({ chain: l.chain, offset, bar: l.nav && l.nav.height }));
  await scrollPreviewTo(page, 'MARKVERIFY paragraph 8', { pane });
  await wait((x) => same(x.chain, [H.day, H.steps, H.verify]));
  await segment(0).focus();
  await page.keyboard.press('Enter');
  l = await wait((x) => !x.shown);
  await sleep(300);
  offset = await previewHeadingOffset(page, H.day, pane);
  check(`${t}: Enter on the first heading's button goes to it; nothing is above it but text, so the line hides and the heading is at the top (${offset} px)`, !l.shown && offset !== null && offset >= 0 && offset <= 1.75 * l.rem + 4, JSON.stringify({ shown: l.shown, offset }));

  // ---- both themes: the one the app is in, then the other, then back. (Not "add .dark": the desktop app follows
  // the system, so on a dark system it starts dark - adding the class there changed nothing and compared dark with dark.)
  await scrollPreviewTo(page, 'MARKSTEPS paragraph 8', { pane });
  const first = await wait((x) => x.shown && same(x.chain, [H.day, H.steps]));
  const startedDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.evaluate((dark) => document.documentElement.classList.toggle('dark', !dark), startedDark);
  await sleep(300);
  const second = await previewLine(page, pane);
  const otherIsDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), startedDark);
  await sleep(200);
  const light = startedDark ? second : first;
  const dark = startedDark ? first : second;
  check(`${t}: in light and in dark (the app started ${startedDark ? 'dark' : 'light'}) the line takes the theme's card surface (the preview's own) and text colour, and changes with the theme`, otherIsDark === !startedDark && light.shown && dark.shown && light.background === light.previewBackground && dark.background === dark.previewBackground && light.background !== dark.background && light.color !== dark.color && same(second.chain, [H.day, H.steps]), JSON.stringify({ startedDark, light: [light.background, light.color, light.border], dark: [dark.background, dark.color, dark.border] }));

  // ---- the one setting, and zen mode
  await setSetting(page, false);
  l = await wait((x) => !x.shown);
  check(`${t}: "Show current section" switched off hides the preview's line at once`, !l.shown && l.scrollTop > 100, JSON.stringify({ shown: l.shown, scrollTop: l.scrollTop }));
  await scrollPreviewTo(page, 'MARKVERIFY paragraph 8', { pane });
  await sleep(400);
  check(`${t}: ... and it stays hidden while the preview is scrolled`, !(await previewLine(page, pane)).shown);
  await setSetting(page, true);
  l = await wait((x) => x.shown && same(x.chain, [H.day, H.steps, H.verify]));
  check(`${t}: switched on again it is back at once, for the place the preview is at now`, l.shown && same(l.chain, [H.day, H.steps, H.verify]), JSON.stringify(l.chain));
  await page.evaluate(() => localStorage.removeItem('documentsSectionLine'));   // (as it was: nothing stored)
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(true); });
  l = await wait((x) => !x.shown);
  check(`${t}: zen mode hides it`, !l.shown);
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).zenMode.set(false); });
  l = await wait((x) => x.shown);
  check(`${t}: ... and leaving zen brings it back`, l.shown, JSON.stringify(l.chain));
  await scrollPreviewTo(page, 'MARKSTEPS paragraph 8', { pane });
  await wait((x) => same(x.chain, [H.day, H.steps]));
}

/**
 * The side preview ("Preview in Right Pane" of the guide's tab): its own line over the preview in the right
 * pane, next to the editor's in the left one - the same chain while it follows the editor, its own once the
 * reader scrolls it. `ids` from openGuide().
 */
export async function sidePreviewScenario(tag, page, check, ids) {
  const H = HEADINGS;
  const t = `${tag}, side preview`;
  await openTabMenu(page, 'left', String(ids.guide));
  await page.locator('[data-testid="tab-preview-other-pane"]').first().click();
  await page.waitForSelector('[data-testid="documents-pane-right"] .markdown-preview [data-source-line]', { timeout: 15000 });
  await sleep(600);
  let r = await previewLine(page, 'right');
  let e = await line(page);
  check(`${t}: with both views at the top neither shows a line`, !r.shown && !e.shown && !!r.preview, JSON.stringify({ editor: e.chain, preview: r.chain }));
  // the editor is scrolled: the side preview follows it, and both lines show the same chain
  for (const [marker, chain] of [['MARKSTEPS paragraph 8', [H.day, H.steps]], ['MARKRUN paragraph 3', [H.day, H.steps, H.run]], ['MARKNOTES paragraph 8', [H.day, H.notes]], ['MARKMARKUP paragraph 8', [H.second, H.markup]]]) {
    await scrollToMarker(page, marker);
    e = await waitLine(page, (x) => x.shown && same(x.chain, chain));
    r = await waitPreviewLine(page, (x) => x.shown && same(x.chain, chain), 'right', 6000);
    check(`${t}: the editor scrolled to "${marker}": the preview follows and both lines show ${chain.join(' > ')}`, same(e.chain, chain) && same(r.chain, chain) && same(r.labels, e.labels) && same(r.titles, e.titles) && r.title === e.title, JSON.stringify({ editor: e.chain, preview: r.chain }));
  }
  check(`${t}: the two lines are the same component: height, text size, colours, landmark and politeness`, Math.abs(r.nav.height - e.nav.height) <= 0.5 && r.fontSize === e.fontSize && r.background === e.background && r.position === e.position && r.ariaLabel === e.ariaLabel && r.ariaLive === e.ariaLive && r.role === e.role, JSON.stringify({ preview: { h: r.nav.height, f: r.fontSize, bg: r.background }, editor: { h: e.nav.height, f: e.fontSize, bg: e.background } }));
  check(`${t}: each lies over its own view, in its own pane`, Math.abs(r.nav.top - r.preview.top) <= 1 && r.nav.left >= e.nav.right - 1 && r.nav.right <= r.preview.right + 1, JSON.stringify({ preview: r.nav, editor: e.nav }));
  // the reader scrolls the preview: its line follows the preview, the editor's stays
  await page.locator('[data-testid="documents-pane-right"] .markdown-preview').dispatchEvent('wheel');
  await scrollPreviewTo(page, 'MARKVERIFY paragraph 8', { pane: 'right' });
  r = await waitPreviewLine(page, (x) => same(x.chain, [H.day, H.steps, H.verify]), 'right');
  e = await line(page);
  check(`${t}: the preview scrolled by the reader shows its own place (${[H.day, H.steps, H.verify].join(' > ')}) while the editor's line stays (${e.chain.join(' > ')})`, same(r.chain, [H.day, H.steps, H.verify]) && same(e.chain, [H.second, H.markup]), JSON.stringify({ editor: e.chain, preview: r.chain }));
  // a click in the preview's line moves the preview only
  const editorTop = e.scrollTop;
  await page.locator(`[data-testid="documents-pane-right"] ${LINE}[data-view="preview"] [data-testid="editor-section-segment"]`).nth(1).click();
  r = await waitPreviewLine(page, (x) => x.shown && same(x.chain, [H.day]), 'right');
  await sleep(400);
  const offset = await previewHeadingOffset(page, H.steps, 'right');
  e = await line(page);
  check(`${t}: clicking "Steps" in the preview's line scrolls the preview to that heading (${offset} px from its top); the editor does not move`, same(r.chain, [H.day]) && Math.abs(offset - r.nav.height) <= 3 && e.scrollTop === editorTop && same(e.chain, [H.second, H.markup]), JSON.stringify({ preview: r.chain, offset, editorTop, now: e.scrollTop }));
  // a heading typed in the editor reaches the preview's line
  await scrollToMarker(page, 'MARKNOTES paragraph 8');
  await waitLine(page, (x) => same(x.chain, [H.day, H.notes]));
  await waitPreviewLine(page, (x) => same(x.chain, [H.day, H.notes]), 'right', 6000);
  await page.evaluate(() => { const s = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; const at = s.value.indexOf('MARKNOTES paragraph 6'); s.focus(); s.setSelectionRange(at, at, 'none', { scrollIntoView: false }); });
  await page.keyboard.insertText('### Typed heading\n\n');
  e = await waitLine(page, (x) => same(x.chain, [H.day, H.notes, 'Typed heading']));
  r = await waitPreviewLine(page, (x) => same(x.chain, [H.day, H.notes, 'Typed heading']), 'right', 8000);
  check(`${t}: a heading typed in the editor above the view joins both lines`, same(e.chain, [H.day, H.notes, 'Typed heading']) && same(r.chain, e.chain), JSON.stringify({ editor: e.chain, preview: r.chain }));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  r = await waitPreviewLine(page, (x) => same(x.chain, [H.day, H.notes]), 'right', 8000);
  check(`${t}: ... and leaves both when it is undone`, same(r.chain, [H.day, H.notes]), JSON.stringify(r.chain));
  // the one setting switches both
  await setSetting(page, false);
  r = await waitPreviewLine(page, (x) => !x.shown, 'right');
  e = await waitLine(page, (x) => !x.shown);
  check(`${t}: the one setting, switched off, hides the editor's line and the preview's at once`, !r.shown && !e.shown);
  await setSetting(page, true);
  r = await waitPreviewLine(page, (x) => x.shown, 'right');
  e = await waitLine(page, (x) => x.shown);
  check(`${t}: ... and on again shows both`, r.shown && e.shown && same(r.chain, e.chain), JSON.stringify({ editor: e.chain, preview: r.chain }));
  await page.evaluate(() => localStorage.removeItem('documentsSectionLine'));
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

  // ---- the toolbar's Preview has the same line, for the place the preview is at; back in the editor it is there again
  await scrollToMarker(page, 'MARKSTEPS paragraph 8');
  await waitLine(page, (x) => same(x.chain, [H.day, H.steps]));
  await page.locator('[data-testid="documents-pane-left"] [data-testid="editor-mode-toggle"]').first().click();
  await previewScenario(tag, page, check);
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
