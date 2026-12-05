import { useEffect, useRef } from 'react';
import VerticalResizableDivider from '../../VerticalResizableDivider';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useShortcut } from '../../../shortcuts/useShortcut';
import { RUN_PANEL_HEIGHT_KEY, runPanelAvailable, setRunPanelOpen, startRunPanel, useRunPanel } from '../../../utils/runPanel';
import { focusTerminal, useTerminals } from '../../../utils/runTerminals';
import { fsPathOf, isFsId } from '../../../storage/fsLibrary';
import RunPanel from './RunPanel';
import RunBlockConfirm from './RunBlockConfirm';
import RunFolderTrustConfirm from './RunFolderTrustConfirm';

/**
 * A page's content with the Run panel under it: the bottom panel of the CONTENT COLUMN, as an IDE has it.
 *
 *   <ContentShell className="flex-1 flex flex-col overflow-hidden">
 *     <RunPanelLayout>
 *       ...the content (the editors)...
 *     </RunPanelLayout>
 *     ...
 *   </ContentShell>
 *
 * It sits inside the page's content shell, above the status bar's place: so it starts where the content starts
 * and ends where it ends - never under the sidebar, never under a panel on the right - and the status bar
 * stays the last row. The content and the panel are the two sections of the shared divider
 * (VerticalResizableDivider): dragged at their boundary, the split kept per device; closed, the panel has no
 * height and the content has all of it.
 *
 * Where there is a host to run on (src/transport/hostBridge.js): the desktop app, or a browser on a self-hosted
 * server whose administrator enabled it. Anywhere else the children are rendered as they are. The phone
 * layout hides the panel. Zen mode keeps it: the same panel in the same place - above the status bar, in the
 * content column zen leaves - with the same open state and height, so code is run from zen (Run file, a code
 * block, a terminal) with its output in view, and a run started on either side of zen is there on the other.
 * The wrapper is the same whether the panel shows or not, so opening it never remounts the editors.
 *
 * The panel's shortcut (app.runPanel) toggles it: opening moves the focus into the panel, closing gives it
 * back to the editor when it was in the panel.
 *
 * @param {string|null} documentId  the active document ('fs:<path>' for a file): a new terminal can start in its folder
 */
export default function RunPanelLayout({ children, documentId = null }) {
  const available = runPanelAvailable();
  const isMobile = useIsMobile();
  const { open, tab, config } = useRunPanel();
  const { activeId: activeTerminal } = useTerminals();
  // where a new terminal starts: the Files folder, or the active file's folder (Settings > Interpreters)
  const path = isFsId(documentId) ? fsPathOf(documentId) : '';
  const folder = config && config.terminalCwd === 'file' && path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const wrapper = useRef(null);
  useEffect(() => { if (available) startRunPanel(); }, [available]);
  const shown = available && open && !isMobile;

  useShortcut('app.runPanel', () => {
    if (isMobile) return false;
    const panel = wrapper.current?.querySelector('[data-testid="run-panel"]');
    if (shown && panel && panel.contains(document.activeElement)) {
      setRunPanelOpen(false);
      // (the focus goes back to where the user types)
      const editor = wrapper.current?.querySelector('.sc-editor-cm');
      if (editor?.editorSurface?.focus) editor.editorSurface.focus();
      return undefined;
    }
    if (shown && panel) { setRunPanelOpen(false); return undefined; }
    setRunPanelOpen(true);
    // (into the terminal when that is the tab that shows: its keys are what the user came for)
    requestAnimationFrame(() => {
      if (tab === 'terminal' && activeTerminal) focusTerminal(activeTerminal);
      else wrapper.current?.querySelector('[data-testid="run-panel"]')?.focus();
    });
    return undefined;
  }, { enabled: available });

  if (!available) return children;
  return (
    <div ref={wrapper} className="sc-run-layout flex-1 min-h-0 flex flex-col" data-testid="run-panel-layout" data-run-panel={shown ? 'open' : 'closed'}>
      <VerticalResizableDivider
        storageKey={RUN_PANEL_HEIGHT_KEY}
        defaultTopHeight={68}
        minTopHeight={25}
        maxTopHeight={88}
        bottomCollapsed={!shown}
        bottomCollapsedHeight={0}
        topContent={children}
        bottomContent={shown ? <RunPanel folder={folder} /> : null}
      />
      {/* the question before a document's code block is run (src/utils/runBlocks.js): one per window */}
      <RunBlockConfirm />
      {/* the folder's question on a server (the desktop app asks it natively): src/utils/runFolderTrust.js */}
      <RunFolderTrustConfirm />
    </div>
  );
}
