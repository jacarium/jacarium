/**
 * The folder's question on a server: "Run code from this folder?" - asked once per account before anything in
 * the user's folder runs or a terminal opens there. The desktop app asks it with a native dialog in the main
 * process (electron/run-ipc.cjs confirmTrust); a browser has none, so the server refuses with `trust-required`
 * and the server's bridge (src/transport/serverBridge.js) asks here, in the page, with the same words - and
 * sends the call again with the answer. The answer is kept by the SERVER (per account), not by this page.
 *
 * One question at a time; RunFolderTrustConfirm (mounted by RunPanelLayout) shows it.
 */
import { useSyncExternalStore } from 'react';

let pending = null;   // { purpose: 'run' | 'block' | 'terminal', folder, answer(boolean) }
const listeners = new Set();
const set = (next) => { pending = next; for (const fn of listeners) fn(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function useFolderTrustQuestion() { return useSyncExternalStore(subscribe, () => pending, () => pending); }
export const getFolderTrustQuestion = () => pending;

/** Ask; resolves to true (Run / Open Terminal) or false (Cancel, Escape, a newer question). */
export function askFolderTrust({ purpose = 'run', folder = '' } = {}) {
  if (pending) pending.answer(false);
  return new Promise((resolve) => {
    const mine = { purpose, folder, answer: (yes) => { if (pending === mine) set(null); resolve(yes === true); } };
    set(mine);
  });
}
export function answerFolderTrust(yes) { if (pending) pending.answer(yes); }
