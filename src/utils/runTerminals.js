/**
 * The Run panel's terminals in a window (desktop only): which terminals there are, which one shows, and the
 * xterm.js instance of each. The pseudo-terminals themselves live in the main process
 * (electron/terminal-manager.cjs); this is their screen and keyboard.
 *
 *   - xterm.js (with its fit and web-links add-ons) is loaded the first time a terminal is needed - never at
 *     app start, never in a browser.
 *   - One xterm instance per terminal, kept in a registry with a host element of its own for as long as the
 *     terminal lives: the panel can be closed, another tab shown, zen entered - the instance and its
 *     scrollback stay, and TerminalView puts the host element back into the panel when it shows again. After
 *     a reload of the window the main process replays what each terminal showed last.
 *   - What the pty writes is drawn and then ACKNOWLEDGED to the main process, which holds a program back while
 *     the screen is behind (flow control: memory stays bounded on both sides). The scrollback is xterm's own
 *     ring (SCROLLBACK lines).
 *   - Colours and the font come from the theme's tokens (terminalTheme): the terminal surface, the same eight
 *     colours as the Output tab, the code font, the Interface text size; they are read again when the theme,
 *     high contrast, a colour-vision palette or the text size changes. xterm also keeps every colour a
 *     program picks at a readable contrast against the background (minimumContrastRatio).
 *   - A link in the output opens in the system's browser on Cmd/Ctrl+click only (through the app's own
 *     open-external check: http, https and mailto). Output is never trusted to open anything by itself.
 */
import { useSyncExternalStore } from 'react';
import { hostTerminal } from '../transport/hostBridge.js';

const SCROLLBACK = 5000;
const PENDING_CAP = 1024 * 1024;
// The preload's `terminal` bridge, when it is one (the calls the store starts on are there); see runPanel.js.
const BRIDGE_NEEDS = ['onEvent', 'all'];
const bridge = () => {
  const api = typeof window !== 'undefined' ? hostTerminal() : null;
  return api && BRIDGE_NEEDS.every((name) => typeof api[name] === 'function') ? api : null;
};
export const terminalsAvailable = () => !!bridge();

