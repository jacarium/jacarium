#!/usr/bin/env node
/**
 * Files: Auto save - the setting's logic (src/utils/filesAutoSave.js), without a browser:
 * the defaults; validation and clamping; which rule a file of N lines gets (the size tiers can only make
 * saving LESS frequent than the chosen mode, an explicit Off stays Off, a bigger file never saves more often
 * than a smaller one); the rule's name; counting lines.
 *
 * Run: node tests/files-autosave-settings.test.mjs
 */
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
