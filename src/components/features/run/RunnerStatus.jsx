import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { ConfirmationModal } from '../../ui';
import StatusIndicator from '../../StatusIndicator';
import ContextMenu, { ContextMenuItem } from '../../common/menus/ContextMenu';
import { runnerUnavailableHint } from '../../../utils/filesAvailability';
import { restartRunnerSession, runnerSessionAvailable, runnerStatusLabel, startRunnerSession, stopRunnerSession, useRunnerSession } from '../../../utils/runnerSession';

const TONE = { running: 'success', stopped: 'warning', unavailable: 'danger', unknown: 'warning' };
// what the label says while an action of the user's is on its way (the colour stays the state's own)
const BUSY = { start: 'Starting…', stop: 'Stopping…', restart: 'Restarting…' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// the room a menu of two rows needs under the label; with less, it opens above it
const MENU_ROOM = 120;

/**
 * The runner's indicator in the Run panel's header, beside the panel's own buttons - on a self-hosted server
 * only: the desktop app runs programs locally and shows nothing here.
 *
 *   Running (n)   the server's runner is reachable and the user has a session in it; n = the user's own
 *                 programs and terminals                  -> the label opens a menu: Terminate, Restart
 *   Stopped       the runner is reachable, nothing of the user runs       -> the label opens a menu: Start
 *   Unavailable   the runner is not reachable or not deployed; the tooltip says why, and the command an
 *                 administrator runs on the server to find out more (the same words for everyone).
 *                 Nothing is run anywhere else, and nothing is offered: the label is not a button.
 *
 * The label itself is the control (a menu button with the shared disclosure chevron; the shared context menu
 * under it, above it when the window has no room below): Enter / Space / Arrow Down open it, the arrows move,
 * Escape closes it and the label has the focus again. Terminate and Restart ask first (the shared confirmation
 * dialog) when something of the user's runs: both end it. While an action is on its way the label says so
 * ("Stopping…") and opens nothing.
 *
 * The actions are for the user's own session (src/utils/runnerSession.js): never anyone else's, never the
 * container. The state is a labelled status, and a change of it is said politely (aria-live) - the counts
 * are not announced as they move.
 */
export default function RunnerStatus() {
  const session = useRunnerSession();
  const [menu, setMenu] = useState(null);   // { x, y } while the menu is open
  const [confirming, setConfirming] = useState(null);   // 'stop' | 'restart' while the dialog asks
  const button = useRef(null);
  const menuNode = useRef(null);
  const { status, runs, terminals, reason, busy, announcement } = session;
  const offers = !busy && (status === 'running' || status === 'stopped');
  const open = !!menu && offers;
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => {
      if (menuNode.current && menuNode.current.contains(event.target)) return;
      if (button.current && button.current.contains(event.target)) return;   // (the label toggles it itself)
      setMenu(null);
    };
    document.addEventListener('mousedown', outside, true);
    return () => document.removeEventListener('mousedown', outside, true);
  }, [open]);
  if (!runnerSessionAvailable()) return null;
  const count = runs + terminals;
  const label = (busy && BUSY[busy]) || `${runnerStatusLabel(status)}${status === 'running' && count ? ` (${count})` : ''}`;
  const detail = status === 'running'
    ? `The server's runner is running your session: ${plural(runs, 'program')} and ${plural(terminals, 'terminal')} of yours.${count > 0 ? ' They keep running when you close this page; Terminate ends them.' : ''}`
    : status === 'stopped'
      ? 'The server\'s runner is reachable. Nothing of yours runs in it; a session starts with the first run, terminal or look at your files.'
      : status === 'unavailable'
        ? `${reason || 'The server\'s runner is not reachable.'} Nothing is run anywhere else. ${runnerUnavailableHint().text}`
        : 'Asking the server about its runner.';
  const indicator = <StatusIndicator status={TONE[status] || 'warning'} label={`Runner: ${label}`} />;
  const openMenu = () => {
    if (!offers) return;   // (an action is on its way: nothing opens, now or when it has ended)
    const rect = button.current?.getBoundingClientRect();
    if (!rect) { setMenu({ x: 0, y: 0 }); return; }
    const below = window.innerHeight - rect.bottom >= MENU_ROOM;
    setMenu({ x: Math.round(rect.left), y: below ? Math.round(rect.bottom) + 4 : Math.round(rect.top) - 4 });
  };
  const choose = (action) => { setMenu(null); action(); };
  // Terminate and Restart both end what runs: they ask first when something does
  const ending = (name, action) => () => { setMenu(null); if (count > 0) setConfirming(name); else action(); };
  return (
    <div className="flex items-center gap-1 shrink-0" data-testid="runner-status" data-runner-status={status} data-runner-count={count} data-runner-busy={busy || undefined}>
      {status === 'running' || status === 'stopped' ? (
        <button
          ref={button}
          type="button"
          onClick={() => (open ? setMenu(null) : openMenu())}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); openMenu(); } }}
          disabled={!!busy}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Runner: ${label}. ${detail}`}
          title={detail}
          className={`flex items-center gap-1 px-1 py-0.5 rounded-sm transition-colors hover:bg-os-card-secondary disabled:hover:bg-transparent disabled:cursor-default focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${open ? 'bg-os-card-secondary' : ''}`}
          data-testid="runner-status-label"
        >
          {indicator}
          <ChevronDown size={12} aria-hidden="true" className="text-os-text-muted" />
        </button>
      ) : (
        <span role="group" aria-label={`Runner: ${label}. ${detail}`} title={detail} className="px-1" data-testid="runner-status-label">
          {indicator}
        </span>
      )}
      <span role="status" aria-live="polite" className="sr-only" data-testid="runner-status-announcement">{announcement}</span>
      {open && (
        <ContextMenu ref={menuNode} isVisible x={menu.x} y={menu.y} onClose={() => setMenu(null)} label="Your session in the runner" testId="runner-menu">
          {status === 'stopped' && <ContextMenuItem action="sessionStart" label="Start" hint="Starts your session in the runner" onClick={() => choose(startRunnerSession)} testId="runner-menu-start" />}
          {status === 'running' && (
            <>
              <ContextMenuItem action="sessionTerminate" danger label="Terminate" hint="Ends your programs and terminals on the server" onClick={ending('stop', stopRunnerSession)} testId="runner-menu-terminate" />
              <ContextMenuItem action="sessionRestart" label="Restart" hint="Ends them, then starts a fresh session" onClick={ending('restart', restartRunnerSession)} testId="runner-menu-restart" />
            </>
          )}
        </ContextMenu>
      )}
      <ConfirmationModal
        isOpen={!!confirming}
        type="warning"
        title={confirming === 'restart' ? 'Restart your session?' : 'Terminate your session?'}
        message={`This ends ${plural(runs, 'program')} and ${plural(terminals, 'terminal')} of yours on the server. What they have not saved is lost.`}
        confirmLabel={confirming === 'restart' ? 'Restart' : 'Terminate'}
        onConfirm={() => { const action = confirming === 'restart' ? restartRunnerSession : stopRunnerSession; setConfirming(null); action(); }}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}
