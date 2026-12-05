import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useMobile } from '../../../contexts/MobileContext';
import { useShortcutHint } from '../../../shortcuts/useShortcut';
import { fsPathOf, isFsId } from '../../../storage/fsLibrary';
import { fileKindOfPath } from '../../../utils/fileKinds';
import { getMachineId } from '../../../utils/cloudDocuments';
import { codeBlocksAvailable, getRunPanelState, startBlockRun, startRunPanel, stopRun } from '../../../utils/runPanel';
import { closeTerminal, getTerminalsState } from '../../../utils/runTerminals';
import {
  blockRunKey, blockViewState, fencedBlocksOf, hashBlock, isRunnableInfo, listFencedBlocks, matchPreviewBlock, remoteEditOf, runCodeBlock, useBlockViewState,
} from '../../../utils/runBlocks';
import { attachPreviewRunButtons, previewBlockOf, updateRunBlockButton } from '../../../utils/previewRunButtons';
import { RUN_BLOCK_BUTTON_SELECTOR } from '../../../utils/runBlockButton';

/** Stop a block's run, wherever it runs (the Output tab's process, or its terminal). */
export function stopCodeBlock(key) {
  const terminal = getTerminalsState().terminals.find((t) => t.kind === 'run' && t.key === key && t.running);
  if (terminal) return closeTerminal(terminal.id);
  return stopRun(key);
}

/**
 * Running the fenced code blocks of the Markdown document an editor (or a preview) shows - the desktop app
 * only; src/utils/runBlocks.js has the feature and its trust rules. One hook for DocumentEditor:
 *
 *   editorConfig        the editor's Run buttons (CodeMirrorEditor's `runBlocks`), or null: nothing to draw -
 *                       a browser, the phone layout, a code file, a document nothing can be run in (zen mode
 *                       has them: the Run panel and the status bar stay in zen)
 *   blockAt(pos?)       the runnable block at a place of the editor (default: the caret): { block, running } or null
 *   run(block) / stop(block)
 *   previewClick(event) a click in the preview: true when it was a Run button (and was handled)
 *
 * and, while the preview shows, the buttons on its blocks (src/utils/previewRunButtons.js).
 *
 * @param {object} options
 *   targetId     the document the view shows (the previewed document for a side preview)
 *   document     its row (title; stableId / inCloud / ownerId, or `runTrust: { stableId, inCloud, ownerId }` from a side preview)
 *   enabled      false for a view that is not Markdown (code mode)
 *   surfaceRef   the editor's surface
 *   previewRef / previewActive / previewVersion   the preview's element, whether it shows, and what changes with its content
 *   previewText  () => the Markdown text the preview shows
 */
