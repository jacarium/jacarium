#!/usr/bin/env node
/**
 * Code completion in the editor's code mode (text files of the Files section
 * that are not Markdown) - in the real desktop app, over a folder in a temp
 * directory.
 *
 *   - suggestions: in a .js file a local variable and a keyword; in a .css
 *     file a property; in a .py file a keyword and a local name; in a .txt
 *     and a .yaml file the words of the file; a shell script its keyword
 *     list and the file's words;
 *   - keys: Ctrl+Space opens the list, the arrows move, Esc closes, and Tab
 *     OR Enter takes the suggestion - whichever the setting says; the other
 *     key keeps its own meaning;
 *   - the setting (Settings > Editor > Code completion) switches it off and
 *     on for the open editor; a very large file has it off (the Files size
 *     tiers);
 *   - Markdown is unchanged: no popup while typing, "/" opens the command
 *     menu; with "Suggest words in Markdown" on, words are suggested and the
 *     "/" menu still opens alone;
 *   - the popup is styled with the theme's tokens (light, dark, high
 *     contrast: readable text, the theme's surface and border) and placed by
 *     the shared caret-popup placement: below the caret, above it near the
 *     bottom of the window, inside the window near the right edge, in the
 *     right pane and at 150% Interface size;
 *   - the language of a file can be chosen from the status bar and is
 *     remembered for that file.
 *
 * SAFETY: only the temp directory this test creates is used; the native
 * folder picker and the trash are replaced in the app's main process.
 *
 * Run: node tests/documents-files-completion-electron.test.mjs
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchElectronApp, sleep } from './helpers/electron-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

const WORK = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'jacarium-files-completion-')));
const ROOT = path.join(WORK, 'Completion library');
const FIXTURE = {
  'app.js': 'const sampleCounter = 1;\nfunction sampleHelper(firstArgument) {\n  return firstArgument;\n}\n',
  'style.css': '.sample {\n  \n}\n',
  'tool.py': 'def sample_function(first_value):\n    return first_value\n\n',
  'notes.txt': 'alphabetical ordering of the extraordinary words\n',
  'config.yaml': 'deployment_name: sample\nreplicas: 2\n',
  'run.sh': '#!/bin/sh\nmy_variable=1\n',
  'README.md': '# Notes\n\nextraordinary alphabetical words\n\n',
  'big.txt': `${'wordy line of text\n'.repeat(1200)}`,
  'long.js': `${'// filler line\n'.repeat(120)}const bottomValue = 1;\n`,
  'data.unknownext': 'plain words here\n',
};
for (const [rel, text] of Object.entries(FIXTURE)) await fsp.mkdir(path.dirname(path.join(ROOT, rel)), { recursive: true }).then(() => fsp.writeFile(path.join(ROOT, rel), text));
const cleanup = () => fsp.rm(WORK, { recursive: true, force: true });   // this test's own temp directory

const launched = await launchElectronApp({ profilePrefix: 'electron-files-completion-' });
if (launched.skip) { console.log(`SKIP: ${launched.skip}`); await cleanup(); process.exit(0); }
const { app, page, close } = launched;

const tid = (id) => page.locator(`[data-testid="${id}"]`);
const waitFor = async (fn, ms = 8000, step = 100) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); } return last; };
const fileRow = (rel) => page.locator(`[data-testid="files-section"] .sc-row:has([data-file-path="${rel}"])`).first();
const inPane = (pane, fn, arg) => page.evaluate(({ source, a, p }) => { const el = document.querySelector(`[data-testid="documents-pane-${p}"] .sc-editor-cm`); if (!el || !el.editorSurface) return null; return (new Function('s', 'a', `return (${source})(s, a)`))(el.editorSurface, a); }, { source: fn.toString(), a: arg, p: pane });
const surface = (fn, arg) => inPane('left', fn, arg);
const editorValue = () => surface((s) => s.value);
const completionOf = () => page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"] .cm-content')?.dataset.completion || null);
const open = async (rel) => { await fileRow(rel).click(); return waitFor(async () => (await editorValue()) === null ? false : (await page.evaluate((n) => document.querySelector('[data-testid="documents-pane-left"]')?.firstElementChild?.textContent.includes(n), rel.split('/').pop())), 8000); };
/** Put the caret at the end (or at `offset`), then type as a keyboard does. */
const typeAt = async (text, { offset = -1, pane = 'left' } = {}) => {
  await inPane(pane, (s, at) => { s.focus(); const pos = at < 0 ? s.value.length : at; s.setSelectionRange(pos, pos); }, offset);
  await page.keyboard.type(text, { delay: 35 });
};
const popup = () => page.evaluate(() => {
  const el = document.querySelector('.sc-completion');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const selected = el.querySelector('li[aria-selected="true"]');
  const caret = (() => { const c = document.activeElement?.closest('.sc-editor-cm')?.editorSurface; if (!c) return null; const at = c.coordsAtPos(c.selectionStart); return at ? { top: at.top, bottom: at.bottom, left: at.left } : null; })();
  return {
    options: Array.from(el.querySelectorAll('li')).map((li) => li.querySelector('.cm-completionLabel')?.textContent || li.textContent),
    selected: selected ? (selected.querySelector('.cm-completionLabel')?.textContent || selected.textContent) : null,
    rect: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) },
    placement: el.dataset.placement || null,
    background: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, font: cs.fontFamily, position: cs.position,
    selectedBackground: selected ? getComputedStyle(selected).backgroundColor : null, selectedMark: selected ? getComputedStyle(selected).boxShadow : null, selectedColor: selected ? getComputedStyle(selected).color : null,
    window: { width: innerWidth, height: innerHeight },
    // (CodeMirror greys the list out while its sources are still answering the last keystroke: no key takes from it yet)
    settled: !el.classList.contains('cm-tooltip-autocomplete-disabled'),
    caret,
    inBody: el.parentElement?.parentElement === document.body || el.parentElement === document.body,
  };
});
// (shown, placed and settled - and past CodeMirror's 75 ms guard against a key that was meant for the text taking a suggestion that has only just appeared)
const shown = async (ms = 4000) => { const first = await waitFor(async () => { const p = await popup(); return p && p.options.length && p.rect.left > -1000 && p.settled ? p : null; }, ms); if (!first) return first; await sleep(180); return (await popup()) || first; };
const hidden = async (ms = 1200) => { await sleep(ms); return (await popup()) === null; };
const escape = async () => { await page.keyboard.press('Escape'); await sleep(150); };
const setSettings = (patch) => page.evaluate(async (p) => { const m = await import('/src/utils/codeEditorSettings.js'); m.setCodeEditor(p); return m.getCodeEditor(); }, patch);
const setAutoSave = (settings) => page.evaluate(async (s) => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave((old) => ({ ...old, ...s })); }, settings);
const luminance = (rgb) => { const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const inside = (p) => p.rect.left >= 0 && p.rect.top >= 0 && p.rect.right <= p.window.width && p.rect.bottom <= p.window.height;

try {
  const stubbed = await app.evaluate(({ dialog, shell }, { root }) => {
    global.__filesTest = { picks: [root], trashed: [] };
    dialog.showOpenDialog = async () => { const pick = global.__filesTest.picks.shift(); return pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] }; };
    dialog.showMessageBoxSync = () => 1;   // (a quit prompt: Don't Save)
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
  await fileRow('app.js').waitFor({ timeout: 10000 });
  await setAutoSave({ mode: 'off' });   // (nothing is written while the test types)

  const defaults = await page.evaluate(async () => (await import('/src/utils/codeEditorSettings.js')).getCodeEditor());
  check('the defaults: completion on for code files, Tab accepts, no word suggestions in Markdown', defaults.completion === true && defaults.acceptWith === 'tab' && defaults.markdownWords === false, JSON.stringify(defaults));

  // === JavaScript: a local variable and a keyword ================================================================
  check('app.js opens', (await open('app.js')) === true);
  check('its completion is the language\'s own', (await waitFor(async () => (await completionOf()) === 'language', 8000)) === true, await completionOf());
  await typeAt('sampleC');
  let p = await shown();
  check('.js: a local variable is suggested (the names in scope)', !!p && p.options.includes('sampleCounter'), JSON.stringify(p?.options));
  check('the popup is in <body>, position fixed, below the caret\'s line, inside the window', !!p && p.position === 'fixed' && p.inBody && p.placement === 'below' && !!p.caret && p.rect.top >= p.caret.bottom && inside(p), JSON.stringify(p));
  await page.keyboard.press('Tab');
  check('Tab takes the suggestion (the default accept key)', (await waitFor(async () => (await editorValue()) === `${FIXTURE['app.js']}sampleCounter`, 3000)) === true && (await popup()) === null, await editorValue());
  await typeAt('\nretu');
  p = await shown();
  check('.js: a keyword is suggested', !!p && p.options.includes('return'), JSON.stringify(p?.options));
  await page.keyboard.press('Enter');
  check('Enter keeps its own meaning while Tab is the accept key: a new line, nothing inserted', (await waitFor(async () => (await editorValue()) === `${FIXTURE['app.js']}sampleCounter\nretu\n`, 3000)) === true, JSON.stringify(await editorValue()));
  // Ctrl+Space, the arrows, Escape
  await typeAt('sampleH');
  await shown();
  await escape();
  check('Esc closes the list and leaves the text', (await popup()) === null && (await editorValue()).endsWith('sampleH'));
  await page.keyboard.press('Control+Space');
  p = await shown();
  check('Ctrl+Space opens it again', !!p && p.options.includes('sampleHelper'), JSON.stringify(p?.options));
  await escape();
  await typeAt('\nsample');
  p = await shown();
  const first = p?.selected;
  await page.keyboard.press('ArrowDown');
  await sleep(150);
  const second = (await popup())?.selected;
  await page.keyboard.press('ArrowUp');
  await sleep(150);
  check('the arrows move through the list', !!first && !!second && first !== second && (await popup())?.selected === first, `${first} / ${second}`);
  // accept with Enter
  await setSettings({ acceptWith: 'enter' });
  await sleep(500);
  await escape();
  await typeAt('C');
  p = await shown();
  const before = await editorValue();
  await page.keyboard.press('Enter');
  check('with "Accept with: Enter", Enter takes the suggestion', (await waitFor(async () => (await editorValue()) === before.replace(/sampleC$/, 'sampleCounter'), 3000)) === true, (await editorValue()).slice(-40));
  await setSettings({ acceptWith: 'tab' });
  await sleep(400);

  // === CSS: a property ===========================================================================================
  check('style.css opens', (await open('style.css')) === true);
  await waitFor(async () => (await completionOf()) === 'language', 8000);
  await typeAt('backgr', { offset: FIXTURE['style.css'].indexOf('  \n') + 2 });
  p = await shown();
  check('.css: a property is suggested', !!p && p.options.includes('background-color') && p.options.includes('background'), JSON.stringify(p?.options.slice(0, 8)));
  await escape();

  // === Python: a keyword and a local name ============================================================================
  check('tool.py opens', (await open('tool.py')) === true);
  await waitFor(async () => (await completionOf()) === 'language', 8000);
  await typeAt('impo');
  p = await shown();
  check('.py: a keyword is suggested', !!p && p.options.includes('import'), JSON.stringify(p?.options.slice(0, 8)));
  await escape();
  await typeAt('\nsample_f');
  p = await shown();
  check('.py: a name defined in the file is suggested', !!p && p.options.includes('sample_function'), JSON.stringify(p?.options));
  await escape();

  // === plain text, YAML, a shell script, an unknown extension: the words of the file ===============================
  check('notes.txt opens', (await open('notes.txt')) === true);
  await waitFor(async () => (await completionOf()) === 'words', 8000);
  await typeAt('extraor');
  p = await shown();
  check('.txt: the words of the file are suggested', !!p && p.options.includes('extraordinary') && (await completionOf()) === 'words', JSON.stringify(p?.options));
  await escape();
  check('config.yaml opens', (await open('config.yaml')) === true);
  await waitFor(async () => (await completionOf()) === 'words', 8000);
  await typeAt('deploy');
  p = await shown();
  check('.yaml: the words of the file are suggested (no completion source of its own)', !!p && p.options.includes('deployment_name'), JSON.stringify(p?.options));
  await escape();
  check('run.sh opens', (await open('run.sh')) === true);
  await waitFor(async () => (await completionOf()) === 'keywords', 8000);
  await typeAt('my_var');
  p = await shown();
  check('a shell script: its keyword list, and the words of the file too', (await completionOf()) === 'keywords' && !!p && p.options.includes('my_variable'), JSON.stringify(p?.options));
  await escape();
  check('data.unknownext opens (an unknown extension is plain text)', (await open('data.unknownext')) === true && (await tid('status-bar-language').textContent()) === 'Plain Text');
  await typeAt('pla');
  p = await shown();
  check('...with the words of the file', !!p && p.options.includes('plain'), JSON.stringify(p?.options));
  await escape();

  // === the setting =====================================================================================================
  await setSettings({ completion: false });
  check('Code completion off: the open editor follows at once', (await waitFor(async () => (await completionOf()) === 'off', 4000)) === true);
  await typeAt(' wor');
  check('...and nothing is suggested while typing, nor with Ctrl+Space', (await hidden()) === true && (await page.keyboard.press('Control+Space'), await hidden(600)) === true);
  await setSettings({ completion: true });
  check('...on again: suggestions are back', (await waitFor(async () => (await completionOf()) === 'words', 4000)) === true);
  await typeAt('d');
  check('...', !!(await shown()));
  await escape();

  // === a very large file: off ======================================================================================
  await setAutoSave({ tiers: [{ lines: 500, mode: 'afterDelay', delay: 3000 }, { lines: 1000, mode: 'onFocusChange', delay: 3000 }, { lines: 500000, mode: 'off', delay: 3000 }] });
  check('big.txt opens', (await open('big.txt')) === true);
  check('a file above the size tier (here 1,000 lines) has completion off', (await waitFor(async () => (await completionOf()) === 'off', 6000)) === true, await completionOf());
  await typeAt('word');
  check('...nothing is suggested in it', (await hidden()) === true);
  await page.evaluate(async () => { const m = await import('/src/utils/filesAutoSave.js'); m.setFilesAutoSave({ ...m.DEFAULT_FILES_AUTO_SAVE, mode: 'off' }); });

  // === Markdown is unchanged ========================================================================================
  check('README.md opens', (await open('README.md')) === true);
  await typeAt('extraor');
  check('Markdown: no completion popup while typing', (await hidden()) === true && (await completionOf()) === null);
  await typeAt('\n/');
  check('Markdown: "/" opens the command menu', (await waitFor(async () => (await tid('slash-menu').count()) === 1, 4000)) === true && (await popup()) === null);
  await escape();
  await setSettings({ markdownWords: true });
  await sleep(700);
  await typeAt('\nalphab');
  p = await shown();
  check('with "Suggest words in Markdown" on: the words of the document are suggested', !!p && p.options.includes('alphabetical'), JSON.stringify(p?.options));
  await escape();
  await typeAt('\n/ca');
  await sleep(700);
  check('...and "/" still opens the command menu alone: the two never show together', (await tid('slash-menu').count()) === 1 && (await popup()) === null);
  await escape();
  await setSettings({ markdownWords: false });
  await sleep(500);
  await typeAt('\nalphab');
  check('off again: Markdown has no popup', (await hidden()) === true);

  // === the popup's look: the theme's tokens in light, dark and high contrast ============================================
  check('app.js opens again', (await open('app.js')) === true);
  await waitFor(async () => (await completionOf()) === 'language', 8000);
  const look = async () => {
    await escape();
    await typeAt('\nsample');
    const got = await shown();
    const tokens = await page.evaluate(() => { const probe = document.createElement('div'); probe.style.cssText = 'background: var(--os-card); border: 1px solid var(--os-border); color: var(--os-text-primary); position: fixed; left: -99px;'; document.body.appendChild(probe); const cs = getComputedStyle(probe); const out = { card: cs.backgroundColor, border: cs.borderTopColor, text: cs.color }; probe.remove(); return out; });
    return { got, tokens };
  };
  const looks = [
    ['light', async () => {}],
    ['dark', async () => { await page.evaluate(() => document.documentElement.classList.add('dark')); }],
    ['high contrast', async () => { await page.evaluate(async () => { document.documentElement.classList.remove('dark'); (await import('/src/utils/readingAids.js')).saveReadingAids({ highContrast: true }); }); }],
  ];
  const backgrounds = [];
  for (const [name, apply] of looks) {
    await apply();
    await sleep(400);
    const { got, tokens } = await look();
    backgrounds.push(got?.background);
    check(`${name}: the popup takes the theme's surface, border and text tokens`, !!got && got.background === tokens.card && got.border === tokens.border && got.color === tokens.text, JSON.stringify({ got: got && { background: got.background, border: got.border, color: got.color }, tokens }));
    check(`${name}: its text is readable (4.5:1 or more), the selected row too - marked by a bar at its start - in the editor's mono face`, !!got && contrast(got.color, got.background) >= 4.5 && !!got.selectedBackground && contrast(got.selectedColor, got.selectedBackground) >= 4.5 && /inset/.test(got.selectedMark || '') && /mono/i.test(got.font), JSON.stringify(got && { c: contrast(got.color, got.background).toFixed(2), s: contrast(got.selectedColor, got.selectedBackground).toFixed(2), font: got.font, background: got.background, selectedBackground: got.selectedBackground, selectedColor: got.selectedColor }));
  }
  check('the popup really changes with the theme (light and dark differ)', backgrounds[0] !== backgrounds[1], JSON.stringify(backgrounds));
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).resetReadingAids(); document.documentElement.classList.remove('dark'); });
  await sleep(300);
  await escape();

  // === the popup's place ===========================================================================================
  check('long.js opens', (await open('long.js')) === true);
  await waitFor(async () => (await completionOf()) === 'language', 8000);
  await surface((s) => { s.scrollTop = s.scrollHeight; });
  await typeAt('\nbottomV');
  p = await shown();
  check('near the bottom of the window the popup opens ABOVE the caret\'s line and stays inside the window', !!p && p.placement === 'above' && !!p.caret && p.rect.bottom <= p.caret.top && inside(p), JSON.stringify(p && { rect: p.rect, caret: p.caret, window: p.window, placement: p.placement }));
  await escape();
  // near the right edge: a long line without wrapping
  await setSettings({ wordWrap: false });
  await sleep(300);
  await typeAt(`\n${' '.repeat(400)}bottomV`);
  p = await shown();
  check('near the right edge it stays inside the window', !!p && inside(p), JSON.stringify(p && { rect: p.rect, window: p.window }));
  await escape();
  await setSettings({ wordWrap: true });
  // at 150% Interface size
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).saveReadingAids({ interfaceScale: 150 }); });
  await sleep(500);
  await surface((s) => { s.scrollTop = s.scrollHeight; });
  await typeAt('\nbottomV');
  p = await shown();
  check('at 150% Interface size it is still placed from the caret and inside the window', !!p && inside(p) && !!p.caret && (p.placement === 'above' ? p.rect.bottom <= p.caret.top : p.rect.top >= p.caret.bottom), JSON.stringify(p && { rect: p.rect, caret: p.caret, window: p.window, placement: p.placement }));
  await escape();
  await page.evaluate(async () => { (await import('/src/utils/readingAids.js')).resetReadingAids(); });
  await sleep(400);
  // in the right pane
  await fileRow('tool.py').click({ button: 'right' });
  await tid('files-context-menu').waitFor({ timeout: 4000 });
  await page.locator('[data-testid="files-context-menu"] button', { hasText: 'Open in Right Side' }).click();
  await waitFor(async () => (await inPane('right', (s) => s.value)) != null, 8000);
  await waitFor(() => page.evaluate(() => document.querySelector('[data-testid="documents-pane-right"] .cm-content')?.dataset.completion === 'language'), 8000);
  await typeAt('\nsample_f', { pane: 'right' });
  p = await shown();
  const rightPane = await page.evaluate(() => { const r = document.querySelector('[data-testid="documents-pane-right"]').getBoundingClientRect(); return { left: r.left, right: r.right }; });
  check('in the right pane: suggested there, placed at that pane\'s caret, inside the window', !!p && p.options.includes('sample_function') && inside(p) && p.rect.left >= rightPane.left - 1 && !!p.caret && p.caret.left >= rightPane.left, JSON.stringify(p && { rect: p.rect, caret: p.caret, rightPane }));
  await escape();

  // === the language of a file, chosen from the status bar ================================================================
  await fileRow('data.unknownext').click();
  await waitFor(async () => (await editorValue()) === FIXTURE['data.unknownext'] || ((await editorValue()) || '').startsWith('plain words'), 6000);
  await page.locator('[data-testid="documents-pane-left"] .cm-content').click();   // (the left pane is the active one again)
  await waitFor(async () => (await tid('status-bar-language').textContent()) === 'Plain Text', 6000);
  const options = await tid('status-bar-language-select').evaluate((el) => Array.from(el.options).map((o) => o.textContent));
  check('the status bar\'s language is a list of every language: Auto, Plain Text, then the registry (over 100)', options[0] === 'Auto (Plain Text)' && options[1] === 'Plain Text' && options.length > 100 && options.includes('Python') && options.includes('Rust') && options.includes('Dockerfile'), `${options.length}: ${options.slice(0, 5).join(', ')}`);
  await tid('status-bar-language-select').selectOption({ label: 'Python' });
  check('choosing a language switches the file to it: the status bar and the grammar', (await waitFor(async () => (await tid('status-bar-language').textContent()) === 'Python' && (await page.evaluate(() => document.querySelector('[data-testid="documents-pane-left"] .cm-content')?.dataset.language)) === 'python', 8000)) === true, await tid('status-bar-language').textContent());
  await fileRow('notes.txt').click();
  await waitFor(async () => (await tid('status-bar-language').textContent()) === 'Plain Text', 6000);
  await fileRow('data.unknownext').click();
  await sleep(300);
  await page.locator('[data-testid="documents-pane-left"] .cm-content').click();
  check('the choice is remembered for that file', (await waitFor(async () => (await tid('status-bar-language').textContent()) === 'Python', 6000)) === true && (await page.evaluate(() => JSON.parse(localStorage.getItem('codeLanguageChoices'))['data.unknownext'])) === 'Python');
  await tid('status-bar-language-select').selectOption('__auto');
  check('"Auto" goes back to what the file\'s name says', (await waitFor(async () => (await tid('status-bar-language').textContent()) === 'Plain Text', 6000)) === true);
} catch (error) {
  failed += 1;
  console.log(`FAIL: the run stopped: ${error && error.stack ? error.stack : error}`);
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'jacarium-files-completion-failure.png') }); console.log(`(screenshot: ${path.join(os.tmpdir(), 'jacarium-files-completion-failure.png')})`); } catch { /* no window */ }
} finally {
  await close();
  await cleanup();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
