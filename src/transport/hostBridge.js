/**
 * The HOST of Files, the Run panel and its terminals: where files are read and programs run. There are two, and
 * the app's stores and UI do not know which one they talk to:
 *
 *   - the desktop app: Electron's main process, through the preload's bridges (window.electronAPI.fsLibrary,
 *     .run, .terminal - electron/preload.cjs). Everything is local: this computer's folder, its interpreters.
 *   - a self-hosted server, in a browser: the server's RUNNER container, through the backend
 *     (src/transport/serverBridge.js implements the SAME three bridges over HTTP and a websocket; main.jsx
 *     installs it when the server's administrator enabled the feature for the instance).
 *
 * The bridges have one shape - the preload's: every call answers { ok: true, ... } | { ok: false, code,
 * message }, events arrive through onEvent / onStateChanged / onChanged. The stores (src/storage/fsLibrary.js,
 * src/utils/runPanel.js, runTerminals.js, runBlocks.js) ask this module for their bridge at the moment of each
 * call. The desktop always wins: a desktop app never runs anything on a server, even when it is linked to one.
 *
 * The server's bridge also has what a desktop has no use for:
 *   session   the user's session in the runner - status, start, stop, restart (the Run panel's indicator)
 *   run.blockTrust(source)   which code blocks of a document the user allowed: kept by the server per account
 */
let server = null;

const desktop = () => (typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : null);

/** main.jsx, before the app is loaded: the server's bridges ({ fsLibrary, run, terminal, session }), or null. */
export function installServerBridge(bridge) { server = bridge || null; }

/** The server's bridges when THEY are the host here (never in the desktop app). */
export const serverHost = () => (desktop() ? null : server);

/** 'desktop' | 'server' | null (a browser on a server without the feature, or without a server). */
export const hostKind = () => (desktop() ? 'desktop' : server ? 'server' : null);

export const hostFsLibrary = () => { const d = desktop(); return d ? d.fsLibrary : server ? server.fsLibrary : undefined; };
export const hostRun = () => { const d = desktop(); return d ? d.run || null : server ? server.run : null; };
export const hostTerminal = () => { const d = desktop(); return d ? d.terminal || null : server ? server.terminal : null; };
/** The user's session in the server's runner (null on the desktop: it runs locally). */
export const hostSession = () => (serverHost() ? server.session : null);

/** "on this computer" / "on this server": where programs run, for the words the UI uses. */
export const hostPlace = () => (hostKind() === 'server' ? 'this server' : 'this computer');
