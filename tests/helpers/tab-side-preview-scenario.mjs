/**
 * The side preview's scenario ("Preview in Right Pane" / "Preview in Left Pane" in a document tab's context
 * menu, src/utils/sidePreview.js), written against a Playwright Page so the same steps run in Chromium and
 * WebKit (tests/tab-side-preview-live.test.mjs) and in the real Electron app
 * (tests/tab-side-preview-electron.test.mjs). Synthetic documents only.
 */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LONG = Array.from({ length: 160 }, (_, i) => `Paragraph ${i + 1}: alpha bravo charlie delta echo foxtrot golf hotel india juliet.`).join('\n\n');
export const DOCS = [
  { key: 'alpha', title: 'Alpha notes', content: '# Alpha heading\n\nFirst alpha paragraph with **bold** text.\n\n> [!NOTE]\n> An alpha callout.\n\n```js\nconst alpha = 1;\n```\n\n- [ ] an open item\n- [x] a done item\n' },
  { key: 'bravo', title: 'Bravo notes', content: '# Bravo heading\n\nBravo paragraph.\n' },
  { key: 'charlie', title: 'Charlie notes', content: '# Charlie heading\n\nCharlie paragraph.\n' },
  { key: 'delta', title: 'Delta long notes', content: `# Delta heading\n\n${LONG}\n\n## Delta end\n\nThe last delta paragraph.\n` },
];

/** Empty the documents, add DOCS, open them all as tabs of the left pane (the first in front), reload. Returns { key: id }. */
export async function seed(page, { docs = DOCS, open = docs.map((d) => d.key), storage = {} } = {}) {
  const ids = await page.evaluate(async ({ docs: list, open: openKeys, storage: extra }) => {
    const { db } = await import('/src/db/database.js');
    await db.documents.clear();
    const out = {};
    const tabs = [];
    for (const d of list) {
      const id = await db.documents.add({ title: d.title, content: d.content, category: 'General', stableId: `sid-${d.key}`, createdAt: new Date(), updatedAt: new Date() });
      out[d.key] = id;
      if (openKeys.includes(d.key)) tabs.push({ id, title: d.title, category: 'General', inCloud: false });
    }
    for (const key of ['documentRightPane', 'documentSplitViewEnabled', 'documentSidePreviews', 'previewAllDocuments', 'documentPlaces']) localStorage.removeItem(key);
    sessionStorage.removeItem('documentPreviewModes');
    localStorage.setItem('documentOpenTabs', JSON.stringify(tabs));
    localStorage.setItem('currentDocumentId', JSON.stringify(tabs.length ? tabs[0].id : null));
    localStorage.setItem('expandedDocumentCategories', JSON.stringify(['General']));
    localStorage.setItem('whatsNewLastSeen', '99.0.0');
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    return out;
  }, { docs, open, storage });
  await page.reload({ waitUntil: 'load' });
  await sleep(2000);
  for (let i = 0; i < 6; i++) {
    const b = page.getByRole('button', { name: /^Got it!$/ });
    if (await b.count()) { await b.first().click().catch(() => {}); break; }
    await sleep(250);
  }
  return ids;
}

const PANE = (pane) => `[data-testid="documents-pane-${pane}"]`;
const ITEM = '[data-testid="tab-preview-other-pane"]';

/** What the Documents page shows: per pane its tabs, its side preview and whether its editor is visible. */
export const state = (page) => page.evaluate(() => {
  const pane = (name) => {
    const el = document.querySelector(`[data-testid="documents-pane-${name}"]`);
    if (!el) return null;
    const tabs = Array.from(el.querySelectorAll('[data-testid="document-tab"]')).map((t) => ({
      id: t.getAttribute('data-tab-id'), previewOf: t.getAttribute('data-preview-of'), active: t.getAttribute('data-active') === 'true',
      title: (t.querySelector('span') || t).textContent.trim(),
    }));
    const side = el.querySelector('[data-testid="side-preview"]');
    const view = side ? side.querySelector('.markdown-preview') : null;
    const cm = el.querySelector('.sc-editor-cm');
    const toggle = Array.from(el.querySelectorAll('[data-testid="editor-mode-toggle"]')).find((b) => b.offsetParent !== null) || null;
    const own = Array.from(el.querySelectorAll('.markdown-preview')).find((p) => !p.closest('[data-testid="side-preview"]') && p.offsetParent !== null) || null;
    return {
      width: Math.round(el.getBoundingClientRect().width),
      tabs,
      documentTabs: tabs.filter((t) => !t.previewOf).map((t) => t.title),
      previewTabs: tabs.filter((t) => t.previewOf).map((t) => t.previewOf),
      activeTab: (tabs.find((t) => t.active) || {}).id || null,
      sidePreviewOf: side ? side.getAttribute('data-preview-of') : null,
      sideText: view ? view.innerText : null,
      sideHtml: view ? view.innerHTML : null,
      sideScrollTop: view ? Math.round(view.scrollTop) : null,
      sideFocused: !!(side && side.contains(document.activeElement)),
      sideToolbar: !!(side && side.querySelector('[data-testid="editor-toolbar"]')),
      editorVisible: !!(cm && cm.offsetParent !== null),
      editorText: cm && cm.editorSurface ? cm.editorSurface.value : null,
      toggle: toggle ? { pressed: toggle.getAttribute('aria-pressed'), title: toggle.getAttribute('title') } : null,
      ownPreviewHtml: own ? own.innerHTML : null,
    };
  };
  return { left: pane('left'), right: pane('right'), mobile: document.documentElement.getAttribute('data-mobile') === 'true', width: window.innerWidth };
});