let state = {
  terminals: [],        // the main process's views: { id, kind, key, title, cwd, running, exitCode, ... }
  activeId: null,
  available: null,      // null: not asked yet; false: this computer has no terminal component
  reason: '',
  ready: false,         // xterm.js is loaded
  error: '',            // the last thing that did not work (shown in the tab)
};
const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };
const set = (patch) => { state = { ...state, ...patch }; emit(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const getState = () => state;
export const getTerminalsState = getState;
export const subscribeTerminals = subscribe;

const registry = new Map();   // id -> { term, fit, host, opened, pending }
let xterm = null;             // { Terminal, FitAddon, WebLinksAddon } once loaded
let loading = null;
let started = false;
let themeObserver = null;

// --- the theme's tokens as xterm's theme ---------------------------------------------------------------------------
let canvas = null;
/** Any CSS colour (a hex, rgb(), color-mix(), oklch()) as '#rrggbb' / '#rrggbbaa', or null. */
function toHex(value) {
  if (!value || typeof document === 'undefined') return null;
  try {
    if (!canvas) { canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const hex = (n) => n.toString(16).padStart(2, '0');
    if (a === 0) return null;
    // (the canvas holds premultiplied colour: divide the alpha back out)
    const un = (n) => Math.min(255, Math.round((n * 255) / a));
    return a === 255 ? `#${hex(r)}${hex(g)}${hex(b)}` : `#${hex(un(r))}${hex(un(g))}${hex(un(b))}${hex(a)}`;
  } catch { return null; }
}

// xterm.js takes its font size as a number of pixels. It is never a fixed one: the size is the computed size of the
// app's small text (text-xs, in rem) where the terminal is, so it follows the Interface text size like the rest of
// the app; where that cannot be measured it is the same share of the root size as it is now.
const TEXT_XS_REM = 0.75;
function fallbackFontPx() {
  const root = typeof document !== 'undefined' && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(document.documentElement).fontSize) : NaN;
  return Math.round(TEXT_XS_REM * (root > 0 ? root : 16));
}

/** xterm's theme and font from the app's tokens, as they are now. */
export function terminalTheme(scope = typeof document !== 'undefined' ? document.body : null) {
  if (!scope) return { theme: {}, fontFamily: 'monospace', fontSize: fallbackFontPx() };
  const probe = document.createElement('span');
  probe.className = 'os-terminal font-mono text-xs';
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;border:0';
  scope.appendChild(probe);
  const colour = (token, property = 'color') => { probe.style.setProperty(property, `var(${token})`); const value = toHex(getComputedStyle(probe)[property === 'color' ? 'color' : 'backgroundColor']); probe.style.removeProperty(property); return value; };
  const base = getComputedStyle(probe);
  const background = toHex(base.backgroundColor) || '#000000';
  const foreground = toHex(base.color) || '#ffffff';
  const muted = colour('--os-terminal-muted') || foreground;
  const named = {
    red: colour('--os-terminal-error'), green: colour('--os-terminal-success'), yellow: colour('--os-terminal-warning'),
    blue: colour('--os-code-number'), magenta: colour('--os-code-title'), cyan: colour('--os-code-string'),
  };
  const theme = {
    background, foreground, cursor: foreground, cursorAccent: background,
    selectionBackground: colour('--os-terminal-selection', 'background-color') || undefined,
    black: muted, brightBlack: muted, white: foreground, brightWhite: foreground,
  };
  for (const [name, value] of Object.entries(named)) {
    if (!value) continue;
    theme[name] = value;
    theme[`bright${name[0].toUpperCase()}${name.slice(1)}`] = value;
  }
  const fontFamily = base.fontFamily || 'monospace';
  const fontSize = Math.max(8, Math.round(parseFloat(base.fontSize) || fallbackFontPx()));
  const highContrast = document.documentElement.classList.contains('ra-high-contrast');
  probe.remove();
  return { theme, fontFamily, fontSize, minimumContrastRatio: highContrast ? 7 : 4.5 };
}

function applyTheme() {
  if (!registry.size) return;
  const look = terminalTheme();
  for (const entry of registry.values()) {
    if (!entry.term) continue;
    entry.term.options.theme = look.theme;
    entry.term.options.fontFamily = look.fontFamily;
    entry.term.options.fontSize = look.fontSize;
    entry.term.options.minimumContrastRatio = look.minimumContrastRatio;
    fitTerminal(entry.id);
  }
}
function watchTheme() {
  if (themeObserver || typeof MutationObserver === 'undefined') return;
  let frame = 0;
  themeObserver = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; applyTheme(); }); });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-dark-variant', 'data-gradient'] });
}

// --- xterm instances ---------------------------------------------------------------------------------------------------
function loadXterm() {
  if (xterm) return Promise.resolve(xterm);
  if (!loading) {
    loading = Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/addon-web-links'), import('@xterm/xterm/css/xterm.css')])
      .then(([core, fit, links]) => { xterm = { Terminal: core.Terminal, FitAddon: fit.FitAddon, WebLinksAddon: links.WebLinksAddon }; set({ ready: true }); return xterm; })
      .catch((error) => { loading = null; set({ error: `The terminal could not be loaded: ${error && error.message}` }); throw error; });
  }
  return loading;
}

const entryOf = (id) => {
  if (!registry.has(id)) registry.set(id, { id, term: null, fit: null, host: null, opened: false, pending: '', cols: 0, rows: 0 });
  return registry.get(id);
};

function writeAcked(entry, data) {
  const api = bridge();
  entry.term.write(data, () => { if (api) api.ack(entry.id, data.length).catch(() => {}); });
}

