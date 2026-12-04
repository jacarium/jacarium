import { useEffect, useState } from 'react';
import StatusBarItems from '../../../common/StatusBarItems';
import { setStatusBarLibrary } from '../../../common/statusBarSlot';
import { LIBRARY_FS } from '../../../../storage/library';
import { isFsId, fsPathOf } from '../../../../storage/fsLibrary';
import { fileKindOfPath, formatBytes, isViewerKind } from '../../../../utils/fileKinds';
import { formatAudioTime } from '../../../../utils/audioTabs';
import { HIGHLIGHTED_LANGUAGES, chooseLanguage, chosenLanguageOf, detectLanguage, useLanguageOfPath } from '../../../../utils/codeLanguages';
import { RunInterpreterItem } from '../../run/RunControls';

const ENCODINGS = { utf8: 'UTF-8', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE' };
const ENDINGS = { lf: 'LF', crlf: 'CRLF', cr: 'CR' };

/**
 * The Documents page's items in the app's status bar (src/components/common/AppStatusBar.jsx), at its left:
 * a message when another app changed files ("1 file changed outside Jacarium · reloaded"), the caret (Ln, Col),
 * the language ("Markdown", or a code file's: "YAML", "Python", "Plain Text" - src/utils/codeLanguages.js), the
 * encoding ("UTF-8", "UTF-8 with BOM", "UTF-16 LE") and, for a file, its line endings ("LF", "CRLF"; "Mixed"
 * is added when the file uses more than one).
 * For an image (the image viewer): its pixel dimensions, its size on disk and its format instead.
 *
 * It also tells the bar which library the active document belongs to, so the connection indicator - the app's,
 * at the bar's right - says "Not synced" for a file of the File System library (its folder is not synchronised
 * by Jacarium) and the account's state for a document of the database.
 *
 * There is no storage control here: which library a document belongs to is on its tab, and Files is shown,
 * hidden and pointed at a folder from the sections' menus > View.
 *
 * The message is a polite live region. Nothing is rendered where there is no bar (the phone layout), and the
 * bar hides page items in zen mode.
 *
 * @param {object|null} document  the active tab's document ({ id, ... })
 * @param {'db'|'fs'} library  its library
 * @param {string} [message]  the line at the left (cleared by the page after a while)
 * @param {{ label: string, title?: string, run: Function }} [messageAction]  an action offered with the message
 *   ("Reveal in Finder" for a file that is not opened): a text button right after it
 * @param {{ section: string, count: number } | null} [selection]  a sidebar section is selecting several rows:
 *   "3 selected · Esc to cancel" at the bar's left (a phone has no status bar: there the section's menu says
 *   "Cancel selection")
 * @param {boolean} [unsaved]  the active file has edits that are not on disk yet: "Unsaved"
 * @param {string} [autoSaveNote]  "Auto save: on focus change (large file)" when the file's size changed the rule
 * @param {boolean} [saving]  a file's save has been on its way for a moment (a big file): "Saving...
 * @param {{ eol?: 'lf'|'crlf'|'cr', bom?: boolean, encoding?: string, mixedEol?: boolean }} [fileInfo]  a file's own conventions
 * @param {{ width: number, height: number, size: number, format: string }} [imageInfo]  what the image viewer shows
 */
export default function DocumentStatusItems({ document: activeDocument = null, library = 'db', message = '', messageAction = null, saving = false, fileInfo = null, imageInfo = null, selection = null, unsaved = false, autoSaveNote = '' }) {
  const caret = useCaretPosition(activeDocument?.id);

  // the indicator speaks for the active document's library while this page is shown
  useEffect(() => {
    setStatusBarLibrary(activeDocument ? library : null);
    return () => setStatusBarLibrary(null);
  }, [library, activeDocument]);

  const isFile = library === LIBRARY_FS;
  const path = activeDocument && isFsId(activeDocument.id) ? fsPathOf(activeDocument.id) : null;
  const kind = path ? fileKindOfPath(path) : 'markdown';
  const isImage = isViewerKind(kind);   // (an image, a PDF, an audio file: a viewer, not an editor - no caret, no language)
  const viewer = isImage ? imageInfo : null;
  // a code file's language: detected from its name, or the one chosen for it here (remembered per file)
  const fileLanguage = useLanguageOfPath(kind === 'text' ? path : '');
  const language = kind === 'text' ? fileLanguage.name : 'Markdown';
  const chosen = kind === 'text' ? chosenLanguageOf(path) : undefined;
  const encoding = `${ENCODINGS[fileInfo?.encoding] || 'UTF-8'}${isFile && fileInfo?.bom && (fileInfo?.encoding || 'utf8') === 'utf8' ? ' with BOM' : ''}`;
  return (
    <StatusBarItems>
      {/* A sidebar section is selecting several rows: how many, and how to stop (there is no bar for it - the rows'
          actions are in the selection's context menu). The count is announced politely as it changes. */}
      <span role="status" aria-live="polite" data-testid="status-bar-selection" data-section={selection?.section} className={selection ? 'whitespace-nowrap shrink-0 text-os-text-primary' : 'sr-only'}>
        {selection ? `${selection.count} selected · Esc to cancel` : ''}
      </span>
      {/* (when the bar is narrow the message gives way first) */}
      <span role="status" aria-live="polite" data-testid="status-bar-message" className={message ? 'flex items-center gap-1.5 min-w-0 text-os-text-primary' : 'sr-only'}>
        {message && <span className="w-1.5 h-1.5 rounded-full bg-(--chart-warn) shrink-0" aria-hidden="true" />}
        <span className="truncate" title={message || undefined}>{message}</span>
      </span>
      {message && messageAction && (
        <button type="button" onClick={() => messageAction.run()} title={messageAction.title || messageAction.label} data-testid="status-bar-message-action" className="shrink-0 whitespace-nowrap text-os-blue hover:underline rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40">
          {messageAction.label}
        </button>
      )}
      {saving && <span className="whitespace-nowrap shrink-0" role="status" data-testid="status-bar-saving">Saving…</span>}
      {/* a file with edits that are not on disk yet; and, quietly, the rule its size gives it when that is not the chosen mode */}
      {!saving && unsaved && <span className="whitespace-nowrap shrink-0 text-os-text-primary" role="status" data-testid="status-bar-unsaved">Unsaved</span>}
      {autoSaveNote && <span className="whitespace-nowrap shrink-0" title={autoSaveNote} data-testid="status-bar-autosave-rule">{autoSaveNote}</span>}
      {activeDocument && !isImage && caret && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-caret">{`Ln ${caret.line}, Col ${caret.column}`}</span>}
      {activeDocument && !isImage && kind !== 'text' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-language">{language}</span>}
      {/* a code file: the language is also the way to change it - the system's own list over the name (a native
          select: keyboard and screen reader as any list), "Auto" to go back to what the file's name says */}
      {activeDocument && !isImage && kind === 'text' && (
        <label className="relative whitespace-nowrap shrink-0 rounded-sm hover:text-os-text-primary focus-within:ring-2 focus-within:ring-os-blue/40" title="Language of this file (click to change)">
          <span data-testid="status-bar-language">{language}</span>
          <select
            aria-label="Language of this file"
            data-testid="status-bar-language-select"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            value={chosen === undefined ? '__auto' : chosen}
            onChange={(e) => chooseLanguage(path, e.target.value === '__auto' ? null : e.target.value)}
          >
            <option value="__auto">{`Auto (${detectLanguage(path).name})`}</option>
            <option value="">Plain Text</option>
            {HIGHLIGHTED_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {/* a file that can be run: its interpreter, right after its language (the Run panel; the desktop app) */}
      {activeDocument && !isImage && <RunInterpreterItem documentId={activeDocument.id} />}
      {activeDocument && !isImage && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-encoding">{encoding}</span>}
      {activeDocument && !isImage && isFile && fileInfo?.eol && (
        <span className="whitespace-nowrap shrink-0" data-testid="status-bar-eol" title={fileInfo.mixedEol ? 'This file mixes line endings. Each line keeps its own when the file is saved.' : undefined}>
          {`${ENDINGS[fileInfo.eol] || 'LF'}${fileInfo.mixedEol ? ' (Mixed)' : ''}`}
        </span>
      )}
      {/* an image: what it is, not where a caret is */}
      {/* a PDF: where the reader is, the zoom, the size; an audio file: elapsed / total */}
      {viewer && viewer.kind === 'pdf' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-pdf-page">{`Page ${viewer.page} of ${viewer.pages}`}</span>}
      {viewer && viewer.kind === 'pdf' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-pdf-zoom">{`${viewer.zoom}%`}</span>}
      {viewer && viewer.kind === 'pdf' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-pdf-bytes">{formatBytes(viewer.size)}</span>}
      {viewer && viewer.kind === 'audio' && <span className="whitespace-nowrap shrink-0 tabular-nums" data-testid="status-bar-audio-time">{`${formatAudioTime(viewer.time)} / ${formatAudioTime(viewer.duration)}`}</span>}
      {viewer && viewer.kind === 'audio' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-audio-format">{viewer.format}</span>}
      {viewer && viewer.kind === 'audio' && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-audio-bytes">{formatBytes(viewer.size)}</span>}
      {activeDocument && kind === 'image' && imageInfo && imageInfo.width > 0 && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-image-size">{`${imageInfo.width} × ${imageInfo.height} px`}</span>}
      {activeDocument && kind === 'image' && imageInfo && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-image-bytes">{formatBytes(imageInfo.size)}</span>}
      {activeDocument && kind === 'image' && imageInfo && <span className="whitespace-nowrap shrink-0" data-testid="status-bar-image-format">{imageInfo.format}</span>}
    </StatusBarItems>
  );
}

/** Ln / Col of the caret in the editor that shows the active document (the focused one, else the first). */
function useCaretPosition(documentId) {
  const [caret, setCaret] = useState(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const editors = Array.from(document.querySelectorAll('.sc-editor-cm'));
      const el = editors.find((e) => e.contains(document.activeElement)) || editors.find((e) => e.offsetParent !== null) || null;
      const view = el?.editorSurface?.view;
      if (!view) { setCaret(null); return; }
      const head = view.state.selection.main.head;
      const line = view.state.doc.lineAt(head);
      const next = { line: line.number, column: head - line.from + 1 };
      setCaret((prev) => (prev && prev.line === next.line && prev.column === next.column ? prev : next));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('keyup', schedule, true);
    document.addEventListener('mouseup', schedule, true);
    document.addEventListener('focusin', schedule);
    const timer = setTimeout(read, 150);   // the editor of a document that just opened mounts a moment later
    return () => {
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('keyup', schedule, true);
      document.removeEventListener('mouseup', schedule, true);
      document.removeEventListener('focusin', schedule);
      clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [documentId]);
  return caret;
}
