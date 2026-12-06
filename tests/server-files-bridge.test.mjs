#!/usr/bin/env node
/**
 * The transport of Files and the Run panel, without a window or a server: which host the stores are given
 * (src/transport/hostBridge.js), and the server's bridges (src/transport/serverBridge.js) over a stand-in
 * fetch and a stand-in socket.
 *
 *   - the host: nothing in a plain browser; the server's bridges once they are installed; the desktop's bridges
 *     whenever there is a desktop - a desktop app never runs anything on a server, and has no runner session;
 *   - a call is POSTed as { channel, args } and its answer returned as it is; a server that is off (404), a
 *     signed-out session (401) and no answer at all become { ok: false, code } - a call never throws;
 *   - the folder's question: `trust-required` asks in the page; Cancel is `not-trusted` and sends nothing more;
 *     Run sends the call again with trustFolder;
 *   - the runner unavailable: the answer is passed on and nothing else is tried;
 *   - when the session stops (or the runner goes away) the runs and terminals the page knew are told ended,
 *     once each;
 *   - the websocket coming back: the programs and terminals the page knew are shown again from what the server
 *     kept (a program from its beginning, with its end when it ended meanwhile; a terminal redrawn; one that is
 *     gone, closed); the first connection asks nothing;
 *   - the live connection: a WebSocket first and long-polling when that fails; when no attempt connects, twice in a
 *     row, the session is told `live-blocked` (the Run panel's notice) and a connection ends that;
 *   - keys typed in a terminal go over the socket when it is connected, over HTTP otherwise;
 *   - the Run panel's shortcuts exist in a browser only once the server's Run panel does.
 *
 * Run: node tests/server-files-bridge.test.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };
const load = (rel) => import(pathToFileURL(path.join(repo, rel)).href);

globalThis.window = { addEventListener() {} };
const host = await load('src/transport/hostBridge.js');
const { createServerBridge, serverBridgeFor } = await load('src/transport/serverBridge.js');
const trust = await load('src/utils/runFolderTrust.js');
const registry = await load('src/shortcuts/registry.js');

// --- stand-ins -------------------------------------------------------------------------------------------------------
const sent = [];
let reply = () => ({ status: 200, body: { ok: true } });
const fakeFetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  sent.push({ url, method: init.method || 'GET', body });
  const r = reply(body, url);
  if (r === 'throw') throw new Error('network');
  return { ok: r.status === 200, status: r.status, json: async () => r.body, headers: { get: () => null } };
};
const socket = { connected: false, handlers: {}, emitted: [], on(name, fn) { this.handlers[name] = fn; }, emit(name, payload) { this.emitted.push([name, payload]); } };
const connected = [];
const bridge = createServerBridge({ backendUrl: 'http://server.test', fetch: fakeFetch, connect: (url, options) => { connected.push([url, options]); return socket; } });

// --- the host ----------------------------------------------------------------------------------------------------------
check('a plain browser has no host: no bridges, no session', host.hostKind() === null && host.hostRun() === null && host.hostTerminal() === null && host.hostFsLibrary() === undefined && host.hostSession() === null);
check('...and the Run panel\'s shortcuts do not exist there', !registry.actionsForBuild('web').some((a) => a.id === 'app.runPanel' || a.id === 'terminal.new'));
host.installServerBridge(bridge);
check('with the server\'s bridges installed they are the host', host.hostKind() === 'server' && host.hostRun() === bridge.run && host.hostTerminal() === bridge.terminal && host.hostFsLibrary() === bridge.fsLibrary && host.hostSession() === bridge.session && host.hostPlace() === 'this server');
registry.setWebRunHost(true);
const web = registry.actionsForBuild('web').map((a) => a.id);
check('...and the Run panel\'s shortcuts exist in the browser, the menu\'s own still do not', ['app.runPanel', 'editor.runFile', 'editor.runBlock', 'terminal.new'].every((id) => web.includes(id)) && registry.ACTIONS.some((a) => a.desktopOnly && !a.runHost && !web.includes(a.id)));
registry.setWebRunHost(false);
const desktopRun = { marker: 'desktop' };
globalThis.window.electronAPI = { run: desktopRun, terminal: { marker: 't' }, fsLibrary: { marker: 'f' } };
check('a desktop always wins: its own bridges, no server host, no runner session, "this computer"', host.hostKind() === 'desktop' && host.hostRun() === desktopRun && host.serverHost() === null && host.hostSession() === null && host.hostPlace() === 'this computer');
delete globalThis.window.electronAPI;
check('serverBridgeFor: nothing unless the server says the feature is on', (await serverBridgeFor(null)) === null && (await serverBridgeFor({ capabilities: {} })) === null && (await serverBridgeFor({ capabilities: { serverFiles: { enabled: false } } })) === null && (await serverBridgeFor({ capabilities: { serverFiles: { enabled: 'yes' } } })) === null);

// --- calls -----------------------------------------------------------------------------------------------------------------
reply = () => ({ status: 200, body: { ok: true, entries: [] } });
let answer = await bridge.fsLibrary.list('notes', null);
check('a call is POSTed as { channel, args } and its answer returned as it is', answer.ok && Array.isArray(answer.entries) && sent.at(-1).url === 'http://server.test/api/server-files/call' && sent.at(-1).method === 'POST' && JSON.stringify(sent.at(-1).body) === JSON.stringify({ channel: 'fs.list', args: ['notes', null] }), JSON.stringify(sent.at(-1)));
reply = () => ({ status: 404, body: { error: 'Not found' } });
answer = await bridge.run.status();
check('a server that has the feature off: { ok: false, code: disabled }', answer.ok === false && answer.code === 'disabled', JSON.stringify(answer));
reply = () => ({ status: 401, body: { error: 'Sign in' } });
answer = await bridge.run.status();
check('a signed-out session: { ok: false, code: signed-out }', answer.ok === false && answer.code === 'signed-out', JSON.stringify(answer));
reply = () => 'throw';
answer = await bridge.run.start('a.sh');
check('no answer at all: { ok: false, code: offline } - a call never throws', answer.ok === false && answer.code === 'offline', JSON.stringify(answer));

// --- the folder's question ---------------------------------------------------------------------------------------------
reply = (body) => (body.args[1] && body.args[1].trustFolder ? { status: 200, body: { ok: true, run: { key: 'a.sh', id: 'r1', running: true } } } : { status: 200, body: { ok: false, code: 'trust-required', purpose: 'run', folder: 'Your folder on this server' } });
sent.length = 0;
let pending = bridge.run.start('a.sh', { interpreterId: 'detected:/usr/bin/sh' });
await new Promise((r) => setTimeout(r, 20));
const question = trust.getFolderTrustQuestion();
check('trust-required: the question is asked in the page, with the purpose and the folder', question && question.purpose === 'run' && question.folder === 'Your folder on this server' && sent.length === 1, JSON.stringify(sent));
trust.answerFolderTrust(false);
answer = await pending;
check('Cancel: not-trusted, "Nothing was run.", and nothing more was sent', answer.ok === false && answer.code === 'not-trusted' && answer.message === 'Nothing was run.' && sent.length === 1 && trust.getFolderTrustQuestion() === null, JSON.stringify(answer));
pending = bridge.run.start('a.sh', { interpreterId: 'detected:/usr/bin/sh' });
await new Promise((r) => setTimeout(r, 20));
trust.answerFolderTrust(true);
answer = await pending;
check('Run: the call is sent again with trustFolder, the caller\'s options kept', answer.ok === true && sent.length === 3 && JSON.stringify(sent[2].body.args[1]) === JSON.stringify({ interpreterId: 'detected:/usr/bin/sh', trustFolder: true }), JSON.stringify(sent[2]));
reply = (body) => (body.args[0].trustFolder ? { status: 200, body: { ok: true, terminal: { id: 't1' } } } : { status: 200, body: { ok: false, code: 'trust-required', purpose: 'terminal', folder: 'f' } });
pending = bridge.terminal.start({ cols: 80, rows: 24 });
await new Promise((r) => setTimeout(r, 20));
trust.answerFolderTrust(false);
answer = await pending;
check('a terminal asks the same way; Cancel says no terminal was opened', answer.code === 'not-trusted' && answer.message === 'No terminal was opened.');

// --- the runner unavailable --------------------------------------------------------------------------------------------
reply = () => ({ status: 200, body: { ok: false, code: 'runner-unavailable', message: 'The runner is not reachable.' } });
sent.length = 0;
answer = await bridge.run.start('a.sh');
check('runner-unavailable is passed on as it is: one request, no question, nothing else tried', answer.code === 'runner-unavailable' && sent.length === 1 && trust.getFolderTrustQuestion() === null, JSON.stringify(sent));
answer = await bridge.terminal.start({});
check('...for a terminal too', answer.code === 'runner-unavailable' && sent.length === 2);

// --- events ----------------------------------------------------------------------------------------------------------------
const runEvents = [];
const terminalEvents = [];
const sessionEvents = [];
check('no socket until somebody listens', connected.length === 0);
bridge.run.onEvent((e) => runEvents.push(e));
bridge.terminal.onEvent((e) => terminalEvents.push(e));
const offSession = bridge.session.onChanged((e) => sessionEvents.push(e));
check('one socket, to the server\'s namespace, with the session\'s cookie', connected.length === 1 && connected[0][0] === 'http://server.test/ws/server-files' && connected[0][1].withCredentials === true, JSON.stringify(connected));
check('...a WebSocket first, and long-polling when that one cannot be opened (tryAllTransports: without it a refused WebSocket is final)', JSON.stringify(connected[0][1].transports) === '["websocket","polling"]' && connected[0][1].tryAllTransports === true, JSON.stringify(connected[0][1]));
socket.handlers['run:event']({ type: 'started', key: 'a.sh', id: 'r1', run: { key: 'a.sh', id: 'r1', running: true } });
socket.handlers['run:event']({ type: 'started', key: 'b.sh', id: 'r2', run: { key: 'b.sh', id: 'r2', running: true } });
socket.handlers['run:event']({ type: 'exit', key: 'b.sh', id: 'r2', run: { key: 'b.sh', id: 'r2', running: false } });
socket.handlers['terminal:event']({ type: 'created', id: 't1' });
check('events are passed on', runEvents.length === 3 && terminalEvents.length === 1);
socket.handlers['session:changed']({ state: 'stopped' });
const ended = runEvents.slice(3);
check('the session stopped: the run still running is told ended (once), the finished one is not', ended.length === 1 && ended[0].type === 'exit' && ended[0].key === 'a.sh' && ended[0].run.running === false && /session on the server was stopped/.test(ended[0].run.error), JSON.stringify(ended));
check('...its terminal is told closed, and the session listeners hear it', terminalEvents.length === 2 && terminalEvents[1].type === 'closed' && terminalEvents[1].id === 't1' && sessionEvents.at(-1).state === 'stopped');
socket.handlers['session:changed']({ state: 'unavailable' });
check('...and nothing is told twice', runEvents.length === 4 && terminalEvents.length === 2);
socket.handlers['run:event']({ type: 'started', key: 'c.sh', id: 'r3', run: { key: 'c.sh', id: 'r3', running: true } });
socket.handlers['session:changed']({ state: 'unavailable' });
check('the runner gone: what was running is told ended, with that reason', runEvents.at(-1).type === 'exit' && runEvents.at(-1).key === 'c.sh' && /runner went away/.test(runEvents.at(-1).run.error));
offSession();
socket.handlers['session:changed']({ state: 'running' });
check('a listener that left hears nothing more', sessionEvents.at(-1).state === 'unavailable');

// --- the websocket coming back -----------------------------------------------------------------------------------------
const tick = () => new Promise((r) => setTimeout(r, 30));
runEvents.length = 0; terminalEvents.length = 0; sent.length = 0;
socket.handlers.connect();
await tick();
check('the first connection asks the server nothing (the stores read what is there themselves)', sent.length === 0 && runEvents.length === 0);
socket.handlers['run:event']({ type: 'started', key: 'long.sh', id: 'r7', run: { key: 'long.sh', id: 'r7', running: true } });
socket.handlers['run:event']({ type: 'output', key: 'long.sh', id: 'r7', chunks: [{ stream: 'stdout', text: 'one\n' }], dropped: 0 });
socket.handlers['run:event']({ type: 'started', key: 'quick.sh', id: 'r8', run: { key: 'quick.sh', id: 'r8', running: true } });
socket.handlers['terminal:event']({ type: 'created', id: 't7' });
socket.handlers['terminal:event']({ type: 'created', id: 't8' });
runEvents.length = 0; terminalEvents.length = 0;
// ...the connection is away; meanwhile long.sh printed more, quick.sh ended, t8 was closed
reply = (body) => (body.channel === 'run.runs' ? { status: 200, body: { ok: true, runs: [
  { key: 'long.sh', id: 'r7', running: true, output: { chunks: [{ stream: 'stdout', text: 'one\ntwo\n' }], dropped: 0 } },
  { key: 'quick.sh', id: 'r8', running: false, exitCode: 0, endedAt: 5, output: { chunks: [{ stream: 'stdout', text: 'done\n' }], dropped: 3 } },
  { key: 'other.sh', id: 'r9', running: false, exitCode: 0, output: { chunks: [], dropped: 0 } }] } }
  : body.channel === 'terminal.all' ? { status: 200, body: { ok: true, terminals: [{ id: 't7', running: true }] } }
    : body.channel === 'terminal.attach' ? { status: 200, body: { ok: true, terminal: { id: 't7' }, replay: 'prompt$ ls\r\nfile\r\n' } }
      : { status: 200, body: { ok: true } });
socket.handlers.connect();
await tick();
const of = (key) => runEvents.filter((e) => e.key === key).map((e) => e.type).join(',');
check('connected again: a program still running is shown from its beginning with what the server kept', of('long.sh') === 'started,output' && runEvents.find((e) => e.key === 'long.sh' && e.type === 'output').chunks[0].text === 'one\ntwo\n', JSON.stringify(runEvents));
check('...one that ended meanwhile gets its output and its end', of('quick.sh') === 'started,output,exit' && runEvents.find((e) => e.key === 'quick.sh' && e.type === 'exit').run.exitCode === 0 && runEvents.find((e) => e.key === 'quick.sh' && e.type === 'output').dropped === 3);
check('...a run the page did not have is not invented', of('other.sh') === '');
check('...a terminal is cleared and redrawn from what the server kept; one that is gone is closed', JSON.stringify(terminalEvents) === JSON.stringify([{ type: 'data', id: 't7', data: '\u001bcprompt$ ls\r\nfile\r\n' }, { type: 'closed', id: 't8' }]), JSON.stringify(terminalEvents));
runEvents.length = 0;
socket.handlers['session:changed']({ state: 'stopped' });
check('...and what is still running afterwards is known as such (long.sh, not quick.sh)', runEvents.map((e) => `${e.key}:${e.type}`).join() === 'long.sh:exit', JSON.stringify(runEvents));

// --- a terminal's keys -------------------------------------------------------------------------------------------------
reply = () => ({ status: 200, body: { ok: true } });
sent.length = 0;
await bridge.terminal.send('t1', 'ls\r');
check('keys go over HTTP while the socket is not connected', sent.length === 1 && sent[0].body.channel === 'terminal.send' && socket.emitted.length === 0);
socket.connected = true;
await bridge.terminal.send('t1', 'ls\r');
await bridge.terminal.ack('t1', 100);
check('...and over the socket once it is', sent.length === 1 && JSON.stringify(socket.emitted) === JSON.stringify([['terminal:send', { id: 't1', data: 'ls\r' }], ['terminal:ack', { id: 't1', count: 100 }]]), JSON.stringify(socket.emitted));

// --- the live connection --------------------------------------------------------------------------------------------------
const socket2 = { connected: false, handlers: {}, emitted: [], on(name, fn) { this.handlers[name] = fn; }, emit() {} };
const blocked = createServerBridge({ backendUrl: 'http://server.test', fetch: fakeFetch, connect: () => socket2 });
const liveEvents = [];
blocked.session.onChanged((e) => liveEvents.push(e));
// the live connection cannot be made: said once, after the second attempt in a row; a connection ends it
check('the live connection is "connecting" until the socket says more', blocked.session.live() === 'connecting');
socket2.handlers.connect_error(new Error('websocket error'));
check('one failed attempt says nothing yet', blocked.session.live() === 'connecting' && !liveEvents.some((e) => e.state === 'live-blocked'));
socket2.handlers.connect_error(new Error('xhr poll error'));
socket2.handlers.connect_error(new Error('xhr poll error'));
check('the second in a row: the session is told `live-blocked`, once', blocked.session.live() === 'blocked' && liveEvents.filter((e) => e.state === 'live-blocked').length === 1, JSON.stringify(liveEvents));
socket2.handlers.connect();
check('connected: the blocked state ends', blocked.session.live() === 'connected' && liveEvents.at(-1).state === 'connected');
socket2.handlers.disconnect();
socket2.handlers.connect_error(new Error('websocket error'));
check('...and the count starts again after a connection', blocked.session.live() === 'connecting');

console.log(failed ? `${failed} check(s) FAILED` : 'All checks passed');
process.exit(failed ? 1 : 0);