/** The xterm instance of a terminal, made when xterm.js is loaded (what arrived before is written then). */
function ensureTerm(id) {
  const entry = entryOf(id);
  if (entry.term || !xterm) return entry;
  const look = terminalTheme();
  const term = new xterm.Terminal({
    cursorBlink: true, scrollback: SCROLLBACK, allowProposedApi: false, convertEol: false,
    theme: look.theme, fontFamily: look.fontFamily, fontSize: look.fontSize, minimumContrastRatio: look.minimumContrastRatio,
    macOptionIsMeta: false, rightClickSelectsWord: false,
    // xterm's accessible buffer: the rows as a list and a live region for what arrives, for screen readers
    screenReaderMode: true,
  });
  const fit = new xterm.FitAddon();
  term.loadAddon(fit);
  // a link opens only with the platform's modifier held, and only what the app's own check lets through
  term.loadAddon(new xterm.WebLinksAddon((event, uri) => {
    const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '');
    if (!(mac ? event.metaKey : event.ctrlKey)) return;
    if (window.electronAPI && window.electronAPI.openExternal) window.electronAPI.openExternal(uri);
  }));
  const api = bridge();
  term.onData((data) => { if (api) api.send(id, data).catch(() => {}); });
  const host = document.createElement('div');
  host.className = 'sc-terminal-host';
  host.dataset.terminalId = id;
  Object.assign(entry, { term, fit, host });
  if (entry.pending) { const data = entry.pending; entry.pending = ''; writeAcked(entry, data); }
  watchTheme();
  return entry;
}

/** Put a terminal's screen into `container` (TerminalView), opening it the first time; returns the detach. */
export function mountTerminal(id, container) {
  const entry = ensureTerm(id);
  if (!entry.term || !container) return () => {};
  container.appendChild(entry.host);
  if (!entry.opened) { entry.term.open(entry.host); entry.opened = true; }
  fitTerminal(id);
  return () => { if (entry.host && entry.host.parentNode === container) container.removeChild(entry.host); };
}

/** Fit a terminal to its host's size and tell the pty (when the size changed). */
export function fitTerminal(id) {
  const entry = registry.get(id);
  if (!entry || !entry.term || !entry.opened || !entry.host.isConnected) return;
  if (!entry.host.clientWidth || !entry.host.clientHeight) return;
  try { entry.fit.fit(); } catch { return; }
  const { cols, rows } = entry.term;
  if (cols === entry.cols && rows === entry.rows) return;
  entry.cols = cols;
  entry.rows = rows;
  const api = bridge();
  if (api) api.resize(id, cols, rows).catch(() => {});
}

