/**
 * The user's SESSION in a server's runner, for the Run panel's indicator (RunnerStatus): is the runner there, is
 * there a session of this user in it, and how much of theirs runs.
 *
 *   status   'running'      the runner is reachable and the user has a session (with `runs` and `terminals`)
 *            'stopped'      the runner is reachable; nothing of this user runs in it
 *            'unavailable'  the runner is not reachable or not deployed (`reason`, and `hint`: how to deploy it).
 *                           Nothing is run anywhere else.
 *            'unknown'      not asked yet
 *
 * start / stop / restart act on the USER'S OWN session only: Stop (the indicator's Terminate) ends every program and terminal of this user
 * in the runner (the runner kills by the user's uid), Restart is Stop then Start - a fresh session, for when
 * something hangs. Nobody else's session is touched, and the runner CONTAINER is not this page's (or the
 * app's) to start or stop: that is systemd's on the server.
 *
 *   live     'blocked' when the page's live connection to the server cannot be made (src/transport/serverBridge.js):
 *            programs and terminals still start, but what they print cannot reach this page. '' otherwise.
 *
 * The desktop app has no session - it runs locally - and this store stays empty there (hostSession() is null).
 * Kept current by the server's pushes (session:changed) and a slow poll while an indicator is shown.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { hostSession } from '../transport/hostBridge.js';

const POLL_MS = 20000;
const EMPTY = Object.freeze({ status: 'unknown', runs: 0, terminals: 0, reason: '', hint: '', busy: '', announcement: '', live: '' });
let state = EMPTY;
const listeners = new Set();
let wired = false;
let watchers = 0;
let timer = null;

function set(patch) {
  const next = { ...state, ...patch };
  // (said once, when the state itself changes: not for every count)
  if (patch.status && patch.status !== state.status && state.status !== 'unknown') next.announcement = `Runner: ${LABELS[patch.status] || patch.status}`;
  state = Object.freeze(next);
  for (const fn of listeners) fn();
}
const LABELS = { running: 'Running', stopped: 'Stopped', unavailable: 'Unavailable', unknown: 'Checking' };
export const runnerStatusLabel = (status) => LABELS[status] || LABELS.unknown;

function take(answer) {
  if (answer && answer.ok && answer.session) {
    const s = answer.session;
    set({ status: ['running', 'stopped', 'unavailable'].includes(s.state) ? s.state : 'unknown', runs: Number(s.runs) || 0, terminals: Number(s.terminals) || 0, reason: s.reason || '', hint: s.hint || '' });
  } else {
    set({ status: 'unavailable', runs: 0, terminals: 0, reason: (answer && answer.message) || 'The server did not answer.', hint: '' });
  }
}

export const runnerSessionAvailable = () => !!hostSession();
/**
 * What of the user's is running in the server's runner right now, in words ("1 program and 2 terminals"), or ''
 * when nothing is (or there is no runner). Asked before signing out: signing out stops it (docs/SELF_HOSTING.md).
 */
export async function runningOnServer() {
  if (!hostSession()) return '';
  const now = await refreshRunnerSession().catch(() => null);
  if (!now || now.status !== 'running') return '';
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  return [part(now.runs, 'program'), part(now.terminals, 'terminal')].filter(Boolean).join(' and ');
}
export const getRunnerSession = () => state;
export async function refreshRunnerSession() {
  const api = hostSession();
  if (!api) return state;
  take(await api.status().catch(() => null));
  return state;
}

async function act(name) {
  const api = hostSession();
  if (!api || state.busy) return state;
  set({ busy: name });
  const answer = await api[name]().catch(() => null);
  set({ busy: '' });
  take(answer);
  return state;
}
export const startRunnerSession = () => act('start');
export const stopRunnerSession = () => act('stop');
export const restartRunnerSession = () => act('restart');

function wire() {
  const api = hostSession();
  if (wired || !api) return;
  wired = true;
  // (the server says "something changed" - a session ended, the runner went away, the socket came back: ask)
  const liveNow = () => (typeof api.live === 'function' && api.live() === 'blocked' ? 'blocked' : '');
  api.onChanged((change) => {
    const live = change && change.state === 'live-blocked' ? 'blocked' : change && change.state === 'connected' ? '' : liveNow();
    if (live !== state.live) set({ live });
    refreshRunnerSession();
  });
  if (liveNow() !== state.live) set({ live: liveNow() });
}
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** The session's state for an indicator; asks now, on the server's pushes and every 20 s while one is shown. */
export function useRunnerSession() {
  useEffect(() => {
    if (!hostSession()) return undefined;
    wire();
    watchers += 1;
    refreshRunnerSession();
    if (!timer) timer = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) refreshRunnerSession(); }, POLL_MS);
    return () => { watchers -= 1; if (!watchers && timer) { clearInterval(timer); timer = null; } };
  }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** For tests (jsdom). */
export function resetRunnerSessionForTests() { state = EMPTY; wired = false; watchers = 0; if (timer) { clearInterval(timer); timer = null; } }