const waitState = async (page, test, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  let s = await state(page);
  while (!test(s) && Date.now() < deadline) { await sleep(120); s = await state(page); }
  return s;
};

/** Right-click a tab (by its tab id) of a pane; resolves to the menu's item labels. */
export async function openTabMenu(page, pane, tabId) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.mouse.click(4, 4).catch(() => {});
  const tab = page.locator(`${PANE(pane)} [data-testid="document-tab"][data-tab-id="${tabId}"]`);
  await tab.click({ button: 'right', position: { x: 24, y: 12 } });
  await sleep(350);
  return page.evaluate(() => {
    const anchor = Array.from(document.querySelectorAll('.fixed button')).find((b) => /^(Close This Tab|Close Preview)$/.test(b.textContent.trim()));
    const menu = anchor ? anchor.closest('.fixed') : null;
    return menu ? Array.from(menu.querySelectorAll('button')).map((b) => b.textContent.trim()) : null;
  });
}
const closeMenu = async (page) => { await page.keyboard.press('Escape').catch(() => {}); await page.mouse.click(4, 4).catch(() => {}); await sleep(150); };

async function chooseSidePreview(page, pane, tabId) {
  const labels = await openTabMenu(page, pane, tabId);
  const item = page.locator(ITEM);
  if (!(await item.count())) { await closeMenu(page); return { labels, clicked: false }; }
  const label = (await item.first().textContent()).trim();
  await item.first().click();
  await sleep(500);
  return { labels, label, clicked: true };
}

/** Type at the end of the editor of a pane (real key events). */
async function typeAtEnd(page, pane, text) {
  await page.evaluate((name) => {
    const cm = document.querySelector(`[data-testid="documents-pane-${name}"] .sc-editor-cm`);
    const s = cm.editorSurface; s.focus(); const end = s.value.length; s.setSelectionRange(end, end);
  }, pane);
  await page.keyboard.type(text, { delay: 15 });
}

const toggleButton = (page, pane) => page.locator(`${PANE(pane)} [data-testid="editor-mode-toggle"]`).first();

/**
 * The toolbar's Preview button (the eye) is what it always was: one click shows the document's preview IN PLACE
 * of its editor - same pane, same tabs, no split, no side preview - and a later click brings the editor back.
 */
export async function toolbarPreviewUnchanged(tag, page, check, pane = 'left') {
  const before = await state(page);
  const b0 = before[pane];
  check(`${tag}: the toolbar has its Preview button, not pressed (title "Preview")`, !!b0 && !!b0.toggle && b0.toggle.pressed === 'false' && b0.toggle.title === 'Preview', JSON.stringify(b0 && b0.toggle));
  await toggleButton(page, pane).click();
  const during = await waitState(page, (s) => s[pane] && s[pane].ownPreviewHtml != null);
  const d = during[pane];
  check(`${tag}: a click shows the preview in place of the editor, in the same pane (pressed, title "Edit")`, !!d && d.ownPreviewHtml != null && !d.editorVisible && d.toggle && d.toggle.pressed === 'true' && d.toggle.title === 'Edit', JSON.stringify({ toggle: d && d.toggle, editorVisible: d && d.editorVisible, own: d && d.ownPreviewHtml != null }));
  const same = (a, b) => JSON.stringify(a && a.tabs) === JSON.stringify(b && b.tabs) && (a && a.sidePreviewOf) === (b && b.sidePreviewOf);
  check(`${tag}: no pane, tab or side preview is opened or closed by it`, !!before.left === !!during.left && !!before.right === !!during.right && same(before.left, during.left) && same(before.right, during.right), JSON.stringify({ before: { left: before.left && before.left.tabs, right: before.right && before.right.tabs }, during: { left: during.left && during.left.tabs, right: during.right && during.right.tabs } }));
  check(`${tag}: the panes keep their widths`, (before.left && before.left.width) === (during.left && during.left.width) && (before.right && before.right.width) === (during.right && during.right.width), JSON.stringify({ before: [before.left && before.left.width, before.right && before.right.width], during: [during.left && during.left.width, during.right && during.right.width] }));
  const ownHtml = d ? d.ownPreviewHtml : null;
  await sleep(1100);   // past the one-second window in which a second click means "preview all documents"
  await toggleButton(page, pane).click();
  const after = await waitState(page, (s) => s[pane] && s[pane].editorVisible);
  const a = after[pane];
  check(`${tag}: a later click brings the editor back (not pressed, title "Preview"), the text as it was`, !!a && a.editorVisible && a.ownPreviewHtml == null && a.toggle && a.toggle.pressed === 'false' && a.toggle.title === 'Preview' && a.editorText === b0.editorText, JSON.stringify(a && { toggle: a.toggle, editorVisible: a.editorVisible }));
  const previewAll = await page.evaluate(() => localStorage.getItem('previewAllDocuments'));
  check(`${tag}: "preview all documents" stays off`, previewAll === null || previewAll === 'false', String(previewAll));
  return ownHtml;
}

