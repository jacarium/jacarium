#!/usr/bin/env node
/**
 * Settings > Performance (src/utils/performanceSettings.js): the numbers the Documents editor and its preview
 * are tuned by, read from one module. In jsdom:
 *
 *   1. NO DEFAULT CHANGED: with nothing stored every value is the constant it replaces - compared with the
 *      constants themselves, which stay in their modules as the defaults - and what the tuned code answers is
 *      what it answered before: the side preview's pace over a grid of document lengths and update costs
 *      against the formula as it was written with the constants, the collaborators' delay, the large-document
 *      decision;
 *   2. what is stored is validated: numbers out of range go to the nearest bound, anything else to the default,
 *      whole numbers stay whole, the "costly" bound never under the "cheap" one, unknown keys are dropped; a
 *      store that cannot be parsed, or holds something that is not an object, is the defaults;
 *   3. each control at the top of the category changes what it says: "Preview update speed" the pace (and reads
 *      back as the choice made; a pace set by hand reads "custom"), "Live side preview while typing" off makes
 *      every update wait for a pause, "Large document mode starts at" moves the large-document decision, "Use a
 *      background thread" off makes the renderer lex the document itself;
 *   4. the advanced numbers reach the code they tune: the virtual preview's page size, how many pages stay
 *      filled, the pace's bounds, the collaborators' delay, the export's slice;
 *   5. Reset puts everything back and stores nothing; a change is kept across a reload (read again from the
 *      store) and told to whoever subscribed; a change in another window (the storage event) is picked up.
 *
 * The category itself, in real engines: tests/performance-settings-live.test.mjs.
 * Run: node tests/performance-settings.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker } from './helpers/jsdom-documents-env.mjs';
import { previewPerfFixture } from './helpers/preview-perf-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('performance-settings', { entry: path.join(here, 'helpers', 'performance-settings-entry.mjs') });
const { settings: S, side, chunks, virtual, markdown, mermaid, sectionPath } = mod;
const { document } = window;
const store = window.localStorage;
const fresh = () => { store.removeItem(S.PERFORMANCE_KEY); S.reloadPerformance(); };

// ---- 1. no default changed
fresh();
{
  const d = S.DEFAULT_PERFORMANCE;
  const pairs = [
    ['virtualFromBlocks', virtual.VIRTUAL_MIN_BLOCKS, 3000], ['pageBlocks', virtual.PAGE_BLOCKS, 100], ['maxFilledPages', virtual.MAX_FILLED, 24], ['bufferViews', virtual.BUFFER_VIEWS, 1.5],
    ['backgroundFromChars', markdown.INDEX_FROM_CHARS, 2000000],
    ['largeDocumentLines', chunks.HUGE_PREVIEW_LINES, 500000], ['largeDocumentChars', chunks.HUGE_PREVIEW_CHARS, 20000000],
    ['paceFastMs', side.SIDE_PREVIEW_FAST_MS, 80], ['paceLiveMs', side.SIDE_PREVIEW_LIVE_MS, 120], ['pacePauseMs', side.SIDE_PREVIEW_PAUSE_MS, 300], ['paceCheapCostMs', side.SIDE_PREVIEW_CHEAP_COST, 12], ['paceHeavyCostMs', side.SIDE_PREVIEW_HEAVY_COST, 40],
    ['diagramDelayMs', mermaid.MERMAID_EDIT_DELAY, 400], ['sectionLineLargeChars', sectionPath.SECTION_PATH_LARGE_CHARS, 300000], ['sectionLineDelayMs', sectionPath.SECTION_PATH_LARGE_DELAY, 150],
  ];
  const wrong = pairs.filter(([id, constant, literal]) => d[id] !== constant || constant !== literal).map(([id, constant, literal]) => `${id}: default ${d[id]}, constant ${constant}, was ${literal}`);
  check(`the defaults are the constants they replace, and the constants are what they were (${pairs.length} of them)`, wrong.length === 0, wrong.join('; '));
  check('the defaults that had no named constant are the numbers that stood in the code: the costly wait 12 times the cost and at most 2000 ms, the collaborators\' delay at most 2000 ms, the export\'s slice 24 ms; both switches on', d.paceHeavyFactor === 12 && d.paceHeavyCapMs === 2000 && d.remoteDelayMaxMs === 2000 && d.exportSliceMs === 24 && d.backgroundThread === true && d.liveSidePreview === true);
  check('every setting has a default, and nothing is stored', JSON.stringify(S.performanceSettings()) === JSON.stringify(d) && store.getItem(S.PERFORMANCE_KEY) === null && Object.keys(d).length === S.PERFORMANCE_FIELDS.length + 2);
  check('every number has a range its default lies in, a step, a unit, a label and an explanation', S.PERFORMANCE_FIELDS.every((f) => f.min <= f.def && f.def <= f.max && f.step > 0 && f.unit && f.label && f.hint && ['live', 'reopen'].includes(f.applies) && S.PERFORMANCE_GROUPS.some((g) => g.id === f.group)));
  // the pace as it was written with the constants
  const before = (chars, costMs = null) => {
    const n = Number(chars) || 0;
    const huge = n <= 200000 ? 0 : Math.min(2000, Math.round(n / 2000));
    const cost = Number.isFinite(costMs) && costMs >= 0 ? costMs : null;
    if (cost !== null) {
      if (cost <= 12) return { wait: 80, trailing: false };
      if (cost <= 40) return { wait: Math.max(120, Math.round(cost * 5)), trailing: false };
      // (one rule added since: never sooner than twice the update's cost - it only shows above 1000 ms, where
      // the two-second cap used to let a render of several seconds run after every short pause)
      return { wait: Math.max(Math.min(2000, Math.max(300, Math.round(cost * 12))), Math.round(cost * 2)), trailing: true };
    }
    if (huge) return { wait: Math.max(300, huge), trailing: true };
    if (n <= 30000) return { wait: 120, trailing: false };
    return { wait: 300, trailing: false };
  };
  const LENGTHS = [0, 1, 2000, 30000, 30001, 120000, 200000, 200001, 600000, 3000000, 20000001, 1e9, 'x', undefined];
  const COSTS = [null, undefined, 0, 1, 11.9, 12, 12.1, 25, 39.9, 40, 40.1, 60, 90, 166, 167, 500, 5000, -1, NaN, 'x'];
  const off = [];
  for (const n of LENGTHS) for (const c of COSTS) { const a = JSON.stringify(side.sidePreviewSchedule(n, c)); const b = JSON.stringify(before(n, c)); if (a !== b) off.push(`${n},${c}: ${a} was ${b}`); }
  check(`the side preview's pace is what it was for every length and cost tried (${LENGTHS.length * COSTS.length} combinations)`, off.length === 0, off.slice(0, 4).join('; '));
  const delays = [0, 1000, 200000, 200001, 400000, 3000000, 4000000, 4000001, 1e9].map((n) => [n, chunks.previewRenderDelay(n), n <= 200000 ? 0 : Math.min(2000, Math.round(n / 2000))]);
  check('the collaborators\' delay is what it was', delays.every(([, now, was]) => now === was), JSON.stringify(delays));
  const lines = (n) => 'x\n'.repeat(n);
  check('a document is "large" exactly where it was: over 500,000 lines or over 20,000,000 characters', chunks.hugePreview(lines(499999)).huge === false && chunks.hugePreview(lines(500000)).huge === true && chunks.hugePreview('x'.repeat(20000000)).huge === false && chunks.hugePreview('x'.repeat(20000001)).huge === true && chunks.hugePreview(lines(499999)).lines === 500000);
}

// ---- 2. what is stored is validated
{
  const n = S.normalizePerformance;
  const d = S.DEFAULT_PERFORMANCE;
  check('numbers out of range go to the nearest bound', n({ virtualFromBlocks: 1 }).virtualFromBlocks === 200 && n({ virtualFromBlocks: 1e12 }).virtualFromBlocks === 100000 && n({ paceFastMs: -5 }).paceFastMs === 16 && n({ bufferViews: 99 }).bufferViews === 5 && n({ remoteDelayMaxMs: -1 }).remoteDelayMaxMs === 0);
  check('what is not a number is the default: text, null, an object, a list, NaN, Infinity, a boolean', ['abc', null, {}, [], NaN, Infinity, -Infinity, true, undefined, ''].every((bad) => n({ pageBlocks: bad }).pageBlocks === d.pageBlocks && n({ bufferViews: bad }).bufferViews === d.bufferViews));
  check('a number written as text is taken; whole numbers stay whole, the screens keep one decimal', n({ pageBlocks: '250' }).pageBlocks === 250 && n({ pageBlocks: 149.6 }).pageBlocks === 150 && n({ bufferViews: 2.26 }).bufferViews === 2.3 && n({ bufferViews: '2' }).bufferViews === 2);
  check('the switches are true or false, nothing else', n({ backgroundThread: 'no' }).backgroundThread === true && n({ backgroundThread: 0 }).backgroundThread === true && n({ backgroundThread: false }).backgroundThread === false && n({ liveSidePreview: false }).liveSidePreview === false);
  check('"costly" is never under "cheap"', n({ paceCheapCostMs: 80, paceHeavyCostMs: 20 }).paceHeavyCostMs === 80);
  check('unknown keys are dropped; nothing, text, a list: the defaults', !('evil' in n({ evil: 1 })) && [null, undefined, 'x', 7, [1, 2]].every((bad) => JSON.stringify(n(bad)) === JSON.stringify(d)));
  for (const raw of ['{not json', '"text"', '[1,2]', 'null', '']) { store.setItem(S.PERFORMANCE_KEY, raw); S.reloadPerformance(); if (JSON.stringify(S.performanceSettings()) !== JSON.stringify(d)) check(`a store holding ${raw} is the defaults`, false); }
  check('a store that cannot be parsed, or holds no object, is the defaults', true);
  store.setItem(S.PERFORMANCE_KEY, JSON.stringify({ virtualFromBlocks: -3, pageBlocks: 'many', maxFilledPages: 1e9, liveSidePreview: 'yes', paceFastMs: 60 }));
  S.reloadPerformance();
  const read = S.performanceSettings();
  check('a store edited by hand: each value brought into its range or to its default, the valid one kept', read.virtualFromBlocks === 200 && read.pageBlocks === 100 && read.maxFilledPages === 200 && read.liveSidePreview === true && read.paceFastMs === 60);
  check('the settings in use cannot be changed in place', Object.isFrozen(read));
  fresh();
}

// ---- 3. the controls at the top
{
  check('with the defaults, "Preview update speed" reads Balanced', S.previewSpeedOf(S.performanceSettings()) === 'balanced');
  const balanced = [side.sidePreviewSchedule(120000, 4), side.sidePreviewSchedule(120000, 25), side.sidePreviewSchedule(120000, 90)];
  S.setPreviewSpeed('responsive');
  const responsive = [side.sidePreviewSchedule(120000, 4), side.sidePreviewSchedule(120000, 25), side.sidePreviewSchedule(120000, 90), side.sidePreviewSchedule(120000, 50)];
  check('Responsive: reads back as Responsive; cheap updates come sooner, a 50 ms update still follows the typing, a costly one waits less', S.previewSpeedOf(S.performanceSettings()) === 'responsive' && responsive[0].wait < balanced[0].wait && responsive[3].trailing === false && responsive[2].trailing === true && responsive[2].wait < balanced[2].wait, JSON.stringify({ balanced, responsive }));
  S.setPreviewSpeed('saver');
  const saver = [side.sidePreviewSchedule(120000, 4), side.sidePreviewSchedule(120000, 25), side.sidePreviewSchedule(120000, 90), side.sidePreviewSchedule(120000, 30)];
  check('Battery saver: reads back as Battery saver; every update comes later, a 30 ms update already waits for a pause, a costly one waits longer', S.previewSpeedOf(S.performanceSettings()) === 'saver' && saver[0].wait > balanced[0].wait && saver[3].trailing === true && saver[2].wait > balanced[2].wait, JSON.stringify({ balanced, saver }));
  S.setPreviewSpeed('responsive');
  check('no speed makes a costly update run more often than it costs: at Responsive (a cap of 1500 ms) an update that costs 8 s still waits for a 16 s pause', JSON.stringify(side.sidePreviewSchedule(60000000, 8000)) === JSON.stringify({ wait: 16000, trailing: true }) && side.sidePreviewSchedule(120000, 700).wait === 1500);
  S.setPreviewSpeed('balanced');
  check('Balanced: the defaults again, the pace as it was', S.previewSpeedOf(S.performanceSettings()) === 'balanced' && JSON.stringify([side.sidePreviewSchedule(120000, 4), side.sidePreviewSchedule(120000, 25), side.sidePreviewSchedule(120000, 90)]) === JSON.stringify(balanced));
  S.savePerformance({ paceFastMs: 77 });
  check('a pace number set by hand: the speed reads "custom"; a choice that is none of the three changes nothing', S.previewSpeedOf(S.performanceSettings()) === 'custom' && S.setPreviewSpeed('turbo').paceFastMs === 77);
  fresh();

  S.savePerformance({ liveSidePreview: false });
  const paused = [side.sidePreviewSchedule(2000, 2), side.sidePreviewSchedule(2000), side.sidePreviewSchedule(120000, 25), side.sidePreviewSchedule(120000, 90)];
  check('"Live side preview while typing" off: every update waits for a pause (the costly one as long as before)', paused.every((p) => p.trailing === true) && paused[0].wait === 300 && paused[3].wait === 1080, JSON.stringify(paused));
  S.savePerformance({ liveSidePreview: true });
  check('... on again: it follows the typing', side.sidePreviewSchedule(2000, 2).trailing === false);

  S.savePerformance({ largeDocumentLines: 20000 });
  check('"Large document mode starts at" 20,000 lines: a 20,001-line document is large, a 19,999-line one is not', chunks.hugePreview('x\n'.repeat(20000)).huge === true && chunks.hugePreview('x\n'.repeat(19998)).huge === false);
  fresh();

  // the background thread: a source of block indexes, as the worker's client is
  let asked = 0;
  markdown.setBlockIndexSource({ request: async (text) => { asked += 1; const index = markdown.buildBlockIndex(text); delete index.tokens; return { id: asked, index }; }, onVerdict: () => {} });
  const fx = previewPerfFixture({ sections: 40 });
  S.savePerformance({ backgroundFromChars: 100000 });
  const on = markdown.createPreviewRenderer();
  check('"Background thread from" lowered to 100,000 characters: a 108,000-character document is read by it (the renderer goes by its index)', (await on.prepare(fx.text)) === true && asked === 1 && on.render(fx.text, { html: false, lazyFrom: 1 }).lazy === true && on.stats.lexed === 'changed');
  S.savePerformance({ backgroundThread: false });
  const offR = markdown.createPreviewRenderer();
  check('"Use a background thread for large documents" off: it is not asked, and the renderer lexes the document itself - the same blocks', (await offR.prepare(fx.text)) === false && asked === 1 && offR.render(fx.text, { html: false, lazyFrom: 1 }).blocks.length === on.render(fx.text, { html: false, lazyFrom: 1 }).blocks.length && offR.stats.lexed === 'whole');
  fresh();
  const short = markdown.createPreviewRenderer();
  check('with the defaults a 108,000-character document is under the limit: not sent to the background thread', (await short.prepare(fx.text)) === false && asked === 1);
  markdown.setBlockIndexSource(null);
}

// ---- 4. the advanced numbers reach the code
{
  const fx = previewPerfFixture({ sections: 40 });
  const blocks = markdown.createPreviewRenderer().render(fx.text, { html: false, lazyFrom: 1 }).blocks;
  const pagesWith = (size) => { S.savePerformance({ pageBlocks: size }); const el = document.createElement('div'); document.body.appendChild(el); virtual.updateVirtualPreview(el, blocks, { lines: fx.lines }); const n = virtual.virtualPreviewStats(el).pages; virtual.dropVirtualPreview(el); el.remove(); return n; };
  const byDefault = (() => { fresh(); const el = document.createElement('div'); document.body.appendChild(el); virtual.updateVirtualPreview(el, blocks, { lines: fx.lines }); const n = virtual.virtualPreviewStats(el).pages; virtual.dropVirtualPreview(el); el.remove(); return n; })();
  check(`"Blocks loaded at a time": ${blocks.length} blocks are ${byDefault} pages by default, ${Math.ceil(blocks.length / 50)} at 50, ${Math.ceil(blocks.length / 250)} at 250`, byDefault === Math.ceil(blocks.length / 100) && pagesWith(50) === Math.ceil(blocks.length / 50) && pagesWith(250) === Math.ceil(blocks.length / 250));
  fresh();
  S.savePerformance({ paceCheapCostMs: 30, paceFastMs: 40 });
  check('"An update counts as cheap up to" 30 ms, "Fastest update" 40 ms: a 25 ms update follows at 40 ms', JSON.stringify(side.sidePreviewSchedule(120000, 25)) === JSON.stringify({ wait: 40, trailing: false }));
  S.savePerformance({ paceHeavyCostMs: 100, paceHeavyFactor: 4, paceHeavyCapMs: 900, pacePauseMs: 250 });
  check('"costly above" 100 ms, 4 times its cost, at most 900 ms, a 250 ms pause: a 90 ms update still follows the typing; a 150 ms one waits 600 ms, a 400 ms one 900', side.sidePreviewSchedule(120000, 90).trailing === false && JSON.stringify(side.sidePreviewSchedule(120000, 150)) === JSON.stringify({ wait: 600, trailing: true }) && side.sidePreviewSchedule(120000, 400).wait === 900 && side.sidePreviewSchedule(120000, 110).wait === 440);
  fresh();
  S.savePerformance({ remoteDelayMaxMs: 500 });
  check('"Longest wait for someone else\'s edits" 500 ms: a 3,000,000-character document waits 500 ms, not 1500; 0: not at all', chunks.previewRenderDelay(3000000) === 500 && S.savePerformance({ remoteDelayMaxMs: 0 }) && chunks.previewRenderDelay(3000000) === 0);
  fresh();
  // the export's slice: with a slice of 8 ms the document is rendered in more steps than with 200 ms
  const steps = async (ms) => { S.savePerformance({ exportSliceMs: ms }); const el = document.createElement('div'); document.body.appendChild(el); let n = 0; await markdown.renderDocumentInSlices(previewPerfFixture({ sections: 300 }).text, { container: el, onProgress: () => { n += 1; } }); const html = el.innerHTML.length; el.remove(); return { n, html }; };
  const fine = await steps(8);
  const coarse = await steps(200);
  check(`"PDF export: work per step": 8 ms renders the document in more steps than 200 ms (${fine.n} against ${coarse.n}) - the same document`, fine.n > coarse.n && fine.html === coarse.html && fine.html > 100000, JSON.stringify({ fine, coarse }));
  fresh();
}

// ---- 5. reset, persistence, being told
{
  let told = 0;
  const off = S.subscribePerformance(() => { told += 1; });
  let events = 0;
  window.addEventListener(S.PERFORMANCE_CHANGED_EVENT, () => { events += 1; });
  const saved = S.savePerformance({ virtualFromBlocks: 400, backgroundThread: false, pageBlocks: 9999 });
  check('a change is validated, in use at once, stored, and told (a subscriber and the window event)', saved.virtualFromBlocks === 400 && saved.pageBlocks === 500 && S.performanceSettings() === saved && JSON.parse(store.getItem(S.PERFORMANCE_KEY)).virtualFromBlocks === 400 && told === 1 && events === 1);
  S.reloadPerformance();
  check('kept across a reload: read again from the store, the same settings', S.performanceSettings().virtualFromBlocks === 400 && S.performanceSettings().backgroundThread === false && S.performanceSettings().pageBlocks === 500);
  const reset = S.resetPerformance();
  check('Reset: the defaults in use, nothing left in the store, told', JSON.stringify(reset) === JSON.stringify(S.DEFAULT_PERFORMANCE) && store.getItem(S.PERFORMANCE_KEY) === null && S.performanceSettings() === reset && told >= 3);
  // another window stores something: this one goes by it
  store.setItem(S.PERFORMANCE_KEY, JSON.stringify({ maxFilledPages: 40 }));
  window.dispatchEvent(new window.StorageEvent('storage', { key: S.PERFORMANCE_KEY }));
  check('a change made in another window (the storage event) is in use here', S.performanceSettings().maxFilledPages === 40);
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'somethingElse' }));
  off();
  const before = told;
  S.resetPerformance();
  check('a subscriber that stopped is not told any more', told === before);
  check('the loader works without a store (the lexer worker): the defaults', JSON.stringify(S.loadPerformance(null)) === JSON.stringify(S.DEFAULT_PERFORMANCE));
}

process.exit(summary());
