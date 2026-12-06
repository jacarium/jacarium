/**
 * Why Files (and with it the Run panel, its terminals and the Run buttons of code blocks) is not offered on this
 * page, in words the reader can act on - from what the page knows: whether it is the desktop app, what the
 * backend's /api/capabilities answer says (its sign-in mode, capabilities.serverFiles.enabled) and whether a
 * host for Files was installed (src/transport/hostBridge.js).
 *
 *   kind        when                                                         what it says
 *   null        Files is here (the desktop app, a server that provides it)   -
 *   'off'       a self-hosted server with accounts, Files turned off         the command that turns it on
 *   'open'      a self-hosted server without sign-in (--auth-mode none)      Files needs accounts
 *   'failed'    the server offers Files but this page could not start it     reload
 *   'elsewhere' any other browser (no server, or one that cannot have it)    where Files exists
 *
 * A server with Files on whose RUNNER is not reachable still offers Files (the row is enabled; the Run panel's
 * indicator and the Terminal tab say the runner is away): runnerUnavailableHint() is the sentence that follows
 * the server's reason there.
 *
 * Everyone reads the same sentence, administrator or not, with the exact command: someone who cannot run it can
 * tell the administrator what to do.
 *
 * Each answer is { kind, text, command, doc }: `text` is the whole sentence as plain text (a tooltip, a menu
 * row's hint, an error message), with the command in double quotes; `command` is that command when there is
 * one, for a place that can set it in the code font (FilesUnavailableText); `doc` is the section of the
 * self-hosting guide about it, or null.
 */
import { getBackendInfo, isDesktopApp } from './platform.js';
import { hostKind } from '../transport/hostBridge.js';

/** "Files and running code" in the self-hosting guide (the same form as Settings > About's update link). */
export const FILES_DOC = 'https://github.com/jacarium/jacarium/blob/main/docs/SELF_HOSTING.md#files-and-running-code';
/** "When the live connection is blocked" in the self-hosting guide. */
export const LIVE_CONNECTION_DOC = 'https://github.com/jacarium/jacarium/blob/main/docs/SELF_HOSTING.md#when-the-live-connection-is-blocked';
export const FILES_ON_COMMAND = 'jacarium-server files on';
export const DOCTOR_COMMAND = 'jacarium-server doctor';

const answer = (kind, text, command = '', doc = null) => ({ kind, text, command, doc });
const HERE = answer(null, '');

/** See the table above. */
export function filesUnavailable() {
  if (isDesktopApp() || hostKind()) return HERE;
  const info = getBackendInfo();
  const mode = info?.auth?.mode || info?.authMode;
  if (mode === 'accounts') {
    if (info.capabilities?.serverFiles?.enabled === true) return answer('failed', 'Files could not start on this page. Reload the page to try again.');
    return answer('off', `Files is turned off on this server. An administrator can turn it on with "${FILES_ON_COMMAND}" on the server.`, FILES_ON_COMMAND, FILES_DOC);
  }
  if (mode === 'none') return answer('open', 'Files needs accounts, and this server runs without sign-in (--auth-mode none), so it cannot be turned on here.');
  return answer('elsewhere', 'Files is available in the desktop app, or on a self-hosted server with Files turned on.');
}

/**
 * What to do when a server's runner is not reachable (Files is on, nothing can run): the command that says what
 * is wrong and how to fix it. Follows the server's own reason.
 */
export function runnerUnavailableHint() {
  return answer('runner', `The runner is not running. An administrator can find out why, and how to start it, with "${DOCTOR_COMMAND}" on the server.`, DOCTOR_COMMAND, FILES_DOC);
}

/**
 * The page's live connection to the server cannot be made (neither a WebSocket nor long-polling): programs and
 * terminals still start on the server, but nothing they print arrives here. The usual cause on a self-hosted
 * server is a certificate the browser does not trust - the exception made for the page is not one for its
 * live connections - or a proxy in front of the server that does not pass them on.
 */
export function liveConnectionBlocked() {
  return answer('live', 'Live connection blocked: what your programs and terminals print cannot reach this page. The browser may not trust this server\'s certificate, or a proxy in front of the server does not pass the connection on.', '', LIVE_CONNECTION_DOC);
}