/** The whole scenario on a desktop-width window. `ids` from seed(). */
export async function runScenario(tag, page, check, ids) {
  const A = String(ids.alpha); const B = String(ids.bravo); const C = String(ids.charlie); const D = String(ids.delta);
  let s = await waitState(page, (x) => x.left && x.left.editorVisible && x.left.editorText != null);
  check(`${tag}: one pane with the four document tabs, the editor on "Alpha notes"`, !!s.left && !s.right && s.left.documentTabs.length === 4 && s.left.activeTab === A && s.left.editorVisible, JSON.stringify({ left: s.left && s.left.tabs, right: !!s.right }));

  // ---- the toolbar's Preview button, before anything else: no split appears
  await toolbarPreviewUnchanged(`${tag}, toolbar Preview with no split`, page, check, 'left');
  s = await state(page);
  check(`${tag}: after the toolbar button there is still one pane and nothing stored for side previews`, !s.right && (await page.evaluate(() => { const raw = localStorage.getItem('documentSidePreviews'); if (!raw) return true; const v = JSON.parse(raw); return v.left.ids.length === 0 && v.right.ids.length === 0; })), JSON.stringify({ right: !!s.right }));

  // ---- the menu of a left-pane tab
  let labels = await openTabMenu(page, 'left', A);
  check(`${tag}: a left tab's menu offers "Preview in Right Pane" right after "Preview"`, !!labels && labels.includes('Preview in Right Pane') && labels.indexOf('Preview in Right Pane') === labels.indexOf('Preview') + 1 && !labels.includes('Preview in Left Pane'), JSON.stringify(labels));
  check(`${tag}: the item is the shared ContextMenuItem (role="menuitem", an icon, the menu's row classes)`, await page.evaluate((sel) => { const b = document.querySelector(sel); return !!b && b.getAttribute('role') === 'menuitem' && !!b.querySelector('svg') && /hover:bg-os-card-secondary/.test(b.className) && /text-os-text-primary/.test(b.className); }, ITEM));
  check(`${tag}: the menu keeps "Preview" and its other items`, !!labels && ['Open in Right Side', 'Add as AI Context', 'Preview', 'Lock', 'Copy Name', 'Close This Tab', 'Close All Tabs'].every((l) => labels.includes(l)), JSON.stringify(labels));
  await closeMenu(page);

  // ---- choosing it: the split opens, the preview is a tab of the right pane, the left pane is as it was
  const leftBefore = (await state(page)).left;
  let chosen = await chooseSidePreview(page, 'left', A);
  s = await waitState(page, (x) => x.right && x.right.sideText && /Alpha heading/.test(x.right.sideText));
  check(`${tag}: choosing it opens the right pane with the document's rendered preview`, chosen.clicked && !!s.right && s.right.sidePreviewOf === A && /Alpha heading/.test(s.right.sideText || '') && /First alpha paragraph/.test(s.right.sideText || ''), JSON.stringify(s.right && { of: s.right.sidePreviewOf, text: (s.right.sideText || '').slice(0, 120) }));
  check(`${tag}: the right pane has exactly one tab, the preview tab named after the document, in front`, !!s.right && s.right.tabs.length === 1 && s.right.previewTabs[0] === A && s.right.tabs[0].title === 'Alpha notes' && s.right.tabs[0].active, JSON.stringify(s.right && s.right.tabs));
  check(`${tag}: the left pane keeps its tabs, its active tab and its editor`, JSON.stringify(s.left.tabs) === JSON.stringify(leftBefore.tabs) && s.left.editorVisible && s.left.activeTab === A, JSON.stringify(s.left.tabs));
  check(`${tag}: the two panes share the window (each at least a quarter of it)`, s.left.width > s.width / 4 && s.right.width > s.width / 4, JSON.stringify({ left: s.left.width, right: s.right.width, window: s.width }));
  check(`${tag}: the preview pane is a preview only (no editor toolbar, no editor)`, !s.right.sideToolbar && !s.right.editorVisible, JSON.stringify({ toolbar: s.right.sideToolbar, editor: s.right.editorVisible }));
  check(`${tag}: it renders what the preview renders: the callout, the highlighted code block, the task list`, await page.evaluate(() => { const v = document.querySelector('[data-testid="side-preview"] .markdown-preview'); return !!v && !!v.querySelector('h1') && !!v.querySelector('pre code') && !!v.querySelector('input[type="checkbox"]') && /callout|alert/i.test(v.innerHTML) && !!v.closest('[data-reading-aids]'); }));

  // ---- no eye icon anywhere on the pane preview (its tab, its tab strip, its view); the toolbar's Preview button keeps its own
  const eyes = await page.evaluate(() => {
    const EYE = 'svg.lucide-eye, svg[class*="lucide-eye"]';
    const right = document.querySelector('[data-testid="documents-pane-right"]');
    const left = document.querySelector('[data-testid="documents-pane-left"]');
    const toggle = left.querySelector('[data-testid="editor-mode-toggle"]');
    return {
      pane: right.querySelectorAll(EYE).length,
      tab: right.querySelectorAll(`[data-testid="document-tab"] svg`).length - right.querySelectorAll('[data-testid="document-tab"] button svg').length,
      view: right.querySelectorAll(`[data-testid="side-preview"] ${EYE}`).length,
      toolbar: toggle ? toggle.querySelectorAll(EYE).length : -1,
      tabLine: Array.from(right.querySelectorAll('[data-testid="document-tab"][data-preview-of] span')).map((e) => e.textContent.trim()).join('|'),
    };
  });
  check(`${tag}: the pane preview shows no eye icon - none in the pane, on its tab or in its view (the tab says "Preview" in words)`, eyes.pane === 0 && eyes.tab === 0 && eyes.view === 0 && /\|Preview$/.test(eyes.tabLine), JSON.stringify(eyes));
  check(`${tag}: the editor toolbar's own Preview button still has its eye`, eyes.toolbar === 1, JSON.stringify(eyes));

  // ---- typing in the editor pane reaches the preview by itself
  await typeAtEnd(page, 'left', '\n\nLive typed sentinel one.');
  s = await waitState(page, (x) => x.right && /Live typed sentinel one\./.test(x.right.sideText || ''), 4000);
  check(`${tag}: typing in the editor updates the preview in the other pane`, /Live typed sentinel one\./.test(s.right.sideText || '') && /Live typed sentinel one\./.test(s.left.editorText || ''), (s.right.sideText || '').slice(-160));
  check(`${tag}: the focus stays in the editor while it is typed in`, await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('[data-testid="documents-pane-left"] .sc-editor-cm')));

  // ---- the same output as the toolbar's Preview, and the toolbar button is what it was, beside a side preview
  const sideHtml = (await state(page)).right.sideHtml;
  const ownHtml = await toolbarPreviewUnchanged(`${tag}, toolbar Preview beside a side preview`, page, check, 'left');
  check(`${tag}: the side preview's HTML is the toolbar Preview's HTML of the same text`, !!sideHtml && sideHtml === ownHtml, JSON.stringify({ side: (sideHtml || '').length, own: (ownHtml || '').length }));

  // ---- the "Preview" menu item still toggles the document's own view, in its own pane
  await openTabMenu(page, 'left', A);
  await page.locator('.fixed button', { hasText: /^Preview$/ }).first().click();
  s = await waitState(page, (x) => x.left && x.left.ownPreviewHtml != null);
  check(`${tag}: the menu's "Preview" still shows the preview in the document's own pane`, s.left.ownPreviewHtml != null && s.right.previewTabs.length === 1 && s.left.documentTabs.length === 4, JSON.stringify({ own: s.left.ownPreviewHtml != null, right: s.right.tabs }));
  await openTabMenu(page, 'left', A);
  await page.locator('.fixed button', { hasText: /^Preview$/ }).first().click();
  s = await waitState(page, (x) => x.left && x.left.editorVisible);
  check(`${tag}: ... and again brings the editor back`, s.left.editorVisible && s.left.ownPreviewHtml == null);

  // ---- a second document's preview, then the first again: focused, not duplicated
  chosen = await chooseSidePreview(page, 'left', B);
  s = await waitState(page, (x) => x.right && x.right.sidePreviewOf === B && /Bravo heading/.test(x.right.sideText || ''));
  check(`${tag}: a second document's preview is a second tab of the right pane, in front (its text read from the stored copy: its tab is not the one being edited)`, s.right.previewTabs.join(',') === `${A},${B}` && s.right.sidePreviewOf === B && /Bravo heading/.test(s.right.sideText || ''), JSON.stringify(s.right.tabs));
  await page.locator(`${PANE('left')} .sc-editor-cm .cm-content`).click();
  chosen = await chooseSidePreview(page, 'left', A);
  s = await waitState(page, (x) => x.right && x.right.sidePreviewOf === A && x.right.sideFocused);
  check(`${tag}: choosing it again for the first document shows and focuses its preview, with no duplicate tab`, chosen.clicked && s.right.previewTabs.join(',') === `${A},${B}` && s.right.sidePreviewOf === A && s.right.activeTab === `preview:${A}` && s.right.sideFocused, JSON.stringify({ tabs: s.right.tabs, focused: s.right.sideFocused }));
  check(`${tag}: it still has the text typed before`, /Live typed sentinel one\./.test(s.right.sideText || ''), (s.right.sideText || '').slice(-120));
  chosen = await chooseSidePreview(page, 'left', A);
  s = await state(page);
  check(`${tag}: and once more: still two preview tabs`, s.right.previewTabs.join(',') === `${A},${B}`, JSON.stringify(s.right.tabs));

  // ---- a preview tab's own menu, and closing it by its close button
  labels = await openTabMenu(page, 'right', `preview:${B}`);
  check(`${tag}: a preview tab's menu is "Close Preview" only`, JSON.stringify(labels) === JSON.stringify(['Close Preview']), JSON.stringify(labels));
  await page.locator('[data-testid="tab-close-preview"]').click();
  s = await waitState(page, (x) => x.right && x.right.previewTabs.length === 1);
  check(`${tag}: "Close Preview" closes that preview only; the document's tab stays in the left pane`, s.right.previewTabs.join(',') === A && s.left.documentTabs.includes('Bravo notes'), JSON.stringify({ right: s.right.tabs, left: s.left.documentTabs }));

  // ---- the other pane's own tabs are untouched: a document in the right pane, then a preview beside it
  await openTabMenu(page, 'left', C);
  await page.locator('.fixed button', { hasText: /^Open in Right Side$/ }).first().click();
  s = await waitState(page, (x) => x.right && x.right.documentTabs.includes('Charlie notes') && x.right.editorVisible);
  check(`${tag}: a document moved to the right pane sits beside the preview tab, its editor in front`, s.right.documentTabs.join(',') === 'Charlie notes' && s.right.previewTabs.join(',') === A && s.right.editorVisible && s.right.sidePreviewOf === null && s.right.activeTab === C, JSON.stringify(s.right.tabs));
  chosen = await chooseSidePreview(page, 'left', A);
  s = await waitState(page, (x) => x.right && x.right.sidePreviewOf === A);
  check(`${tag}: the preview comes to the front of the right pane; the pane's document tab is still there`, s.right.sidePreviewOf === A && s.right.documentTabs.join(',') === 'Charlie notes' && s.right.previewTabs.join(',') === A && !s.right.editorVisible, JSON.stringify(s.right.tabs));
  await page.locator(`${PANE('right')} [data-testid="document-tab"][data-tab-id="${C}"]`).click({ position: { x: 24, y: 12 } });
  s = await waitState(page, (x) => x.right && x.right.editorVisible);
  check(`${tag}: its document tab brings its editor back with its text, the preview a tab behind it`, s.right.editorVisible && /Charlie heading/.test(s.right.editorText || '') && s.right.sidePreviewOf === null && s.right.previewTabs.join(',') === A, JSON.stringify(s.right.tabs));

  // ---- the menu of a right-pane tab: the other label, the other direction
  labels = await openTabMenu(page, 'right', C);
  check(`${tag}: a right tab's menu offers "Preview in Left Pane" after "Preview"`, !!labels && labels.includes('Preview in Left Pane') && labels.indexOf('Preview in Left Pane') === labels.indexOf('Preview') + 1 && !labels.includes('Preview in Right Pane'), JSON.stringify(labels));
  await closeMenu(page);
  const leftTabsBefore = (await state(page)).left.documentTabs;
  chosen = await chooseSidePreview(page, 'right', C);
  s = await waitState(page, (x) => x.left && x.left.sidePreviewOf === C && /Charlie heading/.test(x.left.sideText || ''));
  check(`${tag}: choosing it shows the document's preview in the LEFT pane, as a tab after that pane's documents`, chosen.label === 'Preview in Left Pane' && s.left.sidePreviewOf === C && s.left.previewTabs.join(',') === C && s.left.documentTabs.join(',') === leftTabsBefore.join(',') && /Charlie heading/.test(s.left.sideText || ''), JSON.stringify(s.left.tabs));
  await typeAtEnd(page, 'right', '\n\nRight pane sentinel two.');
  s = await waitState(page, (x) => x.left && /Right pane sentinel two\./.test(x.left.sideText || ''), 4000);
  check(`${tag}: typing in the right pane's editor updates the preview in the left pane`, /Right pane sentinel two\./.test(s.left.sideText || ''), (s.left.sideText || '').slice(-120));

  // ---- a document tab of the pane shows its editor again; the preview stays a tab
  await page.locator(`${PANE('left')} [data-testid="document-tab"][data-tab-id="${B}"]`).click({ position: { x: 24, y: 12 } });
  s = await waitState(page, (x) => x.left && x.left.editorVisible && /Bravo heading/.test(x.left.editorText || ''));
  check(`${tag}: a document tab of the left pane brings the editor back there; the preview stays a tab`, s.left.editorVisible && s.left.sidePreviewOf === null && s.left.previewTabs.join(',') === C && s.left.activeTab === B, JSON.stringify(s.left.tabs));

  // ---- a rename: the preview tab follows, the binding holds
  // (after the right pane's autosave: a reload of the documents list re-reads the right pane's document from the
  // stored copy, so a rename inside the autosave's second would drop what was just typed there - with or without
  // a side preview; that is the page's own behaviour, not this feature's, and not what this step is about)
  await sleep(1600);
  const renamed = await page.evaluate(async (id) => {
    const row = Array.from(document.querySelectorAll('.sc-row')).find((r) => /Charlie notes/.test(r.textContent));
    if (!row) return 'no sidebar row';
    const label = Array.from(row.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent.trim() === 'Charlie notes');
    (label || row).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    await new Promise((r) => setTimeout(r, 300));
    return document.activeElement && document.activeElement.tagName === 'INPUT' ? 'input' : `no input (${id})`;
  }, C);
  if (renamed === 'input') {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    await page.keyboard.type('Charlie renamed');
    await page.keyboard.press('Enter');
    s = await waitState(page, (x) => x.left && x.left.tabs.some((t) => t.previewOf === C && t.title === 'Charlie renamed'), 5000);
    check(`${tag}: after a rename the preview tab carries the new name and is still the same document's preview`, s.left.tabs.some((t) => t.previewOf === C && t.title === 'Charlie renamed') && s.right.documentTabs.includes('Charlie renamed'), JSON.stringify({ left: s.left.tabs, right: s.right.tabs }));
    await page.locator(`${PANE('left')} [data-testid="document-tab"][data-tab-id="preview:${C}"]`).click({ position: { x: 24, y: 12 } });
    s = await waitState(page, (x) => x.left && x.left.sidePreviewOf === C);
    check(`${tag}: ... and its preview tab shows the renamed document's text, sentinel included`, s.left.sidePreviewOf === C && /Right pane sentinel two\./.test(s.left.sideText || ''), (s.left.sideText || '').slice(-120));
  } else {
    check(`${tag}: the sidebar's inline rename opened`, false, renamed);
  }

  // ---- a reload: the panes, the previews and what was in front come back
  await sleep(1500);   // the autosave of the typed text
  const beforeReload = await state(page);
  await page.reload({ waitUntil: 'load' });
  await sleep(2200);
  s = await waitState(page, (x) => x.left && x.right && x.left.previewTabs.length === 1 && x.right.previewTabs.length === 1 && (x.left.sideText || x.left.editorVisible), 8000);
  check(`${tag}: after a reload both panes have their document tabs and their preview tabs again`, !!s.left && !!s.right && s.left.previewTabs.join(',') === C && s.right.previewTabs.join(',') === A && s.left.documentTabs.join(',') === beforeReload.left.documentTabs.join(',') && s.right.documentTabs.join(',') === beforeReload.right.documentTabs.join(','), JSON.stringify({ left: s.left && s.left.tabs, right: s.right && s.right.tabs }));
  s = await waitState(page, (x) => x.left && x.left.sidePreviewOf === C && /Right pane sentinel two\./.test(x.left.sideText || ''), 6000);
  check(`${tag}: the preview that was in front of the left pane is in front again, with the saved text`, s.left.sidePreviewOf === C && /Right pane sentinel two\./.test(s.left.sideText || ''), JSON.stringify({ of: s.left.sidePreviewOf, tail: (s.left.sideText || '').slice(-80) }));

  // ---- scroll sync: the preview follows the editor's scrolling, and never the other way round
  await page.locator(`${PANE('left')} [data-testid="document-tab"][data-tab-id="${D}"]`).click({ position: { x: 24, y: 12 } });
  await waitState(page, (x) => x.left && x.left.editorVisible && /Delta heading/.test(x.left.editorText || ''));
  chosen = await chooseSidePreview(page, 'left', D);
  s = await waitState(page, (x) => x.right && x.right.sidePreviewOf === D && /Delta heading/.test(x.right.sideText || ''));
  check(`${tag}: a long document's preview opens in the right pane at the top`, s.right.sidePreviewOf === D && s.right.sideScrollTop === 0, JSON.stringify({ of: s.right.sidePreviewOf, top: s.right.sideScrollTop }));
  const scrollEditor = (where) => page.evaluate(async (w) => { const s2 = document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface; if (w === 'middle') s2.scrollToLine(161); else s2.scrollTop = w === 'end' ? s2.scrollHeight : 0; await new Promise((r) => setTimeout(r, 400)); return s2.topVisibleLine(); }, where);
  const midLine = await scrollEditor('middle');
  s = await waitState(page, (x) => x.right && x.right.sideScrollTop > 200, 3000);
  const topBlock = await page.evaluate(() => { const v = document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview'); const top = v.getBoundingClientRect().top; const b = Array.from(v.querySelectorAll('[data-source-line]')).find((e) => e.getBoundingClientRect().bottom > top + 1); return b ? Number(b.getAttribute('data-source-line')) : null; });
  check(`${tag}: scrolling the editor to line ${midLine} scrolls the preview to that line's block (top block: line ${topBlock})`, s.right.sideScrollTop > 200 && topBlock != null && Math.abs(topBlock - midLine) <= 2, JSON.stringify({ midLine, topBlock, top: s.right.sideScrollTop }));
  await scrollEditor('end');
  s = await waitState(page, (x) => x.right && /The last delta paragraph/.test(x.right.sideText || '') && x.right.sideScrollTop > 1000, 3000);
  const atEnd = await page.evaluate(() => { const v = document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview'); return v.scrollTop + v.clientHeight >= v.scrollHeight - 3; });
  check(`${tag}: the editor at its end puts the preview at its end`, atEnd, JSON.stringify({ top: s.right.sideScrollTop }));
  await typeAtEnd(page, 'left', '\n\nEnd sentinel three.\n\nAnd a last line four.');
  s = await waitState(page, (x) => x.right && /And a last line four\./.test(x.right.sideText || ''), 4000);
  const typedInView = await page.evaluate(() => { const v = document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview'); const box = v.getBoundingClientRect(); const last = Array.from(v.querySelectorAll('p')).reverse().find((p) => /And a last line four\./.test(p.textContent)); const r = last ? last.getBoundingClientRect() : null; return { found: !!r, visible: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 }; });
  check(`${tag}: text typed at the end of the long document is in view in the preview (the block being typed is revealed as the preview grows)`, typedInView.found && typedInView.visible, JSON.stringify(typedInView));
  const editorTopBefore = await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface.scrollTop);
  await page.evaluate(() => { const v = document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview'); v.scrollTop = 300; });
  await sleep(500);
  const afterManual = await page.evaluate(() => ({ editor: document.querySelector('[data-testid="documents-pane-left"] .sc-editor-cm').editorSurface.scrollTop, preview: Math.round(document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview').scrollTop) }));
  check(`${tag}: scrolling the preview by hand moves neither the editor nor the preview back (one direction, no loop)`, afterManual.editor === editorTopBefore && afterManual.preview === 300, JSON.stringify({ editorTopBefore, afterManual }));
  await scrollEditor('top');
  s = await waitState(page, (x) => x.right && x.right.sideScrollTop === 0, 3000);
  check(`${tag}: the editor back at the top puts the preview back at the top`, s.right.sideScrollTop === 0, String(s.right.sideScrollTop));

  // ---- closing the source tab closes its preview (and nothing else)
  await page.locator(`${PANE('left')} [data-testid="document-tab"][data-tab-id="${D}"] button`).click({ force: true });
  s = await waitState(page, (x) => x.right && !x.right.previewTabs.includes(D));
  check(`${tag}: closing the document's tab closes its preview in the other pane; the other preview and the pane's own tab stay`, !s.right.previewTabs.includes(D) && s.right.previewTabs.join(',') === A && s.right.documentTabs.length === 1 && !s.left.documentTabs.includes('Delta long notes'), JSON.stringify({ left: s.left.tabs, right: s.right.tabs }));

  // ---- deleting the source document closes its preview
  const deleted = await page.evaluate(async () => {
    const row = Array.from(document.querySelectorAll('.sc-row')).find((r) => /Alpha notes/.test(r.textContent));
    if (!row) return 'no sidebar row';
    const r = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 20, clientY: r.top + 6, view: window }));
    await new Promise((res) => setTimeout(res, 300));
    const item = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Delete Document');
    if (!item) return 'no Delete Document item';
    item.click();
    await new Promise((res) => setTimeout(res, 400));
    const confirm = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent.trim() === 'Delete');
    if (!confirm) return 'no confirm button';
    confirm.click();
    return 'deleted';
  });
  s = await waitState(page, (x) => !x.right || !x.right.previewTabs.includes(A), 6000);
  check(`${tag}: deleting the document closes its tab and its preview (${deleted})`, deleted === 'deleted' && (!s.right || !s.right.previewTabs.includes(A)) && !s.left.documentTabs.includes('Alpha notes'), JSON.stringify({ left: s.left && s.left.tabs, right: s.right && s.right.tabs }));

  // ---- closing the last source: the preview goes, and with nothing left in a pane the split goes too
  const rightDoc = s.right && s.right.tabs.find((t) => !t.previewOf);
  if (rightDoc) await page.locator(`${PANE('right')} [data-testid="document-tab"][data-tab-id="${rightDoc.id}"] button`).click({ force: true });
  s = await waitState(page, (x) => !x.right && x.left && x.left.previewTabs.length === 0, 5000);
  check(`${tag}: closing the right pane's document closes its preview in the left pane, and the split with it: one full-width pane`, !s.right && !!s.left && s.left.previewTabs.length === 0 && s.left.documentTabs.join(',') === 'Bravo notes' && s.left.editorVisible, JSON.stringify({ left: s.left && s.left.tabs, right: s.right && s.right.tabs }));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('documentSidePreviews') || 'null'));
  check(`${tag}: nothing is left stored for the closed previews`, !!stored && stored.left.ids.length === 0 && stored.right.ids.length === 0, JSON.stringify(stored));
}

const PACE_DOCS = [
  { key: 'short', title: 'Foxtrot short notes', content: '# Foxtrot heading\n\nA short foxtrot paragraph.\n' },
  // above SIDE_PREVIEW_LIVE_CHARS (src/utils/sidePreview.js): long enough that it once waited for a pause in the typing
  { key: 'large', title: 'Echo large notes', content: `# Echo heading\n\n${Array.from({ length: 520 }, (_, i) => `Echo paragraph ${i + 1}: alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima.`).join('\n\n')}\n` },
];

/**
 * The pace of the live preview: a short document's preview is re-rendered WHILE it is typed, and so is a long
 * one (block by block, an update is cheap whatever the length). Seeds its own documents.
 */
export async function paceScenario(tag, page, check) {
  const ids = await seed(page, { docs: PACE_DOCS });
  const run = async (key) => {
    const id = String(ids[key]);
    await page.locator(`${PANE('left')} [data-testid="document-tab"][data-tab-id="${id}"]`).click({ position: { x: 24, y: 12 } });
    await waitState(page, (x) => x.left && x.left.activeTab === id && x.left.editorVisible && (x.left.editorText || '').length > 10);
    await chooseSidePreview(page, 'left', id);
    await waitState(page, (x) => x.right && x.right.sidePreviewOf === id && (x.right.sideText || '').length > 10);
    // every render of the preview, with how much of the typed word it showed
    await page.evaluate(() => {
      const view = document.querySelector('[data-testid="documents-pane-right"] [data-testid="side-preview"] .markdown-preview');
      window.__paceSeen = [];
      if (window.__paceObserver) window.__paceObserver.disconnect();
      window.__paceObserver = new MutationObserver(() => { const m = /PACE(x*)/.exec(view.textContent); const n = m ? m[1].length : -1; if (window.__paceSeen[window.__paceSeen.length - 1] !== n) window.__paceSeen.push(n); });
      window.__paceObserver.observe(view, { childList: true, subtree: true, characterData: true });
    });
    await typeAtEnd(page, 'left', '\n\nPACE');
    const started = Date.now();
    await page.keyboard.type('x'.repeat(16), { delay: 40 });
    const typedMs = Date.now() - started;
    const during = await page.evaluate(() => window.__paceSeen.slice());
    const s = await waitState(page, (x) => x.right && /PACEx{16}/.test(x.right.sideText || ''), 5000);
    const after = await page.evaluate(() => { window.__paceObserver.disconnect(); return window.__paceSeen.slice(); });
    return { during, after, typedMs, complete: /PACEx{16}/.test(s.right.sideText || ''), chars: (s.left.editorText || '').length };
  };
  const partial = (list) => list.filter((n) => n >= 0 && n < 16);
  const short = await run('short');
  check(`${tag}: a short document's preview is re-rendered while it is typed (it showed the word part-typed: ${JSON.stringify(short.during)})`, partial(short.during).length >= 2 && short.complete, JSON.stringify(short));
  const large = await run('large');
  // (a long document used to wait for the typing to pause; its preview is rendered block by block now, an update
  // costs a few milliseconds whatever the length, and the pace follows that cost: src/utils/sidePreview.js)
  check(`${tag}: a long document (${large.chars} characters) is followed while it is typed too: the preview showed the word part-typed (${JSON.stringify(large.during)}) during ${large.typedMs} ms of typing`, large.chars > 30000 && partial(large.during).length >= 1, JSON.stringify({ during: large.during, after: large.after, typedMs: large.typedMs }));
  check(`${tag}: ... and shows all of it when the typing stops`, large.complete && large.after.includes(16), JSON.stringify({ after: large.after }));
}
