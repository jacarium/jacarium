import { Power, PowerOff, RefreshCw } from 'lucide-react';
import { IconButton } from '../../ui';
import StatusIndicator from '../../StatusIndicator';
import { runnerUnavailableHint } from '../../../utils/filesAvailability';
import { restartRunnerSession, runnerSessionAvailable, runnerStatusLabel, startRunnerSession, stopRunnerSession, useRunnerSession } from '../../../utils/runnerSession';

const TONE = { running: 'success', stopped: 'warning', unavailable: 'danger', unknown: 'warning' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The runner's indicator in the Run panel's header, beside the panel's own buttons - on a self-hosted server
 * only: the desktop app runs programs locally and shows nothing here.
 *
 *   Running (n)   the server's runner is reachable and the user has a session in it; n = the user's own
 *                 programs and terminals                                   -> Restart session, Stop session
 *   Stopped       the runner is reachable, nothing of the user runs        -> Start session
 *   Unavailable   the runner is not reachable or not deployed; the tooltip says why, and the command an
 *                 administrator runs on the server to find out more (the same words for everyone).
 *                 Nothing is run anywhere else.
 *
 * The buttons act on the user's own session (src/utils/runnerSession.js): never on anyone else's, never on the
 * container. The shared status dot and icon buttons; the state is a labelled status, and a change of it is said
 * politely (aria-live) - the counts are not announced as they move.
 */
export default function RunnerStatus() {
  const session = useRunnerSession();
  if (!runnerSessionAvailable()) return null;
  const { status, runs, terminals, reason, busy, announcement } = session;
  const count = runs + terminals;
  const label = `${runnerStatusLabel(status)}${status === 'running' && count ? ` (${count})` : ''}`;
  const detail = status === 'running'
    ? `The server's runner is running your session: ${plural(runs, 'program')} and ${plural(terminals, 'terminal')} of yours.${count > 0 ? ' They keep running when you close this page; Stop ends them.' : ''}`
    : status === 'stopped'
      ? 'The server\'s runner is reachable. Nothing of yours runs in it; a session starts with the first run, terminal or look at your files.'
      : status === 'unavailable'
        ? `${reason || 'The server\'s runner is not reachable.'} Nothing is run anywhere else. ${runnerUnavailableHint().text}`
        : 'Asking the server about its runner.';
  return (
    <div className="flex items-center gap-1 shrink-0" data-testid="runner-status" data-runner-status={status} data-runner-count={count}>
      <span role="group" aria-label={`Runner: ${label}. ${detail}`} title={detail} className="px-1" data-testid="runner-status-label">
        <StatusIndicator status={TONE[status] || 'warning'} label={`Runner: ${label}`} />
      </span>
      <span role="status" aria-live="polite" className="sr-only" data-testid="runner-status-announcement">{announcement}</span>
      {status === 'stopped' && <IconButton icon={Power} label="Start your session in the runner" onClick={startRunnerSession} disabled={!!busy} data-testid="runner-start" />}
      {status === 'running' && (
        <>
          <IconButton icon={RefreshCw} label="Restart your session: stops your programs and terminals on the server, then starts a fresh session" onClick={restartRunnerSession} disabled={!!busy} data-testid="runner-restart" />
          <IconButton icon={PowerOff} label="Stop your session: ends your programs and terminals on the server" onClick={stopRunnerSession} disabled={!!busy} data-testid="runner-stop" />
        </>
      )}
    </div>
  );
}
