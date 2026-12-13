/**
 * Files, the Run panel and its terminals of a self-hosted server, for the app in a browser: the three bridges
 * of the desktop's preload (electron/preload.cjs fsLibrary / run / terminal) with the same methods and the same
 * answers, over the backend's HTTP endpoint and websocket (backend/server_files.py) instead of Electron's IPC.
 * src/transport/hostBridge.js hands them to the stores; no store and no component knows the difference.
 *
 * The backend runs nothing itself: it passes each call to the server's runner container, for the signed-in
 * account. When the runner is not reachable a call answers { ok: false, code: 'runner-unavailable' } and that
 * is all - nothing is run anywhere else.
 *
 *   POST /api/server-files/call   { channel: 'fs.list' | 'run.start' | ..., args: [...] }   (credentials + the
 *                                 X-Requested-With header: apiFetch)
 *   POST /api/server-files/media  the bytes of an image, a PDF or an audio file for its viewer
 *   websocket /ws/server-files    run:event, terminal:event, run:state-changed, session:changed in;
 *                                 terminal:send and terminal:ack out (keys typed must not wait for a request)
 *
 * THE LIVE CONNECTION is Socket.IO's: a WebSocket first and, when the browser or a proxy refuses that one,
 * long-polling over the same HTTPS requests the rest of the page uses (liveSocketOptions: tryAllTransports).
 * Without the second step a browser that does not trust the server's certificate for WebSockets - Safari keeps
 * the exception a user makes for the page away from them - never connects at all: a terminal opens, its shell
 * runs on the server, and the page shows a cursor and nothing else. When no transport connects (twice in a
 * row) the session is told `live-blocked` and the Run panel says so (LiveConnectionNotice); `connected` ends it.
 *
 * What a browser adds to the desktop's shapes:
 *   - the folder's question (`trust-required`): asked in the page (src/utils/runFolderTrust.js), then the call
 *     is sent again with the answer; "Cancel" is the desktop's `not-trusted`;
 *   - "the files changed": a server has no watcher, so the Files sidebar is told when a program or a terminal
 *     of the user may have changed them (a run ended, a terminal printed something) and when the window gets
 *     the focus back;
 *   - session: the user's session in the runner (the Run panel's indicator);
 *   - coming back: closing the page ends nothing that is running (the runner keeps programs and terminals within
 *     its own limits). A page that loads finds them through the stores' own start (runs(), all() + attach()); a
 *     page whose connection was away for a while (the network, the server restarting) missed what was printed
 *     meanwhile, so when the websocket connects AGAIN the bridge asks what is there and tells the stores in the
 *     events they know: each program it knew, started again with the output the server kept and - when it has
 *     ended - its end; each terminal, redrawn from what the server kept; those that are gone, closed.
 */
import { askFolderTrust } from '../utils/runFolderTrust.js';

const OFFLINE = { ok: false, code: 'offline', message: 'The server did not answer.' };
/** How many attempts in a row must fail before the page says that the live connection is blocked. */
const LIVE_BLOCKED_AFTER = 2;

/**
 * Socket.IO's options for a live connection of this app to its own server: a WebSocket when it works, and
 * long-polling when it does not. `tryAllTransports` is what makes the second one happen: without it Engine.IO
 * gives up when the first transport of the list fails to open, and every later attempt fails the same way.
 * (A new object each time: the client keeps and changes what it is given.)
 */
export const liveSocketOptions = (extra = {}) => ({ transports: ['websocket', 'polling'], tryAllTransports: true, withCredentials: true, ...extra });

/**
 * @param {object} options
 *   backendUrl  '' for the same origin
 *   fetch       apiFetch (adds the credentials and the CSRF header)
 *   connect     (url, options) => a Socket.IO client socket (injected: tests hand in a stand-in)
 */
