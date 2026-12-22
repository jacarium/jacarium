#!/usr/bin/env node
/**
 * Files: Auto save - the setting's logic (src/utils/filesAutoSave.js), without a browser:
 * the defaults; validation and clamping; which rule a file of N lines gets (the size tiers can only make
 * saving LESS frequent than the chosen mode, an explicit Off stays Off, a bigger file never saves more often
 * than a smaller one); the rule's name; counting lines.
 *
 * Run: node tests/files-autosave-settings.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 400) : ''}`); if (!ok) failed++; };

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const A = await import(path.join(REPO, 'src', 'utils', 'filesAutoSave.js'));
const { DEFAULT_FILES_AUTO_SAVE: D, normalizeFilesAutoSave: norm, effectiveRule: rule, ruleLabel, countLines } = A;
const brief = (r) => `${r.mode}${r.mode === 'afterDelay' ? `:${r.delay}` : ''}${r.tiered ? '*' : ''}`;

check('the default: After delay, 1000 ms; tiers above 20,000 (after 3 s), 100,000 (on focus change), 500,000 lines (off)', D.mode === 'afterDelay' && D.delay === 1000 && D.tiers.map((t) => `${t.lines}:${t.mode}:${t.delay}`).join() === '20000:afterDelay:3000,100000:onFocusChange:3000,500000:off:3000');
check('nothing stored, or rubbish, is the default', JSON.stringify(norm(null)) === JSON.stringify(norm(D)) && JSON.stringify(norm('x')) === JSON.stringify(norm(D)) && JSON.stringify(norm({ mode: 'sometimes', delay: 'soon', tiers: 'none' })) === JSON.stringify(norm(D)));
const clamped = norm({ mode: 'afterDelay', delay: 5, tiers: [{ lines: 10, mode: 'off', delay: 9e9 }, { lines: 9e9, mode: 'bogus', delay: -1 }] });
check('numbers are clamped to their ranges (delay 200-60000 ms, lines 1000-5,000,000), unknown modes fall back, the tiers are three and ascending', clamped.delay === 200 && clamped.tiers.length === 3 && clamped.tiers[0].lines === 1000 && clamped.tiers[0].delay === 60000 && clamped.tiers.map((t) => t.lines).join() === '1000,500000,5000000' && clamped.tiers.every((t) => ['afterDelay', 'onFocusChange', 'onWindowChange', 'off'].includes(t.mode)), JSON.stringify(clamped));

// the tiers at each threshold (the defaults)
check('up to 20,000 lines: the chosen mode', [0, 1, 20000].map((n) => brief(rule(D, n))).join() === 'afterDelay:1000,afterDelay:1000,afterDelay:1000');
check('above 20,000: after 3 s; above 100,000: on focus change; above 500,000: off - each marked as a size rule', [20001, 100000, 100001, 500000, 500001, 2000000].map((n) => brief(rule(D, n))).join() === 'afterDelay:3000*,afterDelay:3000*,onFocusChange*,onFocusChange*,off*,off*', [20001, 100000, 100001, 500000, 500001, 2000000].map((n) => brief(rule(D, n))).join());
check('the tier that applies is named', rule(D, 10).tier === -1 && rule(D, 30000).tier === 0 && rule(D, 200000).tier === 1 && rule(D, 600000).tier === 2);
// an explicit Off stays Off; a tier never makes saving MORE frequent
const off = { ...D, mode: 'off' };
check('an explicit Off stays Off for every size (no tier turns saving back on)', [1, 30000, 200000, 900000].every((n) => { const r = rule(off, n); return r.mode === 'off' && !r.tiered; }));
const onFocus = { ...D, mode: 'onFocusChange' };
check('with On focus change chosen, the "after 3 s" tier does not apply (it would save more often); the Off tier still does', brief(rule(onFocus, 30000)) === 'onFocusChange' && brief(rule(onFocus, 200000)) === 'onFocusChange' && brief(rule(onFocus, 600000)) === 'off*');
const slow = { ...D, delay: 10000 };
check('with a 10 s delay chosen, the 3 s tier does not shorten it', brief(rule(slow, 30000)) === 'afterDelay:10000' && brief(rule(slow, 200000)) === 'onFocusChange*');
const upsideDown = { ...D, tiers: [{ lines: 1000, mode: 'off', delay: 3000 }, { lines: 2000, mode: 'afterDelay', delay: 500 }, { lines: 3000, mode: 'onFocusChange', delay: 3000 }] };
check('a bigger file never saves more often than a smaller one, whatever the tiers say', [1500, 2500, 3500].every((n) => rule(upsideDown, n).mode === 'off'));
const window_ = { ...D, mode: 'onWindowChange' };
check('On window change is rarer than On focus change: that tier does not apply to it', brief(rule(window_, 200000)) === 'onWindowChange' && brief(rule(window_, 600000)) === 'off*');
check('the rule\'s name', ruleLabel(rule(D, 1)) === 'after 1 s' && ruleLabel(rule(D, 30000)) === 'after 3 s' && ruleLabel(rule(D, 200000)) === 'on focus change' && ruleLabel(rule(D, 600000)) === 'off' && ruleLabel({ mode: 'onWindowChange' }) === 'on window change' && ruleLabel({ mode: 'afterDelay', delay: 1500 }) === 'after 1.5 s');
check('countLines: the line breaks + 1, without splitting the text', countLines('') === 1 && countLines('a') === 1 && countLines('a\n') === 2 && countLines('a\nb\nc') === 3 && countLines('x\n'.repeat(100000)) === 100001);

// the status bar's note, per tier: what saves the file now, and the key that always does
{
  const note = A.statusNote;
  check('status bar, after a delay: "Auto save (3 s)" - the tier\'s own delay', note(rule(D, 30000), '⌘S') === 'Auto save (3 s)' && note({ mode: 'afterDelay', delay: 1500 }, '⌘S') === 'Auto save (1.5 s)' && note({ mode: 'afterDelay', delay: 10000 }, 'Ctrl+S') === 'Auto save (10 s)');
  check('status bar, on focus change: "Auto save on tab change or ⌘S" (Ctrl+S off a Mac)', note(rule(D, 200000), '⌘S') === 'Auto save on tab change or ⌘S' && note(rule(D, 200000), 'Ctrl+S') === 'Auto save on tab change or Ctrl+S');
  check('status bar, on window change: "Auto save on window change or ⌘S"', note({ mode: 'onWindowChange', delay: 3000 }, '⌘S') === 'Auto save on window change or ⌘S');
  check('status bar, off: "Auto save off (large file) – press ⌘S to save"', note(rule(D, 600000), '⌘S') === 'Auto save off (large file) – press ⌘S to save' && note(rule(D, 600000), 'Ctrl+S') === 'Auto save off (large file) – press Ctrl+S to save');
  check('the app\'s spelling "Auto save" in every one of them, and the key as the platform shows it', ['afterDelay', 'onFocusChange', 'onWindowChange', 'off'].every((mode) => note({ mode, delay: 3000 }, '⌘S').startsWith('Auto save ')) && (await import(path.join(REPO, 'src', 'utils', 'shortcuts.js'))).formatShortcut('Mod+KeyS', true) === '⌘S' && (await import(path.join(REPO, 'src', 'utils', 'shortcuts.js'))).formatShortcut('Mod+KeyS', false) === 'Ctrl+S');
  const page = fs.readFileSync(path.join(REPO, 'src', 'components', 'DocumentsPage.jsx'), 'utf8');
  check('the Documents page shows it for a rule the size chose, with the Save shortcut as it is bound', /rule && rule\.tiered \? statusNote\(rule, saveKeyLabel \|\| formatShortcut\('Mod\+KeyS'\)\)/.test(page) && /const saveKeyLabel = useShortcutLabel\('editor\.save'\)/.test(page));
}
// a sheet (a .jsheet file) is counted in ROWS: the rows of its tabs together, read from its text without parsing it
{
  const m = await import(path.join(REPO, 'src', 'utils', 'sheets', 'model.js'));
  const sheet = (rows) => ({ format: 'jacarium-sheet', version: 1, active: 0, tabs: rows.map((n, i) => ({ id: `t${i}`, name: `S${i}`, rows: n, cols: 26, cells: { A1: { v: 'the "rows":999999, of a text' }, [`A${n}`]: { v: 1 } }, widths: {}, ...(i === 0 ? { hidden: { rows: [3, 4] } } : {}) })) });
  const text = (rows) => m.serializeSheet(sheet(rows));
  check('the rows of a sheet: its tabs together', m.sheetRows(sheet([100])) === 100 && m.sheetRows(sheet([150000, 100, 60000])) === 210100 && m.sheetRows(null) === 0);
  check('...the same number from its text, without parsing it (a cell\'s text that says "rows": and the hidden rows are not counted)', m.sheetRowsOfText(text([100])) === 100 && m.sheetRowsOfText(text([150000, 100, 60000])) === 210100 && m.sheetRowsOfText('# a document\n"rows":5,') === 0 && m.sheetRowsOfText('') === 0);
  const tierOf = (rows) => brief(rule(D, m.sheetRowsOfText(text(rows))));
  check('the tiers of a sheet: up to 20,000 rows the chosen mode, above it after 3 s, above 100,000 on focus change, above 500,000 off', [[20000], [20001], [100001], [400000, 100000], [400000, 100001]].map(tierOf).join() === 'afterDelay:1000,afterDelay:3000*,onFocusChange*,onFocusChange*,off*', [[20000], [20001], [100001], [400000, 100000], [400000, 100001]].map(tierOf).join());
  check('the tier check does not parse the sheet: 500,000 rows are counted from the text in a few milliseconds', (() => { const big = text([500000]); const t = performance.now(); let n = 0; for (let i = 0; i < 20; i++) n = m.sheetRowsOfText(big); return n === 500000 && (performance.now() - t) / 20 < 50; })());
  const page = fs.readFileSync(path.join(REPO, 'src', 'components', 'DocumentsPage.jsx'), 'utf8');
  check('the Documents page counts a .jsheet file in rows - in its pane and as a background tab - and a sheet\'s editor losing the focus saves "on focus change"', /isSheetDocument\(id\) \? sheetRowsOfText\(text\) : countLines\(text\)/.test(page) && /effectiveRule\(filesAutoSaveRef\.current, linesOfText\(id, buffer\.content\)\)/.test(page) && /\.cm-editor, \[data-testid="sheet-editor"\]/.test(page));
}
// the settings say "lines/rows" - and are stored exactly as they were
{
  const ui = fs.readFileSync(path.join(REPO, 'src', 'components', 'common', 'modals', 'settings', 'FilesAutoSaveSettings.jsx'), 'utf8');
  const P = await import(path.join(REPO, 'src', 'utils', 'performanceSettings.js'));
  const field = P.PERFORMANCE_FIELDS.find((f) => f.id === 'largeDocumentLines');
  check('Settings > Editor "Files: Auto save": a tier is "Above (lines/rows)"; its id and what is stored (tiers[].lines) are unchanged', /label="Above \(lines\/rows\)"/.test(ui) && !/Above \(lines\)/.test(ui) && /files-autosave-tier-lines-\$\{i\}/.test(ui) && Object.keys(D.tiers[0]).join() === 'lines,mode,delay');
  check('Settings > Performance "Large document mode starts at": the unit is "lines/rows"; the id, the default and the range are unchanged', field.unit === 'lines/rows' && field.def === 500000 && field.min === 20000 && field.max === 5000000 && P.DEFAULT_PERFORMANCE.largeDocumentLines === 500000 && P.normalizePerformance({ largeDocumentLines: 250000 }).largeDocumentLines === 250000);
  check('no other unit says "lines" alone', P.PERFORMANCE_FIELDS.every((f) => f.unit !== 'lines'));
}

// the stored setting
check('nothing stored: the default is read', A.getFilesAutoSave().mode === 'afterDelay');
let notified = 0;
const unsubscribe = A.subscribeFilesAutoSave(() => { notified += 1; });
A.setFilesAutoSave((s) => ({ ...s, mode: 'off', delay: 123456 }));
check('a change is stored on this device (clamped), and listeners are told', JSON.parse(store.get(A.FILES_AUTO_SAVE_KEY)).mode === 'off' && JSON.parse(store.get(A.FILES_AUTO_SAVE_KEY)).delay === 60000 && notified === 1);
A.setFilesAutoSave((s) => ({ ...s, tiers: [{ lines: 5000, mode: 'off', delay: 3000 }, s.tiers[1], s.tiers[2]] }));
A.resetFilesAutoSaveForTests();
check('it is read back as stored', A.getFilesAutoSave().mode === 'off' && A.getFilesAutoSave().tiers[0].lines === 5000);
A.resetFilesAutoSaveTiers();
check('Reset to defaults restores the tiers and keeps the mode', A.getFilesAutoSave().mode === 'off' && JSON.stringify(A.getFilesAutoSave().tiers) === JSON.stringify(norm(D).tiers));
unsubscribe();

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
