import { useEffect, useState } from 'react';
import { Pencil, Play, Plus, RotateCw, Square, Trash2, X } from 'lucide-react';
import { EmptyState, IconButton, Select, SubTabs, TextInput } from '../../ui';
import ErrorBoundary from '../../common/ErrorBoundary';
import { useShortcut, useShortcutHint } from '../../../shortcuts/useShortcut';
import { clearRun, endLabel, rerunFile, setRunPanelOpen, setRunPanelTab, showRun, stopRun, useRunPanel } from '../../../utils/runPanel';
import { closeTerminal, focusTerminal, newTerminal, renameTerminal, showTerminal, startTerminals, terminalsAvailable, useTerminals } from '../../../utils/runTerminals';
import OutputView from './OutputView';
import TerminalView from './TerminalView';
import RunnerStatus from './RunnerStatus';
import LiveConnectionNotice from './LiveConnectionNotice';

/** The panel's tabs: Output (what Run printed) and Terminal (shells, and the runs sent to a terminal). */
const PANEL_TABS = [
  { id: 'output', label: 'Output', testId: 'run-tab-output' },
  { id: 'terminal', label: 'Terminal', testId: 'run-tab-terminal' },
];

/**
 * The Run panel: the bottom panel of the Documents page's content column (RunPanelLayout places it). A labelled
 * region with a tab strip (the shared SubTabs) and, at the strip's right, what the active tab offers:
 *
 *   Output    which run is shown when there are several (one per file), Run again, Stop, Clear;
 *   Terminal  which terminal is shown when there are several, New terminal, Rename, Close terminal (which ends
 *             its shell and what runs in it);
 *
 * then - on a self-hosted server - the runner's indicator with the user's session controls (RunnerStatus),
 * and Close panel. A run's start and its end are said in a polite status line (visually hidden: the Output
 * shows the same words); the stream of output itself is not announced (OutputView says why).
 *
 * @param {string} folder  where a new terminal starts, relative to the Files folder ('' = that folder)
 */
