import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DocumentEditor from './DocumentEditor';
import { EmptyState } from '../../ui';
import { FileText } from 'lucide-react';
import {
  forgetSideRenderCost, hasLiveSource, previewTabId, readLiveText, sidePreviewSchedule, sideRenderCost, subscribeLive,
} from '../../../utils/sidePreview';

/**
 * The text of a document for its side preview: the editor showing it when there is one (read on this hook's
 * own timer, at the pace of src/utils/sidePreview.js sidePreviewSchedule - the editor only says "changed"),
 * else the stored copy (`loadText(documentId)`, read again when `revision` changes: a sync, an import).
 * null until the first text is in.
 */
function useSidePreviewText(documentId, loadText, revision) {
  const [text, setText] = useState(() => readLiveText(documentId));
  const loadTextRef = useRef(loadText);
  useEffect(() => { loadTextRef.current = loadText; });
  const lengthRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const pull = () => {
      timer = null;
      const live = readLiveText(documentId);
      if (live == null || cancelled) return;
      lengthRef.current = live.length;
      setText(live);
    };
    const off = subscribeLive(documentId, (event) => {
      if (event.type === 'scroll') return;
      if (event.type === 'source') {
        // an editor took the document up: its text is the truth from now on. One that left it: the text shown
        // is the last that editor had, newer than any stored copy.
        if (event.live && timer === null) timer = setTimeout(pull, 0);
        return;
      }
      // (the pace follows what the last update of this preview cost: src/utils/sidePreview.js sidePreviewSchedule)
      const { wait, trailing } = sidePreviewSchedule(lengthRef.current, sideRenderCost(documentId));
      if (trailing && timer !== null) { clearTimeout(timer); timer = null; }
      if (timer === null) timer = setTimeout(pull, wait);
    });
    // (the first text came with the mount; this catches a change made between the render and this effect)
    if (hasLiveSource(documentId)) timer = setTimeout(pull, 0);
    return () => { cancelled = true; off(); if (timer !== null) clearTimeout(timer); forgetSideRenderCost(documentId); };
  }, [documentId]);

  // no editor shows the document (its tab is not the one in front): the stored copy
  useEffect(() => {
    if (hasLiveSource(documentId)) return undefined;
    let cancelled = false;
    Promise.resolve(loadTextRef.current ? loadTextRef.current(documentId) : null).then((stored) => {
      if (cancelled || hasLiveSource(documentId) || typeof stored !== 'string') return;
      lengthRef.current = stored.length;
      setText(stored);
    }).catch(() => { /* the copy shown stays */ });
    return () => { cancelled = true; };
  }, [documentId, revision]);

  return text;
}

/**
 * The view itself, re-rendered only when what it shows changes (the text, the title, the documents a link can
 * name): the page above re-renders on every keystroke of either editor, and this must not.
 */
const SidePreviewView = memo(function SidePreviewView({ documentId, title, stableId = null, inCloud = false, ownerId = null, text, isOnline, onOpenDocumentById, linkableDocuments }) {
  // never the document's own row: the view is not an editor of it (no live session, no lock, no owner checks)
  // (`runTrust`: whose document it is, for running its code blocks - src/utils/runBlocks.js; not `inCloud` itself,
  // which would make the view a live editor)
  const previewDocument = useMemo(() => ({ title, runTrust: { stableId, inCloud, ownerId } }), [title, stableId, inCloud, ownerId]);
  return (
    <DocumentEditor
      documentId={previewTabId(documentId)}
      sidePreviewOf={documentId}
      document={previewDocument}
      content={text}
      isOnline={isOnline}
      onOpenDocumentById={onOpenDocumentById}
      linkableDocuments={linkableDocuments}
    />
  );
});

/**
 * One pane's side preview: the rendered preview of `documentId` - the document open as a tab of the other pane -
 * through the editor's own preview (DocumentEditor in its side-preview mode: the same renderer, diagrams,
 * code colours, attachments and click handling as the toolbar's Preview), live as that document is typed.
 *
 * @param {number|string} documentId   the previewed document
 * @param {object} [meta]              its row of the page's list (title, for a diagram's export name)
 * @param {(id) => Promise<string>} loadText  the stored text, for when no editor shows the document
 * @param {number} [focusToken]        changes when the pane is asked to take the focus
 */
export default function SidePreviewPane({ documentId, meta = null, loadText, focusToken = 0, isOnline = true, onOpenDocumentById, linkableDocuments = [] }) {
  const revision = meta && meta.updatedAt != null ? Number(new Date(meta.updatedAt)) || 0 : 0;
  const text = useSidePreviewText(documentId, loadText, revision);
  const title = meta ? meta.title : '';
  const wrapperRef = useRef(null);
  // the page's handler is a new function on each of its renders: the view gets one that never changes
  const openRef = useRef(onOpenDocumentById);
  useEffect(() => { openRef.current = onOpenDocumentById; });
  const openDocument = useCallback((id) => (openRef.current ? openRef.current(id) : undefined), []);

  // "Preview in ... Pane" on a document whose preview is already there: the preview takes the focus
  // (once per request: the text arriving later - every keystroke of the editor - must never take the focus again)
  const focusedTokenRef = useRef(0);
  const hasText = text != null;
  useEffect(() => {
    if (!focusToken || !hasText || focusedTokenRef.current === focusToken) return;
    focusedTokenRef.current = focusToken;
    const view = wrapperRef.current && wrapperRef.current.querySelector('.markdown-preview');
    if (view && typeof view.focus === 'function') view.focus({ preventScroll: true });
  }, [focusToken, hasText]);

  return (
    <div ref={wrapperRef} className="flex-1 flex flex-col min-h-0 overflow-hidden" data-testid="side-preview" data-preview-of={String(documentId)}>
      {text == null ? (
        <div className="flex-1 flex items-center justify-center bg-os-card" aria-busy="true">
          <EmptyState icon={FileText} title="Preview" description="Loading the document" />
        </div>
      ) : (
        <SidePreviewView documentId={documentId} title={title} stableId={meta ? meta.stableId || null : null} inCloud={!!(meta && meta.inCloud)} ownerId={meta ? meta.ownerId || null : null} text={text} isOnline={isOnline} onOpenDocumentById={openDocument} linkableDocuments={linkableDocuments} />
      )}
    </div>
  );
}
