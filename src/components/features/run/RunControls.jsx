import { useEffect, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import StatusBarItems from '../../common/StatusBarItems';
import ToolbarButton, { ToolbarSeparator } from '../documents/ToolbarButton';
import { fileKindOfPath } from '../../../utils/fileKinds';
import ContextMenu, { ContextMenuDivider, ContextMenuItem, ContextMenuLabel } from '../../common/menus/ContextMenu';
import { useShortcut, useShortcutHint, useShortcutLabel } from '../../../shortcuts/useShortcut';
import { fsPathOf, isFsId } from '../../../storage/fsLibrary';
import {
  chooseInterpreter, isRunnablePath, openInterpreterSettings, resolveInterpreter, runFile, runPanelAvailable, startRunPanel, stopRun, toggleRunPanel, useRunPanel,
} from '../../../utils/runPanel';
import { closeTerminal, useTerminals } from '../../../utils/runTerminals';

/**
 * The Run panel's controls outside the panel - each a small component a page drops in, which renders nothing
 * where there is nothing to run (a browser, a document of the database, a file no interpreter runs):
 *
 *   <RunToolbarButton documentId separator />   the editor toolbar's Run / Stop button of a file (the code
 *                                               toolbar's first button)
 *   <RunInterpreterItem documentId />           the status bar's interpreter of the active file, placed by the
 *                                               page's own items right after the language (a click opens the picker)
 *   <RunStatusItems documentId />               the status bar's Run panel toggle; it also owns the Run shortcut
 *   <RunFileMenuItem path onDone />             "Run file" in a context menu (a tab's, a file row's)
 *
 * `documentId` is a document's id ('fs:<path relative to the Files folder>' for a file).
 *
 * What can be run: a TEXT file (code, or Markdown) whose extension an interpreter on this computer handles. A
 * file a viewer shows (an image, a PDF, an audio file) and a binary file have no Run, whatever their extension.
 */
const canRun = (path, config) => !!path && ['text', 'markdown'].includes(fileKindOfPath(path)) && isRunnablePath(path, config);
const pathOfDocument = (documentId) => (isFsId(documentId) ? fsPathOf(documentId) : null);
const nameOf = (path) => String(path || '').split('/').pop();

/** The live terminal a file is running in ("Run in: Terminal"), or null. */
function useRunTerminal(path) {
  const { terminals } = useTerminals();
  return (path && terminals.find((t) => t.kind === 'run' && t.key === path && t.running)) || null;
}

/** Start the store once (it listens to the main process from then on). */
function useRunStore() {
  const available = runPanelAvailable();
  useEffect(() => { if (available) startRunPanel(); }, [available]);
  return useRunPanel();
}

/**
 * The editor toolbar's Run button for a file that can be run: Run (the file is saved first), and Stop while it
 * runs. It is the toolbar's shared button (ToolbarButton); `separator` adds the toolbar's rule after it.
 */
export function RunToolbarButton({ documentId, separator = false }) {
  const { config, runs } = useRunStore();
  const hint = useShortcutHint('editor.runFile');
  const path = pathOfDocument(documentId);
  const inTerminal = useRunTerminal(path);
  if (!runPanelAvailable() || !canRun(path, config)) return null;
  const running = !!runs[path]?.running || !!inTerminal;
  const title = running ? `Stop ${nameOf(path)}` : `Run file${hint}`;
  const stop = () => (inTerminal ? closeTerminal(inTerminal.id) : stopRun(path));
  return (
    <>
      <ToolbarButton Icon={running ? Square : Play} title={title} onClick={() => (running ? stop() : runFile(path))} testId={running ? 'tb-stop' : 'tb-run'} />
      {separator && <ToolbarSeparator />}
    </>
  );
}

// The status bar's own look for an item that can be clicked: plain text like its neighbours (the language of a
// code file is the model: src/components/features/documents/storage/StatusBar.jsx), brighter on hover, a focus ring.
const STATUS_ITEM = 'whitespace-nowrap shrink-0 rounded-sm hover:text-os-text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40';

/**
 * The interpreter of the active file in the status bar ("Python 3.12 (.venv)"), for a file that can be run: a
 * click opens the picker. It is one of the Documents page's own items - DocumentStatusItems renders it right
 * after the file's language, where an editor shows it.
 */
export function RunInterpreterItem({ documentId }) {
  const { config, resolutions } = useRunStore();
  const path = pathOfDocument(documentId);
  // (on a server also a file of a known language that nothing runs NOW: its interpreter may be missing, and that is said)
  const known = !!path && !!config && config.remote === true && ['text', 'markdown'].includes(fileKindOfPath(path))
    && (config.languages || []).some((l) => l.id !== 'markdown' && l.extensions.some((ext) => path.toLowerCase().endsWith(ext)));
  const runnable = runPanelAvailable() && (canRun(path, config) || known);
  const resolution = runnable ? resolutions[path] : null;
  const asked = !!path && path in resolutions;
  useEffect(() => { if (runnable && !asked) resolveInterpreter(path); }, [runnable, asked, path]);
  const [picker, setPicker] = useState(null);   // { x, y } while the picker is open
  const button = useRef(null);
  if (!runnable || !resolution) return null;
  const missing = !resolution.interpreter && resolution.missing ? resolution.missing : null;
  const label = resolution.interpreter ? resolution.interpreter.label : missing ? `${missing.path} (missing)` : 'No interpreter';
  const openPicker = () => {
    const rect = button.current?.getBoundingClientRect();
    setPicker(rect ? { x: Math.round(rect.left), y: Math.round(rect.top) - 4 } : { x: 0, y: 0 });
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => (picker ? setPicker(null) : openPicker())}
        aria-haspopup="menu"
        aria-expanded={!!picker}
        title={`Interpreter for ${nameOf(path)}: ${label} (click to change)`}
        className={`${STATUS_ITEM} min-w-0 truncate`}
        data-testid="status-bar-interpreter"
        data-interpreter-id={resolution.interpreter?.id || ''}
        data-reason={resolution.reason}
        data-missing={missing ? 'true' : undefined}
      >
        {label}
      </button>
      {picker && <InterpreterPicker path={path} resolution={resolution} x={picker.x} y={picker.y} onClose={() => setPicker(null)} opener={button} />}
    </>
  );
}