export default function RunPanel({ folder = '' }) {
  const { tab, runs, order, activeKey, announcement } = useRunPanel();
  const terminals = useTerminals();
  const hint = useShortcutHint('app.runPanel');
  const newHint = useShortcutHint('terminal.new');
  const [renaming, setRenaming] = useState(null);   // the name being typed for the active terminal, or null
  const hasTerminals = terminalsAvailable();
  useEffect(() => { if (hasTerminals) startTerminals(); }, [hasTerminals]);
  const tabs = hasTerminals ? PANEL_TABS : PANEL_TABS.slice(0, 1);
  const active = tabs.some((t) => t.id === tab) ? tab : 'output';
  const run = (activeKey && runs[activeKey]) || null;
  const keys = order.filter((key) => runs[key]);
  const terminal = terminals.terminals.find((t) => t.id === terminals.activeId) || null;

  const openTerminal = async () => { setRunPanelTab('terminal'); await newTerminal(folder); };
  useShortcut('terminal.new', () => { openTerminal(); }, { enabled: hasTerminals });
  const commitRename = async () => { const name = (renaming || '').trim(); setRenaming(null); if (terminal && name && name !== terminal.title) await renameTerminal(terminal.id, name); if (terminal) focusTerminal(terminal.id); };

  return (
    <section
      role="region"
      aria-label="Run panel"
      tabIndex={-1}
      data-testid="run-panel"
      data-run-tab={active}
      className="sc-run-panel flex flex-col h-full min-h-0 border-t border-os-border bg-os-card text-os-text-primary focus:outline-hidden"
    >
      <div className="flex items-center gap-2 pl-2 pr-1 border-b border-os-border shrink-0" data-testid="run-panel-header">
        <SubTabs tabs={tabs} active={active} onChange={setRunPanelTab} className="border-b-0! -mb-px" />
        <div className="flex-1 min-w-0" />
        {active === 'output' && keys.length > 1 && (
          <Select
            size="sm"
            value={run ? run.key : ''}
            onChange={(e) => showRun(e.target.value)}
            aria-label="Run shown"
            className="w-auto! max-w-56"
            data-testid="run-select"
          >
            {keys.map((key) => <option key={key} value={key}>{`${runs[key].title}${runs[key].running ? ' (running)' : ''}`}</option>)}
          </Select>
        )}
        {active === 'output' && run && (
          <>
            <IconButton icon={run.running ? RotateCw : Play} label={run.running ? 'Stop and run again' : 'Run again'} onClick={() => rerunFile(run.key)} data-testid="run-rerun" />
            <IconButton icon={Square} label="Stop" onClick={() => stopRun(run.key)} disabled={!run.running} data-testid="run-stop" />
            <IconButton icon={Trash2} label="Clear the output" onClick={() => clearRun(run.key)} disabled={run.running} data-testid="run-clear" />
          </>
        )}
        {active === 'terminal' && terminals.available !== false && (
          <>
            {renaming !== null && terminal ? (
              <TextInput
                size="sm"
                autoFocus
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitRename(); } else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); focusTerminal(terminal.id); } }}
                maxLength={80}
                aria-label="Terminal name"
                className="w-40!"
                data-testid="terminal-rename-input"
              />
            ) : terminals.terminals.length > 1 ? (
              <Select size="sm" value={terminal ? terminal.id : ''} onChange={(e) => showTerminal(e.target.value)} aria-label="Terminal shown" className="w-auto! max-w-56" data-testid="terminal-select">
                {terminals.terminals.map((t, index) => <option key={t.id} value={t.id}>{`${index + 1}: ${t.title}${t.kind === 'run' && !t.running ? ' (ended)' : ''}`}</option>)}
              </Select>
            ) : terminal ? (
              <span className="text-xs text-os-text-secondary truncate max-w-56" data-testid="terminal-title" title={terminal.cwd ? `${terminal.title} in ${terminal.cwd}` : terminal.title}>{terminal.title}</span>
            ) : null}
            <IconButton icon={Plus} label={`New terminal${newHint}`} onClick={openTerminal} data-testid="terminal-new" />
            <IconButton icon={Pencil} label="Rename terminal" onClick={() => terminal && setRenaming(terminal.title)} disabled={!terminal} data-testid="terminal-rename" />
            <IconButton icon={Trash2} label={terminal && terminal.kind === 'run' && terminal.running ? 'Stop and close terminal' : 'Close terminal'} onClick={() => terminal && closeTerminal(terminal.id)} disabled={!terminal} data-testid="terminal-close" />
          </>
        )}
        {/* a server's runner: is it there, the user's session in it, start / stop / restart (nothing on the desktop) */}
        <RunnerStatus />
        <IconButton icon={X} label={`Close panel${hint}`} onClick={() => setRunPanelOpen(false)} data-testid="run-panel-close" />
      </div>
      {/* a server whose live connection cannot be made: said here, not left as a terminal with a cursor and nothing else */}
      <LiveConnectionNotice />
      {/* said politely: a run started / how it ended (the output itself is not announced) */}
      <span role="status" aria-live="polite" className="sr-only" data-testid="run-announcement">{announcement}</span>
      <ErrorBoundary scope="popup" label="The Run panel">
        {active === 'output' && (run
          ? <OutputView key={run.key} run={run} />
          : (
            <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center" data-testid="run-empty">
              <EmptyState compact icon={Play} title="Nothing has been run yet" description="Open a code file of the Files section and press Run in its toolbar: its output shows here." />
            </div>
          ))}
        {active === 'terminal' && <TerminalView folder={folder} />}
      </ErrorBoundary>
      {/* (kept for a reader of the run's state without the output: the same words as the last line) */}
      {active === 'output' && run && !run.running && <span className="sr-only" data-testid="run-state">{endLabel(run)}</span>}
    </section>
  );
}
