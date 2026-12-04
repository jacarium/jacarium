#!/usr/bin/env node
/**
 * The Run panel's window side, without a window: the escape-sequence converter (src/utils/runAnsi.js) and the
 * store (src/utils/runPanel.js) over a stand-in bridge.
 *
 *   - terminal colours become theme classes, across chunk boundaries; everything else that is an escape
 *     sequence is removed (cursor movement, the window title, hyperlinks); a carriage return redraws the line;
 *     control characters are not text; nothing in the output becomes markup;
 *   - the output ring: at most the cap in characters, the oldest blocks dropped and counted, the newest kept;
 *     a block that did not change keeps its identity (it is not rendered again);
 *   - the store follows the main process's events (started / output / exit), shows a run that failed to start
 *     with its reason, saves before running (and does not run when the save fails), keeps the panel's open
 *     state and tab per device, and tells which files can be run;
 *   - the per-file interpreter answer is cached and dropped when the settings change.
 *
 * Run: node tests/run-panel-store.test.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };
const ESC = '\u001b';

// --- a stand-in window: localStorage and the preload's `run` bridge ---------------------------------------------
const stored = new Map();
const calls = [];
const handlers = { event: null, state: null };
const answers = { start: { ok: true, run: null }, resolve: null };
const baseState = { languages: [{ id: 'python', label: 'Python', extensions: ['.py'] }], detected: [], user: [], defaults: {}, cwd: 'file', runIn: 'output', scanning: false, scannedAt: 1, envSource: 'launch', folder: '~/lib', trusted: true, runnable: ['.py', '.sh'], limits: { outputChars: 5000 } };
globalThis.localStorage = { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, String(v)) };
stored.set('run-panel-open', 'true');
stored.set('run-panel-tab', 'nonsense');
const dispatched = [];
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
globalThis.window = {
  dispatchEvent: (e) => dispatched.push(e),
  electronAPI: {
    run: {
      onEvent: (fn) => { handlers.event = fn; return () => {}; },
      onStateChanged: (fn) => { handlers.state = fn; return () => {}; },
      status: async () => ({ ok: true, state: baseState }),
      runs: async () => ({ ok: true, runs: [{ key: 'old.py', id: 'run-1', title: 'old.py', command: 'python old.py', running: false, exitCode: 0, startedAt: 1, endedAt: 5, output: { chunks: [{ stream: 'out', text: 'from before\n' }], dropped: 7 } }] }),
      start: async (rel) => { calls.push(['start', rel]); return typeof answers.start === 'function' ? answers.start(rel) : answers.start; },
      stop: async (rel) => { calls.push(['stop', rel]); return { ok: true }; },
      clear: async (rel) => { calls.push(['clear', rel]); return { ok: true }; },
      input: async (rel, text) => { calls.push(['input', rel, text]); return { ok: true }; },
      endInput: async (rel) => { calls.push(['endInput', rel]); return { ok: true }; },
      resolve: async (rel) => { calls.push(['resolve', rel]); return { ok: true, resolution: { path: rel, runnable: true, interpreter: { id: 'detected:/x/python3', label: 'Python 3.12 (.venv)' }, reason: 'auto', candidates: [] } }; },
      choose: async (rel, id, scope, folder) => { calls.push(['choose', rel, id, scope, folder]); return { ok: true, resolution: { path: rel, runnable: true, interpreter: { id, label: 'chosen' }, reason: scope, candidates: [] } }; },
      saveSettings: async (partial) => { calls.push(['saveSettings', partial]); return { ok: true, state: { ...baseState, ...partial } }; },
    },
  },
};

const { createAnsiParser, stripAnsi } = await import(pathToFileURL(path.join(repo, 'src/utils/runAnsi.js')).href);
const R = await import(pathToFileURL(path.join(repo, 'src/utils/runPanel.js')).href);
const tick = () => new Promise((r) => setTimeout(r, 0));
const state = () => R.__test.getState();
const textOf = (run) => run.output.blocks.flatMap((b) => b.segs).map((s) => s.text).join('');

// --- the converter ------------------------------------------------------------------------------------------------
{
  const p = createAnsiParser();
  let ops = p.write(`plain ${ESC}[31mred${ESC}[0m ${ESC}[1;32mbold green${ESC}[m ${ESC}[4;94mbright${ESC}[39;24m`);
  check('the 8 colours, their bright variants, bold and underline become theme classes; a reset ends them', JSON.stringify(ops) === JSON.stringify([{ text: 'plain ', style: '' }, { text: 'red', style: 'run-ansi-fg-red' }, { text: ' ', style: '' }, { text: 'bold green', style: 'run-ansi-fg-green run-ansi-bold' }, { text: ' ', style: '' }, { text: 'bright', style: 'run-ansi-fg-bright-blue run-ansi-underline' }]), JSON.stringify(ops));
  ops = [...p.write(`a${ESC}[3`), ...p.write(`5mb${ESC}`), ...p.write('[0mc')];
  check('a sequence split over two (or three) chunks is still one sequence', JSON.stringify(ops) === JSON.stringify([{ text: 'a', style: '' }, { text: 'b', style: 'run-ansi-fg-magenta' }, { text: 'c', style: '' }]), JSON.stringify(ops));
  ops = p.write(`x${ESC}[2K${ESC}[1A${ESC}[10;20H${ESC}]0;window title\u0007${ESC}]8;;https://example.com${ESC}\\link${ESC}]8;;${ESC}\\${ESC}[?25l${ESC}(By`);
  check('cursor movement, erase, the window title, hyperlinks and private modes are removed, their text kept', ops.map((o) => o.text).join('') === 'xlinky' && ops.every((o) => o.style === ''), JSON.stringify(ops));
  ops = p.write(`${ESC}[38;5;9mA${ESC}[38;5;200mB${ESC}[38;2;10;20;30mC${ESC}[48;5;2mD${ESC}[0m`);
  check('256-colour and true-colour sequences never show as text (the first 16 map to a theme colour, the rest to none)', JSON.stringify(ops.map((o) => [o.text, o.style])) === JSON.stringify([['A', 'run-ansi-fg-bright-red'], ['B', ''], ['C', ''], ['D', 'run-ansi-bg-green']]), JSON.stringify(ops));
  ops = p.write(`${ESC}[7minverse${ESC}[27m ${ESC}[41;37mon red${ESC}[0m`);
  check('inverse and background colours have classes too', ops[0].style === 'run-ansi-fg-inverse run-ansi-bg-inverse' && ops[2].style === 'run-ansi-fg-white run-ansi-bg-red', JSON.stringify(ops));
  check('a carriage return redraws the line; \\r\\n is a line end; a backspace removes a character', stripAnsi('10%\r50%\r100%\r\ndone ab\b\bX\n') === '100%\ndone X\n', JSON.stringify(stripAnsi('10%\r50%\r100%\r\ndone ab\b\bX\n')));
  const q = createAnsiParser();
  check('...also when \\r and \\n arrive in different chunks', JSON.stringify([...q.write('a\r'), ...q.write('\nb\r'), ...q.write('c')]) === JSON.stringify([{ text: 'a', style: '' }, { text: '\nb', style: '' }, { cr: true }, { text: 'c', style: '' }]));
  check('bell, NUL and other control characters are not text; tabs and line ends are', stripAnsi('a\u0007b\u0000c\td\n\u0001e') === 'abc\td\ne');
  check('markup in the output stays text (the view renders text nodes: there is nothing to escape)', q.write('<img src=x onerror=alert(1)> & <b>').map((o) => o.text).join('') === '<img src=x onerror=alert(1)> & <b>');
}

// --- the ring ---------------------------------------------------------------------------------------------------------
{
  const { appendOps, emptyOutput } = R.__test;
  let out = emptyOutput();
  for (let i = 0; i < 40; i++) out = appendOps(out, i % 2 ? 'err' : 'out', [{ text: `line ${String(i).padStart(3, '0')} ${'x'.repeat(990)}\n`, style: '' }], 20000);
  const text = out.blocks.flatMap((b) => b.segs).map((s) => s.text).join('');
  check('the output keeps at most its cap, the newest lines, and counts what it dropped', out.chars <= 20000 && text.length === out.chars && text.endsWith(`line 039 ${'x'.repeat(990)}\n`) && out.dropped === 40 * 1000 - out.chars && out.dropped > 0, `${out.chars} ${out.dropped}`);
  check('stderr and stdout are separate segments (stderr has its class)', out.blocks.some((b) => b.segs.some((s) => s.cls === 'run-stream-err')) && out.blocks.some((b) => b.segs.some((s) => s.cls === '')));
  const before = out.blocks.slice(0, -1);
  const next = appendOps(out, 'out', [{ text: 'more\n', style: '' }], 20000);
  check('a block that did not change is the same object afterwards (it is not rendered again)', before.length > 0 && before.every((b) => next.blocks.includes(b) || !next.blocks.some((n) => n.id === b.id)) && next.blocks.filter((b) => before.includes(b)).length >= before.length - 1);
  let bar = appendOps(emptyOutput(), 'out', [{ text: 'start\n 10%', style: '' }, { cr: true }, { text: ' 50%', style: '' }, { cr: true }, { text: '100%\n', style: '' }], 1000);
  check('a progress bar (carriage returns) leaves one line, not three', bar.blocks.flatMap((b) => b.segs).map((s) => s.text).join('') === 'start\n100%\n' && bar.chars === 11, JSON.stringify(bar));
  bar = appendOps(emptyOutput(), 'out', [{ text: 'x'.repeat(3000), style: '' }], 1000);
  check('one chunk larger than the cap is cut to the cap', bar.chars === 1000 && bar.dropped === 2000);
}

// --- the store ----------------------------------------------------------------------------------------------------------
{
  check('the Run panel exists where the bridge does', R.runPanelAvailable() === true);
  check('the panel\'s open state is read from this device; an unknown tab falls back to Output', state().open === true && state().tab === 'output');
  R.startRunPanel();
  R.startRunPanel();   // (once)
  await tick(); await tick();
  check('at start the store has the settings and the runs of this session, with their output', state().config.runnable.includes('.py') && textOf(state().runs['old.py']) === 'from before\n' && state().runs['old.py'].output.dropped === 7 && state().activeKey === 'old.py');
  check('which files can be run is told by extension, whatever its case', R.isRunnablePath('a/b/Script.PY') && R.isRunnablePath('x.sh') && !R.isRunnablePath('notes.md') && !R.isRunnablePath('Makefile') && !R.isRunnablePath('dir.py/file'));

  R.setRunPanelOpen(false);
  check('closing the panel is remembered on this device', stored.get('run-panel-open') === 'false' && state().open === false);
  R.setRunPanelTab('nonsense');
  check('an unknown tab is not a tab', state().tab === 'output');

  // run: saved first
  const saved = [];
  let saveResult = true;
  R.setRunSaver(async (rel) => { saved.push(rel); return saveResult; });
  answers.start = (rel) => ({ ok: true, run: { key: rel, id: 'run-2' } });
  let ok = await R.runFile('tools/a.py');
  check('Run saves the file first, opens the panel on Output and starts it', ok === true && saved.join() === 'tools/a.py' && state().open === true && state().tab === 'output' && JSON.stringify(calls.filter((c) => c[0] === 'start')) === JSON.stringify([['start', 'tools/a.py']]) && state().activeKey === 'tools/a.py');
  handlers.event({ type: 'started', key: 'tools/a.py', id: 'run-2', run: { key: 'tools/a.py', id: 'run-2', title: 'a.py', command: 'python3 a.py', running: true, startedAt: 100 } });
  handlers.event({ type: 'output', key: 'tools/a.py', id: 'run-2', chunks: [{ stream: 'out', text: `one ${ESC}[32mgreen${ESC}[0m\n` }, { stream: 'err', text: 'oops\n' }], dropped: 0 });
  handlers.event({ type: 'output', key: 'tools/a.py', id: 'run-OLD', chunks: [{ stream: 'out', text: 'from an earlier run\n' }], dropped: 0 });
  let run = state().runs['tools/a.py'];
  check('output events fill the run: text, colours and stderr as segments; an earlier run\'s late output is ignored', textOf(run) === 'one green\noops\n' && JSON.stringify(run.output.blocks[0].segs.map((s) => s.cls)) === JSON.stringify(['', 'run-ansi-fg-green', '', 'run-stream-err']) && run.running === true, JSON.stringify(run.output));
  check('the start is announced', state().announcement === 'Running a.py');
  ok = await R.runFile('tools/a.py');
  check('Run on a file that is running starts nothing (it shows that run)', ok === false && calls.filter((c) => c[0] === 'start').length === 1);
  await R.sendRunInput('tools/a.py', 'typed');
  check('a typed line goes to the program with a line end, and is shown as input', JSON.stringify(calls.find((c) => c[0] === 'input')) === JSON.stringify(['input', 'tools/a.py', 'typed\n']) && state().runs['tools/a.py'].output.blocks[0].segs.some((s) => s.cls === 'run-stream-in' && s.text === 'typed\n'));
  await R.stopRun('tools/a.py');
  handlers.event({ type: 'exit', key: 'tools/a.py', id: 'run-2', run: { key: 'tools/a.py', id: 'run-2', title: 'a.py', running: false, exitCode: null, signal: 'SIGTERM', startedAt: 100, endedAt: 2600 } });
  run = state().runs['tools/a.py'];
  check('Stop is sent for the run; its end says "Stopped" with the time, and is announced', calls.some((c) => c[0] === 'stop' && c[1] === 'tools/a.py') && R.endLabel(run) === 'Stopped after 2.50 s' && state().announcement === 'a.py: Stopped after 2.50 s' && textOf(run).includes('oops'), R.endLabel(run));
  check('the end is worded by how it ended', R.endLabel({ running: false, exitCode: 0, startedAt: 1000, endedAt: 1012 }) === 'Exited with code 0 in 12 ms' && R.endLabel({ running: false, exitCode: 2, startedAt: 1000, endedAt: 76000 }) === 'Exited with code 2 in 1 min 15 s' && R.endLabel({ running: false, signal: 'SIGSEGV', startedAt: 1000, endedAt: 2000 }) === 'Ended by SIGSEGV after 1.00 s' && R.endLabel({ running: false, error: 'The interpreter was not found.' }) === 'The interpreter was not found.' && R.endLabel({ running: true }) === '');

  // a save that fails: nothing runs
  saveResult = false;
  ok = await R.runFile('tools/b.py');
  check('when the file cannot be saved nothing is started, and the Output says why', ok === false && !calls.some((c) => c[0] === 'start' && c[1] === 'tools/b.py') && /could not be saved/.test(state().runs['tools/b.py'].error) && state().activeKey === 'tools/b.py');
  saveResult = true;
  answers.start = { ok: false, code: 'no-interpreter', message: 'No Python interpreter was found on this computer.' };
  ok = await R.runFile('tools/c.py');
  check('a run the main process refuses is shown with its reason', ok === false && state().runs['tools/c.py'].error === 'No Python interpreter was found on this computer.' && state().runs['tools/c.py'].running === false);
  answers.start = { ok: false, code: 'not-trusted', message: 'Nothing was run.' };
  ok = await R.runFile('tools/d.py');
  check('...but "Cancel" in the folder question is not an error: nothing is shown for it', ok === false && !state().runs['tools/d.py']);

  await R.clearRun('tools/c.py');
  check('Clear forgets a finished run and shows another', !state().runs['tools/c.py'] && calls.some((c) => c[0] === 'clear' && c[1] === 'tools/c.py') && state().activeKey !== 'tools/c.py' && !!state().runs[state().activeKey]);

  // the ring, through events
  handlers.event({ type: 'started', key: 'flood.py', id: 'run-9', run: { key: 'flood.py', id: 'run-9', title: 'flood.py', running: true, startedAt: 1 } });
  for (let i = 0; i < 30; i++) handlers.event({ type: 'output', key: 'flood.py', id: 'run-9', chunks: [{ stream: 'out', text: `${'y'.repeat(999)}\n` }], dropped: i === 3 ? 500 : 0 });
  run = state().runs['flood.py'];
  check('a flood of events leaves at most the cap the main process told (5,000 here), with the dropped amount counted - its own and the main process\'s', run.output.chars <= 5000 && textOf(run).length === run.output.chars && run.output.dropped === 30000 - run.output.chars + 500, `${run.output.chars} ${run.output.dropped}`);

  // interpreters
  R.resolveInterpreter('tools/a.py');
  R.resolveInterpreter('tools/a.py');
  await tick();
  check('the interpreter of a file is asked once and kept', calls.filter((c) => c[0] === 'resolve').length === 1 && state().resolutions['tools/a.py'].interpreter.label === 'Python 3.12 (.venv)');
  await R.chooseInterpreter('tools/a.py', 'user:abcdef', 'folder', 'tools');
  check('a choice is sent with its scope and replaces the kept answer', JSON.stringify(calls.find((c) => c[0] === 'choose')) === JSON.stringify(['choose', 'tools/a.py', 'user:abcdef', 'folder', 'tools']) && state().resolutions['tools/a.py'].reason === 'folder');
  handlers.state({ ...baseState, runnable: ['.py'] });
  check('when the settings change, the kept answers are dropped (they are asked again)', Object.keys(state().resolutions).length === 0 && !R.isRunnablePath('x.sh'));
  await R.saveRunSettings({ cwd: 'root' });
  check('a setting is saved through the bridge and the store has the answer', state().config.cwd === 'root' && calls.some((c) => c[0] === 'saveSettings'));
  R.openInterpreterSettings();
  check('"Configure..." opens Settings on the Interpreters category', dispatched.length === 1 && dispatched[0].type === 'openAppSettings' && dispatched[0].detail.tab === 'interpreters');
}

// ---- a bridge that is not the preload's: "not available", never a throw -------------------------------------------
{
  const T = await import(pathToFileURL(path.join(repo, 'src/utils/runTerminals.js')).href);
  const real = globalThis.window.electronAPI;
  const threw = (fn) => { try { fn(); return ''; } catch (e) { return String(e.message || e); } };
  check('the full stand-in bridge counts as a Run panel', R.runPanelAvailable());
  const { onEvent, ...runWithoutOnEvent } = real.run;
  globalThis.window.electronAPI = { run: runWithoutOnEvent, terminal: { all: async () => ({ ok: true, terminals: [] }) } };   // both miss onEvent
  check('a run bridge without onEvent: no Run panel, and starting the store does not throw', !R.runPanelAvailable() && threw(() => R.startRunPanel()) === '', threw(() => R.startRunPanel()));
  check('a terminal bridge without onEvent: no terminals, and starting them does not throw', !T.terminalsAvailable() && threw(() => T.startTerminals()) === '', threw(() => T.startTerminals()));
  const bare = () => Promise.resolve(undefined);   // (what a catch-all stand-in answered for every name)
  globalThis.window.electronAPI = { run: bare, terminal: bare };
  check('a bare function under the bridge\'s name: not available, nothing thrown', !R.runPanelAvailable() && !T.terminalsAvailable() && threw(() => { R.startRunPanel(); T.startTerminals(); }) === '');
  globalThis.window.electronAPI = {};
  check('no bridge (a browser): not available', !R.runPanelAvailable() && !T.terminalsAvailable());
  globalThis.window.electronAPI = real;
  check('the real shape again: available', R.runPanelAvailable());
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