/**
 * The Run panel's toggle in the status bar, after the page's own items; the Run shortcut lives here too (one per
 * page: it runs the active file).
 */
export function RunStatusItems({ documentId }) {
  const { config, open, runs } = useRunStore();
  const available = runPanelAvailable();
  const path = pathOfDocument(documentId);
  const runnable = canRun(path, config);
  useShortcut('editor.runFile', () => { if (!runnable) return false; runFile(path); return undefined; }, { enabled: available });
  const panelHint = useShortcutHint('app.runPanel');
  const terminalRuns = useTerminals();
  if (!available) return null;
  const running = Object.values(runs).filter((r) => r.running).length + terminalRuns.terminals.filter((t) => t.kind === 'run' && t.running).length;
  return (
    <StatusBarItems>
      <button
        type="button"
        onClick={toggleRunPanel}
        aria-pressed={open}
        title={`${open ? 'Hide' : 'Show'} the Run panel${panelHint}`}
        className={`order-1 ${STATUS_ITEM} ${open ? 'text-os-text-primary' : ''}`}
        data-testid="status-bar-run-panel"
      >
        <span>{running ? `Run panel · ${running} running` : 'Run panel'}</span>
      </button>
    </StatusBarItems>
  );
}

/**
 * The interpreter picker (the shared context menu, opened above the status bar item): the interpreters that can
 * run the file - detected and user-defined - with the current one checked; choosing one remembers it for the
 * file. "Use for ... files in <folder>" remembers the current one for the file's folder instead (it then applies
 * to the files inside it); "Use the default" forgets what was remembered; "Configure..." opens Settings >
 * Interpreters.
 */
