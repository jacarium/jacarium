import { useEffect, useRef, useState } from 'react';
import { Plus, SquareTerminal } from 'lucide-react';
import { Button, EmptyState, Note } from '../../ui';
import ContextMenu, { ContextMenuDivider, ContextMenuItem } from '../../common/menus/ContextMenu';
import { useShortcut, useShortcutLabel } from '../../../shortcuts/useShortcut';
import { hostKind } from '../../../transport/hostBridge';
import { runnerUnavailableHint } from '../../../utils/filesAvailability';
import FilesUnavailableText from '../../common/FilesUnavailableText';
import { afterPanelMotion, panelMotionRunning } from '../../../utils/panelMotion';
import {
  clearTerminal, copyTerminalSelection, fitTerminal, focusTerminal, mountTerminal, newTerminal, pasteIntoTerminal, selectAllInTerminal, terminalSelection, useTerminals,
} from '../../../utils/runTerminals';

/**
 * The Terminal tab of the Run panel: the screen of the active terminal (an xterm.js instance kept by
 * src/utils/runTerminals.js; this component only gives it a place and a size), or what to do when there is none.
 *
 * The screen fills the tab and is fitted to it whenever the tab changes size (the panel is resized, the
 * window, a sidebar): the pty is told the new columns and rows. Right-click opens the shared context menu:
 * Copy, Paste, Select All, Clear. On macOS Cmd+C / Cmd+V are the system's own; elsewhere Ctrl+C belongs to the
 * program in the terminal, so copy and paste have their own shortcuts (terminal.copy / terminal.paste in the
 * registry: Ctrl+Shift+C / V by default, as terminals have them).
 *
 * Accessibility: the tab is a labelled group, and xterm.js runs in its screen-reader mode: it keeps the rows as
 * a list and a live region for what the program writes (an interactive shell is read as it answers - unlike
 * the Output tab's log, which only announces a run's start and end).
 *
 * @param {string} folder  where a new terminal starts: a folder relative to the Files folder ('' = that folder)
 */
export default function TerminalView({ folder = '' }) {
  const { terminals, activeId, available, reason, ready, error } = useTerminals();
  const container = useRef(null);
  const [menu, setMenu] = useState(null);   // { x, y, hasSelection }
  const menuNode = useRef(null);
  const active = terminals.find((t) => t.id === activeId) || null;
  const copyLabel = useShortcutLabel('terminal.copy');
  const pasteLabel = useShortcutLabel('terminal.paste');

  // the active terminal's screen in this tab, fitted; and again whenever the tab's size changes
  useEffect(() => {
    const el = container.current;
    if (!el || !active || !ready) return undefined;
    const detach = mountTerminal(active.id, el);
    focusTerminal(active.id);
    let frame = 0;
    let forget = null;
    // (while a panel slides - the Run panel itself, a sidebar beside the content - the size changes on every frame:
    // the terminal is fitted once, when the motion has ended; a motion that began after the size changed counts too)
    const wait = () => { if (!forget) forget = afterPanelMotion(fit); };
    function fit() {
      forget = null;
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; if (panelMotionRunning()) wait(); else fitTerminal(active.id); });
    }
    const observer = new ResizeObserver(() => { if (panelMotionRunning()) wait(); else fit(); });
    observer.observe(el);
    return () => { observer.disconnect(); if (forget) forget(); if (frame) cancelAnimationFrame(frame); detach(); };
  }, [active?.id, ready]);   // eslint-disable-line react-hooks/exhaustive-deps -- the terminal's id is what the screen follows

  useShortcut('terminal.copy', () => { if (!active || !terminalSelection(active.id)) return false; copyTerminalSelection(active.id); return undefined; }, { enabled: !!active });
  useShortcut('terminal.paste', () => { if (!active) return false; pasteIntoTerminal(active.id); return undefined; }, { enabled: !!active });

  if (available === false) {
    return (
      <div className="flex-1 min-h-0 overflow-auto p-3" data-testid="terminal-unavailable">
        {/* (the desktop: no terminal component, Run still works. A server: its runner is away, and nothing runs) */}
        {hostKind() === 'server'
          ? <Note tone="warning">{reason || 'The server\'s runner is not reachable.'} <FilesUnavailableText reason={runnerUnavailableHint()} /></Note>
          : <Note tone="warning">{reason || 'Terminals are not available on this computer.'} Run still works: its output shows in the Output tab.</Note>}
      </div>
    );
  }
  if (!active) {
    return (
      <div className="flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center" data-testid="terminal-empty">
        <EmptyState compact icon={SquareTerminal} title="No terminal is open" description={hostKind() === 'server' ? 'A shell in the server\'s runner, started in your folder. What you type runs with your rights there.' : 'Your shell, started in the Files folder. What you type runs with your rights.'} action={<Button onClick={() => newTerminal(folder)} data-testid="terminal-empty-new">New terminal</Button>} />
        {error && <p className="text-xs text-(--chart-bad) px-3 pb-3" role="alert" data-testid="terminal-error">{error}</p>}
      </div>
    );
  }
  const closeMenu = () => { setMenu(null); focusTerminal(active.id); };
  return (
    <div role="group" aria-label={`Terminal ${active.title}`} className="sc-terminal os-terminal border-0! flex-1 min-h-0 min-w-0 relative overflow-hidden" data-testid="terminal-view" data-terminal-id={active.id} data-terminal-kind={active.kind} data-terminal-state={active.running ? 'running' : 'ended'}>
      <div
        ref={container}
        className="absolute inset-0 px-2 py-1"
        data-testid="terminal-screen"
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, hasSelection: !!terminalSelection(active.id) }); }}
      />
      {!ready && <p className="absolute inset-0 flex items-center justify-center text-xs os-terminal-muted">Loading the terminal...</p>}
      {menu && (
        <ContextMenu ref={menuNode} isVisible x={menu.x} y={menu.y} onClose={closeMenu} label="Terminal" testId="terminal-menu">
          <TerminalMenuDismiss menu={menuNode} onDismiss={closeMenu} />
          <ContextMenuItem action="copy" label="Copy" shortcut={copyLabel || undefined} disabled={!menu.hasSelection} onClick={() => { copyTerminalSelection(active.id); closeMenu(); }} testId="terminal-menu-copy" />
          <ContextMenuItem action="paste" label="Paste" shortcut={pasteLabel || undefined} onClick={() => { setMenu(null); pasteIntoTerminal(active.id); }} testId="terminal-menu-paste" />
          <ContextMenuItem label="Select All" onClick={() => { selectAllInTerminal(active.id); closeMenu(); }} testId="terminal-menu-select-all" />
          <ContextMenuDivider />
          <ContextMenuItem label="Clear" onClick={() => { clearTerminal(active.id); setMenu(null); }} testId="terminal-menu-clear" />
          <ContextMenuItem icon={Plus} label="New Terminal" onClick={() => { setMenu(null); newTerminal(folder); }} testId="terminal-menu-new" />
        </ContextMenu>
      )}
    </div>
  );
}

/**
 * A press anywhere outside the open menu closes it (the menu itself handles Escape and gives the focus back). As
 * for the app's other menus: the menu's own node decides what "outside" is, so a press on one of its items never
 * closes it before the item's click arrives.
 */
function TerminalMenuDismiss({ menu, onDismiss }) {
  useEffect(() => {
    const outside = (event) => {
      if (menu.current && menu.current.contains(event.target)) return;
      onDismiss();
    };
    document.addEventListener('mousedown', outside, true);
    return () => document.removeEventListener('mousedown', outside, true);
  }, [menu, onDismiss]);
  return null;
}