export function useRunBlocks({ targetId, document: row, enabled = true, surfaceRef, previewRef, previewActive, previewVersion, previewText }) {
  const { isMobile } = useMobile();
  const possible = enabled && !isMobile && codeBlocksAvailable();
  useEffect(() => { if (possible) startRunPanel(); }, [possible]);
  const hint = useShortcutHint('editor.runBlock');

  const path = isFsId(targetId) ? fsPathOf(targetId) : null;
  const isMarkdownFile = !!path && fileKindOfPath(path) === 'markdown';
  const title = (row && row.title) || '';
  const source = useMemo(() => {
    if (targetId === null || targetId === undefined) return null;
    if (path) return isMarkdownFile ? { kind: 'file', path } : null;
    return { kind: 'document', id: String(targetId), title };
  }, [targetId, path, isMarkdownFile, title]);

  // (one string of the stores, changing only when what this view shows does: the editor is not rendered again
  // for every batch of a running program's output)
  const view = blockViewState(useBlockViewState(source, possible && !!source));
  const languagesKey = view.languages;
  const active = possible && !!source && !!languagesKey;
  const runningKey = active ? view.running : '';
  const folder = view.folder;

  // what the handlers read when a button is pressed (never while typing)
  const live = useRef({});
  useEffect(() => { live.current = { source, row, previewText, folder }; });

  const trustOf = useCallback(async (text) => {
    const { source: src, row: doc, folder } = live.current;
    const hashes = async () => Promise.all(listFencedBlocks(text).filter((b) => b.closed && b.language).map((b) => hashBlock(b.language, b.text)));
    if (src.kind === 'file') return { docKey: `fs:${folder || ''}:${src.path}`, foreign: null, hashes };
    const cloud = doc && doc.runTrust ? doc.runTrust : doc || {};
    // (the document's own lasting id when it has one: the row's number can be another document's after an import)
    const docKey = `doc:${cloud.stableId || src.id}`;
    const stableId = cloud.stableId || null;   // (what a server knows the document by)
    if (!cloud.inCloud) return { docKey, stableId, foreign: null, hashes };
    // a cloud document: someone else's (shared with the user), or last edited by someone else - always asked
    let machineId = null;
    try { machineId = await getMachineId(); } catch { /* not known: treated as someone else's */ }
    let foreign = null;
    if (cloud.ownerId && cloud.ownerId !== machineId) foreign = { reason: 'shared', by: String(cloud.ownerId).split('@')[0] };
    else { const edit = remoteEditOf(src.id); if (edit) foreign = { reason: 'edited', by: edit.by || '' }; }
    return { docKey, stableId, foreign, hashes };
  }, []);

  const run = useCallback(async (block, text = null) => {
    const { source: src } = live.current;
    if (!src || !block) return false;
    const whole = text !== null ? text : (surfaceRef.current && typeof surfaceRef.current.value === 'string' ? surfaceRef.current.value : '');
    return runCodeBlock({ source: src, ordinal: block.ordinal, info: block.language, text: block.text, trust: await trustOf(whole) });
  }, [surfaceRef, trustOf]);
  const stop = useCallback((block) => { const { source: src } = live.current; if (src && block) stopCodeBlock(blockRunKey(src, block.ordinal)); }, []);

  const editorConfig = useMemo(() => {
    if (!active) return null;
    return {
      languages: new Set(languagesKey.split(' ')),
      running: new Set(runningKey ? runningKey.split(',').map(Number) : []),
      hint,
      onRun: (block) => { run(block); },
      onStop: (block) => { stop(block); },
    };
  }, [active, languagesKey, runningKey, hint, run, stop]);

  const blockAt = useCallback((pos) => {
    const surface = surfaceRef.current;
    if (!active || !surface || typeof surface.runBlockAt !== 'function') return null;
    const block = pos === undefined ? surface.runBlockAt() : surface.runBlockAt(pos);
    if (!block || !block.closed || !isRunnableInfo(block.language, getRunPanelState().config)) return null;
    return { block, running: runningKey.split(',').includes(String(block.ordinal)) };
  }, [active, surfaceRef, runningKey]);

  // --- the preview ------------------------------------------------------------------------------------------------
  const attached = useRef(null);
  const runningRef = useRef('');
  /** Draw Run or Stop on the preview's buttons: only looked at while a block of this document runs (or just stopped). */
  const paint = useCallback((buttons) => {
    const { source: src, previewText: textOf } = live.current;
    if (!src || !buttons.length) return;
    const running = runningRef.current ? new Set(runningRef.current.split(',').map(Number)) : null;
    const blocks = running ? fencedBlocksOf(textOf ? textOf() : '') : null;
    for (const button of buttons) {
      const shown = previewBlockOf(button);
      if (!shown) continue;
      const match = blocks ? matchPreviewBlock(blocks, shown) : null;
      updateRunBlockButton(button, { language: shown.language, running: !!match && running.has(match.ordinal), hint: '' });
    }
  }, []);
  useEffect(() => {
    const container = previewRef.current;
    if (!active || !previewActive || !container) return undefined;
    const languages = new Set(languagesKey.split(' '));
    const handle = attachPreviewRunButtons(container, { isRunnable: (language) => languages.has(language), onAdded: (buttons) => { if (runningRef.current) paint(buttons); } });
    attached.current = handle;
    if (runningRef.current) paint(handle.buttons());
    return () => { attached.current = null; handle.dispose(); };
  }, [active, previewActive, previewRef, languagesKey, paint]);
  useEffect(() => {
    const before = runningRef.current;
    runningRef.current = runningKey;
    if (attached.current && (before || runningKey)) paint(attached.current.buttons());
    // (previewVersion: the text changed while a block runs - the blocks' numbers may have moved)
  }, [runningKey, previewVersion, paint]);

  const previewClick = useCallback((event) => {
    const button = event.target && event.target.closest ? event.target.closest(RUN_BLOCK_BUTTON_SELECTOR) : null;
    if (!button || !previewRef.current || !previewRef.current.contains(button)) return false;
    event.preventDefault();
    event.stopPropagation();
    const { source: src, previewText: textOf } = live.current;
    const shown = previewBlockOf(button);
    if (!src || !shown) return true;
    const text = textOf ? textOf() : '';
    // the document's block that is exactly what the preview shows: what is read is what runs
    const match = matchPreviewBlock(fencedBlocksOf(text), shown);
    if (!match) {
      startBlockRun({ source: src, ordinal: 0, info: shown.language, text: '' }, { failure: 'This code block is not in the document as the preview shows it: the preview is being brought up to date. Try again in a moment.' });
      return true;
    }
    if (button.dataset.runState === 'running') stop(match); else run(match, text);
    return true;
  }, [previewRef, run, stop]);

  return { active, editorConfig, blockAt, run, stop, previewClick, hint };
}