export function focusTerminal(id) {
  const entry = registry.get(id);
  if (entry && entry.term && entry.opened) entry.term.focus();
}
/** The terminal's selected text ('' when nothing is selected). */
export const terminalSelection = (id) => { const entry = registry.get(id); return entry && entry.term ? entry.term.getSelection() : ''; };
export async function copyTerminalSelection(id) {
  const text = terminalSelection(id);
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
/** Paste the clipboard's text into the terminal (bracketed when the program asked for that: xterm's paste). */
export async function pasteIntoTerminal(id) {
  const entry = registry.get(id);
  if (!entry || !entry.term) return false;
  try { const text = await navigator.clipboard.readText(); if (text) entry.term.paste(text); entry.term.focus(); return !!text; } catch { return false; }
}
export function selectAllInTerminal(id) { const entry = registry.get(id); if (entry && entry.term) entry.term.selectAll(); }
export function clearTerminal(id) { const entry = registry.get(id); if (entry && entry.term) { entry.term.clear(); entry.term.focus(); } }
/** What a terminal shows, as text (tests; nothing in the app reads a terminal's screen). */
export function terminalText(id) {
  const entry = registry.get(id);
  if (!entry || !entry.term) return '';
  const buffer = entry.term.buffer.active;
  const lines = [];
  for (let i = 0; i < buffer.length; i++) { const line = buffer.getLine(i); if (line) lines.push(line.translateToString(true)); }
  return lines.join('\n').replace(/\n+$/, '');
}

function forget(id) {
  const entry = registry.get(id);
  if (entry) {
    try { if (entry.host && entry.host.parentNode) entry.host.parentNode.removeChild(entry.host); if (entry.term) entry.term.dispose(); } catch { /* disposed */ }
    registry.delete(id);
  }
  const terminals = state.terminals.filter((t) => t.id !== id);
  const at = state.terminals.findIndex((t) => t.id === id);
  const activeId = state.activeId === id ? (terminals[Math.min(Math.max(at, 0), terminals.length - 1)] || { id: null }).id : state.activeId;
  set({ terminals, activeId });
}

// --- the bridge ----------------------------------------------------------------------------------------------------------
function upsert(view, { activate = false } = {}) {
  const has = state.terminals.some((t) => t.id === view.id);
  const terminals = has ? state.terminals.map((t) => (t.id === view.id ? view : t)) : [...state.terminals, view];
  set({ terminals, ...(activate || !state.activeId ? { activeId: view.id } : {}) });
}

function onEvent(event) {
  if (!event || typeof event.id !== 'string') return;
  if (event.type === 'created') {
    upsert(event.terminal, { activate: true });
    loadXterm().then(() => { ensureTerm(event.id); emit(); }).catch(() => {});
  } else if (event.type === 'data') {
    const entry = entryOf(event.id);
    if (entry.term) writeAcked(entry, event.data);
    else {
      // (before xterm.js is there: kept, bounded, and acknowledged so the program is not held back by a screen that does not exist yet)
      entry.pending = (entry.pending + event.data).slice(-PENDING_CAP);
      const api = bridge();
      if (api) api.ack(event.id, event.data.length).catch(() => {});
    }
  } else if (event.type === 'exit') {
    upsert(event.terminal);
    if (event.terminal.kind === 'shell') { const api = bridge(); if (api) api.end(event.id).catch(() => {}); return; }   // (a shell that ended takes its terminal with it)
    const entry = registry.get(event.id);
    const how = event.terminal.exitCode != null ? `Exited with code ${event.terminal.exitCode}` : event.terminal.signal ? 'Stopped' : 'Ended';
    if (entry && entry.term) entry.term.write(`\r\n\x1b[2m[${how}]\x1b[0m\r\n`);
  } else if (event.type === 'renamed') {
    upsert(event.terminal);
  } else if (event.type === 'closed') {
    forget(event.id);
  }
}

/** Listen to the main process and take up the terminals of this session (after a reload: with what they showed). Once. */
export function startTerminals() {
  const api = bridge();
  if (!api || started) return;
  started = true;
  api.onEvent(onEvent);
  api.all().then(async (answer) => {
    if (!answer || !answer.ok) return;
    set({ available: answer.available, reason: answer.reason || '' });
    if (!answer.terminals.length) return;
    for (const view of answer.terminals) upsert(view);
    await loadXterm();
    for (const view of answer.terminals) {
      const attached = await api.attach(view.id).catch(() => null);
      const entry = ensureTerm(view.id);
      if (attached && attached.ok && attached.replay && entry.term) entry.term.write(attached.replay);
    }
    emit();
  }).catch(() => {});
}

/** A new terminal in a folder of the Files folder ('' = the Files folder; the home folder when there is none). */
export async function newTerminal(folder = '') {
  const api = bridge();
  if (!api) return null;
  set({ error: '' });
  loadXterm().catch(() => {});
  const answer = await api.start({ folder }).catch(() => ({ ok: false, message: 'The terminal could not be started.' }));
  if (!answer.ok) {
    if (answer.code === 'no-pty') set({ available: false, reason: answer.message });
    else if (answer.code !== 'not-trusted') set({ error: answer.message || 'The terminal could not be started.' });
    return null;
  }
  upsert(answer.terminal, { activate: true });
  return answer.terminal;
}
export async function closeTerminal(id) { const api = bridge(); if (api) await api.end(id).catch(() => {}); }
export async function renameTerminal(id, title) {
  const api = bridge();
  if (!api) return false;
  const answer = await api.retitle(id, title).catch(() => null);
  if (answer && answer.ok) upsert(answer.terminal);
  return !!(answer && answer.ok);
}
export const showTerminal = (id) => { if (state.terminals.some((t) => t.id === id)) set({ activeId: id }); };
/** A run was started in a terminal (Run in: Terminal): show it. */
export function showRunTerminal(view) { if (view) { upsert(view, { activate: true }); loadXterm().then(() => { ensureTerm(view.id); emit(); }).catch(() => {}); } }

export function useTerminals() { return useSyncExternalStore(subscribe, getState, getState); }