function InterpreterPicker({ path, resolution, x, y, onClose, opener }) {
  const menu = useRef(null);
  useEffect(() => {
    const outside = (event) => {
      if (menu.current && menu.current.contains(event.target)) return;
      if (opener.current && opener.current.contains(event.target)) return;   // (the button toggles it itself)
      onClose();
    };
    document.addEventListener('mousedown', outside, true);
    return () => document.removeEventListener('mousedown', outside, true);
  }, [onClose, opener]);
  const current = resolution.interpreter;
  const segments = path.split('/');
  const folder = segments.slice(0, -1).join('/');
  const folderName = folder ? `"${segments[segments.length - 2]}"` : 'the Files folder';
  // "Python files", ".lua files" (a language that is an extension is already called that)
  const files = !resolution.languageLabel ? 'these files' : /files$/.test(resolution.languageLabel) ? resolution.languageLabel : `${resolution.languageLabel} files`;
  const pick = async (id, scope = 'file', target = null) => { onClose(); await chooseInterpreter(path, id, scope, target); };
  return (
    <ContextMenu ref={menu} isVisible x={x} y={y} onClose={onClose} label={`Interpreter for ${nameOf(path)}`} testId="interpreter-picker" className="max-w-md">
      <ContextMenuLabel label={`Interpreter for ${nameOf(path)}`} />
      {resolution.missing && <ContextMenuItem label={`Missing: ${resolution.missing.path}`} hint="The interpreter chosen here is not in the server's runner any more" disabled onClick={() => {}} testId="interpreter-missing" />}
      {resolution.candidates.length === 0 && <ContextMenuItem label={`No interpreter was found for ${files}`} disabled onClick={() => {}} testId="interpreter-none" />}
      {resolution.candidates.map((candidate) => (
        <ContextMenuItem
          key={candidate.id}
          label={candidate.label}
          hint={candidate.path}
          checked={!!current && current.id === candidate.id}
          onClick={() => pick(candidate.id)}
          className="wrap-anywhere"
          testId="interpreter-option"
        />
      ))}
      {current && (
        <>
          <ContextMenuDivider />
          <ContextMenuItem
            label={`Use for ${files} in ${folderName}`}
            hint={resolution.reason === 'folder' && resolution.folder === folder ? 'This folder already uses it' : `${current.label}, for every file inside`}
            disabled={resolution.reason === 'folder' && resolution.folder === folder}
            onClick={() => pick(current.id, 'folder', folder)}
            testId="interpreter-use-for-folder"
          />
          {(resolution.reason === 'file' || resolution.reason === 'folder') && (
            <ContextMenuItem
              label="Use the default"
              hint={resolution.reason === 'file' ? 'Forget the choice for this file' : `Forget the choice for ${resolution.folder ? `"${resolution.folder.split('/').pop()}"` : 'the Files folder'}`}
              onClick={() => pick(null, resolution.reason, resolution.reason === 'folder' ? resolution.folder : null)}
              testId="interpreter-use-default"
            />
          )}
        </>
      )}
      <ContextMenuDivider />
      <ContextMenuItem action="settings" label="Configure..." onClick={() => { onClose(); openInterpreterSettings(); }} testId="interpreter-configure" />
    </ContextMenu>
  );
}

/** "Run file" as a row of a context menu, for a file that can be run (nothing otherwise). */
export function RunFileMenuItem({ path, onDone }) {
  const { config, runs } = useRunStore();
  const shortcut = useShortcutLabel('editor.runFile');
  const inTerminal = useRunTerminal(path);
  if (!runPanelAvailable() || !canRun(path, config)) return null;
  const running = !!runs[path]?.running || !!inTerminal;
  return (
    <ContextMenuItem
      action={running ? 'stop' : 'run'}
      label={running ? 'Stop running' : 'Run file'}
      shortcut={running ? undefined : shortcut || undefined}
      onClick={() => { if (onDone) onDone(); if (inTerminal) closeTerminal(inTerminal.id); else if (running) stopRun(path); else runFile(path); }}
      testId="menu-run-file"
    />
  );
}