export function createServerBridge({ backendUrl = '', fetch: apiFetch, connect }) {
  async function call(channel, ...args) {
    try {
      const response = await apiFetch(`${backendUrl}/api/server-files/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel, args }) });
      const answer = await response.json().catch(() => null);
      if (answer && typeof answer.ok === 'boolean') return answer;
      return { ok: false, code: response.status === 404 ? 'disabled' : response.status === 401 ? 'signed-out' : 'error', message: (answer && answer.error) || 'The server refused the request.' };
    } catch {
      return OFFLINE;
    }
  }

  async function media(path, kind, field) {
    try {
      const response = await apiFetch(`${backendUrl}/api/server-files/media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, kind }) });
      const described = response.headers.get('X-Jacarium-Media');
      if (!response.ok || !described) {
        const answer = await response.json().catch(() => null);
        return answer && answer.ok === false ? answer : { ok: false, code: 'error', message: 'The file could not be read.' };
      }
      const found = JSON.parse(decodeURIComponent(described));
      return { ok: true, [field]: { ...found, bytes: new Uint8Array(await response.arrayBuffer()) } };
    } catch {
      return OFFLINE;
    }
  }

  // --- events ---------------------------------------------------------------------------------------------------------
  const listeners = { 'run:event': new Set(), 'run:state-changed': new Set(), 'terminal:event': new Set(), 'session:changed': new Set(), 'fs:changed': new Set(), 'fs:state-changed': new Set() };
  const emit = (name, payload) => { for (const fn of listeners[name]) { try { fn(payload); } catch (error) { console.error('[Server files] listener failed:', error); } } };
  let socket = null;
  let live = 'connecting';   // 'connecting' | 'connected' | 'blocked' (see "the live connection" above)
  let changedTimer = null;
  /** The user's files may have changed (their own program did something): the Files sidebar looks again. */
  const filesMayHaveChanged = (delay = 400) => {
    if (!listeners['fs:changed'].size) return;
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => emit('fs:changed', { paths: [] }), delay);
  };
  // What of the user's is running, as the events said: when the session ends without saying so for each (Stop
  // session, Restart, the runner gone) the stores are told here, in the shapes they know - a run ended, a
  // terminal closed - so nothing in the panel is left "running" that is not.
  const liveRuns = new Map();        // key -> the run's view
  const liveTerminals = new Set();   // ids
  const noteRun = (payload) => {
    if (!payload || typeof payload.key !== 'string') return;
    if (payload.type === 'started' && payload.run) liveRuns.set(payload.key, payload.run);
    else if (payload.type === 'exit') liveRuns.delete(payload.key);
  };
  const noteTerminal = (payload) => {
    if (!payload || typeof payload.id !== 'string') return;
    if (payload.type === 'created') liveTerminals.add(payload.id);
    else if (payload.type === 'closed') liveTerminals.delete(payload.id);
  };
  function sessionEnded(why) {
    for (const [key, view] of [...liveRuns]) {
      liveRuns.delete(key);
      emit('run:event', { type: 'exit', key, id: view.id, run: { ...view, running: false, stopping: false, endedAt: Date.now(), exitCode: null, signal: null, pid: null, error: why } });
    }
    for (const id of [...liveTerminals]) { liveTerminals.delete(id); emit('terminal:event', { type: 'closed', id }); }
  }
  /** The websocket is back: what was printed meanwhile, from what the server kept (see "coming back" above). */
  async function catchUp() {
    const knownRuns = new Set(liveRuns.keys());
    const knownTerminals = new Set(liveTerminals);
    if (!knownRuns.size && !knownTerminals.size) return;
    const [runs, terminals] = await Promise.all([knownRuns.size ? call('run.runs') : null, knownTerminals.size ? call('terminal.all') : null]);
    if (runs && runs.ok) {
      const now = new Map((runs.runs || []).map((r) => [r.key, r]));
      for (const key of knownRuns) {
        const r = now.get(key);
        if (!r) continue;   // (cleared, or the session ended: `session:changed` says so)
        const { output, ...view } = r;
        liveRuns.delete(key);
        // the same program still, or one started again under the same key: shown from its beginning as the server has it
        noteRun({ type: 'started', key, run: { ...view, running: true } });
        emit('run:event', { type: 'started', key, id: view.id, run: { ...view, running: true, endedAt: null, exitCode: null, signal: null } });
        if (output && Array.isArray(output.chunks) && (output.chunks.length || output.dropped)) emit('run:event', { type: 'output', key, id: view.id, chunks: output.chunks, dropped: output.dropped || 0 });
        if (!view.running) { noteRun({ type: 'exit', key }); emit('run:event', { type: 'exit', key, id: view.id, run: view }); }
      }
    }
    if (terminals && terminals.ok) {
      const now = new Map((terminals.terminals || []).map((t) => [t.id, t]));
      for (const id of knownTerminals) {
        const t = now.get(id);
        if (!t) { liveTerminals.delete(id); emit('terminal:event', { type: 'closed', id }); continue; }
        const attached = await call('terminal.attach', id);
        // (ESC c: the terminal is cleared and reset, then drawn again from what the server kept of it)
        if (attached.ok) emit('terminal:event', { type: 'data', id, data: `\u001bc${attached.replay || ''}` });
        if (t.running === false) emit('terminal:event', { type: 'exit', id, terminal: t });
      }
    }
  }
  function wire() {
    if (socket || typeof connect !== 'function') return;
    socket = connect(`${backendUrl}/ws/server-files`, liveSocketOptions());
    socket.on('run:event', (payload) => { noteRun(payload); emit('run:event', payload); if (payload && payload.type === 'exit') filesMayHaveChanged(); });
    socket.on('run:state-changed', (payload) => emit('run:state-changed', payload));
    socket.on('terminal:event', (payload) => { noteTerminal(payload); emit('terminal:event', payload); if (payload && (payload.type === 'data' || payload.type === 'exit')) filesMayHaveChanged(1500); });
    socket.on('session:changed', (payload) => {
      if (payload && payload.state === 'stopped') sessionEnded('Stopped: your session on the server was stopped.');
      if (payload && payload.state === 'unavailable') sessionEnded('Stopped: the server\'s runner went away.');
      emit('session:changed', payload);
    });
    // (connected, or connected again after the server or the network was away: what the page shows may be stale)
    let connectedBefore = false;
    let failures = 0;
    socket.on('connect', () => {
      failures = 0;
      live = 'connected';
      emit('session:changed', { state: 'connected' });
      if (connectedBefore) catchUp().catch(() => {});
      connectedBefore = true;
    });
    socket.on('disconnect', () => { if (live === 'connected') live = 'connecting'; emit('session:changed', { state: 'disconnected' }); });
    // (no transport opened - neither the WebSocket nor long-polling: said once, after the second attempt in a row)
    socket.on('connect_error', () => {
      failures += 1;
      if (failures < LIVE_BLOCKED_AFTER || live === 'blocked') return;
      live = 'blocked';
      emit('session:changed', { state: 'live-blocked' });
    });
    if (typeof window !== 'undefined') window.addEventListener('focus', () => filesMayHaveChanged(100));
  }
  const on = (name) => (callback) => { wire(); listeners[name].add(callback); return () => listeners[name].delete(callback); };
  const overSocket = (name, payload) => { if (socket && socket.connected) { socket.emit(name, payload); return true; } return false; };

  /** The folder's question, then the call again with the answer (see the header). */
  async function trusted(send) {
    const answer = await send({});
    if (answer.ok || answer.code !== 'trust-required') return answer;
    const yes = await askFolderTrust({ purpose: answer.purpose, folder: answer.folder });
    if (!yes) return { ok: false, code: 'not-trusted', message: answer.purpose === 'terminal' ? 'No terminal was opened.' : 'Nothing was run.' };
    return send({ trustFolder: true });
  }

  const stateChanged = (answer) => { if (answer.ok && answer.state) emit('fs:state-changed', answer.state); return answer; };
  const fsLibrary = {
    state: () => call('fs.state'),
    chooseFolder: () => call('fs.chooseFolder'),
    open: (options) => call('fs.open', options).then(stateChanged),
    close: () => call('fs.close').then(stateChanged),
    setWatch: (enabled) => call('fs.setWatch', enabled),
    reveal: (rel) => call('fs.reveal', rel),
    // (options: { includeHidden } - "Show hidden files"; without it the call is what it always was)
    list: (folder, cursor, options) => (options ? call('fs.list', folder, cursor, options) : call('fs.list', folder, cursor)),
    folders: () => call('fs.folders'),
    find: (query, options) => call('fs.find', query, options),
    exists: (paths) => call('fs.exists', paths),
    count: (paths) => call('fs.count', paths),
    usage: () => call('fs.usage'),
    read: (rel) => call('fs.read', rel),
    readImage: (rel) => media(rel, 'image', 'image'),
    readMedia: (rel) => media(rel, 'media', 'media'),
    mediaKind: (rel) => call('fs.mediaKind', rel),
    version: (rel) => call('fs.version', rel),
    write: (rel, content, options) => call('fs.write', rel, content, options),
    createFile: (folder, name, content) => call('fs.createFile', folder, name, content),
    createFolder: (parent, name) => call('fs.createFolder', parent, name),
    rename: (rel, newName, options) => call('fs.rename', rel, newName, options),
    move: (rel, folder) => call('fs.move', rel, folder),
    duplicate: (rel) => call('fs.duplicate', rel),
    trash: (rel) => call('fs.trash', rel),
    // the trash of the folder (a server has no system trash): its totals, its items, put back, deleted for good
    trashTotals: () => call('fs.trashTotals'),
    trashList: () => call('fs.trashList'),
    trashRestore: (id, options) => call('fs.trashRestore', id, options),
    trashDelete: (ids) => call('fs.trashDelete', ids),
    trashEmpty: () => call('fs.trashEmpty'),
    readAll: () => call('fs.readAll'),
    onChanged: on('fs:changed'),
    onStateChanged: on('fs:state-changed'),
  };

  const run = {
    status: () => call('run.status'),
    rescan: () => call('run.rescan'),
    saveSettings: (partial) => call('run.saveSettings', partial),
    chooseBinary: () => call('run.chooseBinary'),
    saveInterpreter: (draft) => call('run.saveInterpreter', draft),
    deleteInterpreter: (id) => call('run.deleteInterpreter', id),
    resolve: (rel) => call('run.resolve', rel),
    choose: (rel, id, scope, folder) => call('run.choose', rel, id, scope, folder),
    start: (rel, options) => trusted((extra) => call('run.start', rel, { ...(options || {}), ...extra })),
    startBlock: (request, options) => trusted((extra) => call('run.startBlock', request, { ...(options || {}), ...extra })),
    resolveBlock: (request) => call('run.resolveBlock', request),
    chooseBlockFolder: () => call('run.chooseBlockFolder'),
    /** The hashes of the document's code blocks the user allowed with "Always" (kept by the server, per account). */
    blockTrust: (source) => call('run.blockTrust', source),
    stop: (rel) => call('run.stop', rel),
    input: (rel, text) => call('run.input', rel, text),
    endInput: (rel) => call('run.endInput', rel),
    clear: (rel) => call('run.clear', rel),
    runs: () => call('run.runs').then((answer) => { if (answer.ok) for (const r of answer.runs || []) if (r.running) liveRuns.set(r.key, r); return answer; }),
    forgetTrust: () => call('run.forgetTrust'),
    onEvent: on('run:event'),
    onStateChanged: on('run:state-changed'),
  };

  const terminal = {
    start: (request) => trusted((extra) => call('terminal.start', { ...(request || {}), ...extra })),
    send: (id, data) => (overSocket('terminal:send', { id, data }) ? Promise.resolve({ ok: true }) : call('terminal.send', id, data)),
    resize: (id, cols, rows) => call('terminal.resize', id, cols, rows),
    ack: (id, count) => (overSocket('terminal:ack', { id, count }) ? Promise.resolve({ ok: true }) : call('terminal.ack', id, count)),
    end: (id) => call('terminal.end', id),
    retitle: (id, title) => call('terminal.retitle', id, title),
    all: () => call('terminal.all').then((answer) => { if (answer.ok) for (const t of answer.terminals || []) liveTerminals.add(t.id); return answer; }),
    attach: (id) => call('terminal.attach', id),
    onEvent: on('terminal:event'),
  };

  const session = {
    status: () => call('session.status'),
    start: () => call('session.start'),
    stop: () => call('session.stop'),
    restart: () => call('session.restart'),
    /** The runner as an administrator sees it (read-only), with the user's own session: GET /api/server-files/status. */
    overview: async () => {
      try {
        const response = await apiFetch(`${backendUrl}/api/server-files/status`);
        return response.ok ? { ok: true, ...(await response.json()) } : { ok: false, code: 'error', message: 'The server refused the request.' };
      } catch {
        return OFFLINE;
      }
    },
    /** 'connecting' | 'connected' | 'blocked': the websocket of this page (what is printed arrives over it). */
    live: () => live,
    onChanged: on('session:changed'),
  };

  return { fsLibrary, run, terminal, session };
}

/** main.jsx: the bridges for this page when the server's answer says the feature is on for this user. */
export async function serverBridgeFor(info) {
  if (!info || !info.capabilities || !info.capabilities.serverFiles || info.capabilities.serverFiles.enabled !== true) return null;
  const [{ getBackendUrl, apiFetch }, { io }] = await Promise.all([import('../utils/backendUrl.js'), import('socket.io-client')]);
  return createServerBridge({ backendUrl: await getBackendUrl(), fetch: apiFetch, connect: io });
}
