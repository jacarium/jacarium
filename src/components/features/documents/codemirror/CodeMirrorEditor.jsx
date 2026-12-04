/**
 * The CodeMirror editor as a React component, in the place of
 * DocumentEditor's <textarea>: one EditorView for the component's life,
 * handed to the parent through `onSurface` (the CodeMirrorSurface that
 * answers the textarea's API), the props applied as they change.
 *
 *   value        the document of a local document (controlled, like the
 *                textarea's `value`): applied when it differs from the view,
 *                never while a live document is bound (the Y.Text is the
 *                document then; `defaultValue` seeds the view until it is)
 *   yjs          { ytext, awareness } of a live document once the hook is
 *                ready, else null; bound through y-codemirror.next
 *   readOnly, placeholder, spellcheck
 *   docLinkResolver  the [[doc:...]] chips' titles (src/utils/docLinks.js), re-applied as it changes
 *   runBlocks    the Run buttons of fenced code blocks (runBlocks.js: { languages, running, hint, onRun, onStop }),
 *                null (the default) for none
 *   onLines      (count) whenever the document's line count changes (a document replaced, lines typed or removed)
 *   sectionLine  report the section the top of the view is in (onSectionPath(chain): the headings above the
 *                first visible line, [] for none - sectionPath.js); off by default
 *   codeLanguage undefined: Markdown (the default). An object or null: CODE mode, for a text file of the Files
 *                section that is not Markdown - its language (src/utils/codeLanguages.js: { id, description };
 *                null: plain text). The grammar and everything else of code mode (codeMode.js) are loaded on
 *                demand.
 *   completionAccept  'tab' | 'enter': completion is on, and that key takes a suggestion; null: off. In Markdown
 *                this is the optional "words" completion.
 *   lineWrapping long lines wrap (the code toolbar's toggle; Markdown always wraps)
 *   modeKey      changes when the file does: the mode is applied again (the indentation unit is the file's)
 *   onLeaveDocument  (modeKey, snapshot) when the document of `modeKey` is left - another document comes, or the
 *                editor unmounts - with the surface's snapshot() of it (its state and scroll position), taken
 *                before anything of the next document reaches the view
 *   the handlers (onChange, onKeyDown, onKeyUp, onContextMenu, onRightMouseDown, onSelect,
 *                onClick, onMouseUp, onFocus, onBlur): read through a ref,
 *                so the surface always calls the latest render's closures
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { CodeMirrorSurface } from './CodeMirrorSurface';

export default function CodeMirrorEditor({
  value,
  defaultValue = '',
  yjs = null,
  readOnly = false,
  placeholder = '',
  spellcheck = true,
  docLinkResolver = null,
  runBlocks = null,
  codeLanguage,
  completionAccept = null,
  lineWrapping = true,
  modeKey = null,
  sectionLine = false,
  onSectionPath,
  onLines,
  onLeaveDocument,
  onSurface,
  onChange,
  onKeyDown,
  onKeyUp,
  onContextMenu,
  onSelect,
  onClick,
  onRightMouseDown,
  onMouseUp,
  onFocus,
  onBlur,
  className = '',
  style,
}) {
  const hostRef = useRef(null);
  const surfaceRef = useRef(null);
  const handlersRef = useRef({});
  useLayoutEffect(() => {
    handlersRef.current = { onChange, onKeyDown, onKeyUp, onContextMenu, onSelect, onClick, onRightMouseDown, onMouseUp, onFocus, onBlur, onSectionPath, onLines };
  });
  // (declared before the surface's own effect: on an unmount its cleanup runs first, while the view is whole)
  const leaveRef = useRef(null);
  useLayoutEffect(() => { leaveRef.current = onLeaveDocument; });
  useLayoutEffect(() => {
    const key = modeKey;
    return () => {
      const surface = surfaceRef.current;
      if (!surface || !leaveRef.current) return;
      try { leaveRef.current(key, surface.snapshot()); } catch { /* nothing to keep */ }
    };
  }, [modeKey]);
  const initial = useRef({ doc: value != null ? value : defaultValue, readOnly, placeholder, spellcheck, onSurface, docLinkResolver, code: codeLanguage !== undefined, lineWrapping });
  const appliedLanguage = useRef(undefined);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const init = initial.current;
    const handlers = {};
    for (const name of ['onChange', 'onKeyDown', 'onKeyUp', 'onContextMenu', 'onSelect', 'onClick', 'onRightMouseDown', 'onMouseUp', 'onFocus', 'onBlur', 'onSectionPath', 'onLines']) {
      handlers[name] = (...args) => handlersRef.current[name]?.(...args);
    }
    const surface = new CodeMirrorSurface({ parent: host, doc: init.doc, readOnly: init.readOnly, placeholder: init.placeholder, spellcheck: init.spellcheck, handlers, docLinkResolver: init.docLinkResolver, code: init.code, lineWrapping: init.lineWrapping });
    surfaceRef.current = surface;
    init.onSurface?.(surface);
    return () => {
      init.onSurface?.(null);
      surfaceRef.current = null;
      surface.destroy();
    };
  }, []);

  // a live document: bound once its text exists, unbound on a switch away from it
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    if (yjs && yjs.ytext) surface.bindYjs(yjs.ytext, yjs.awareness || null);
    else surface.unbindYjs();
  }, [yjs]);

  // a local document's controlled value (not while the Y.Text owns the document)
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || surface.managesYjs || value == null) return;
    if (surface.value !== value) surface.value = value;
  }, [value, yjs]);

  // The mode: Markdown, or code with the file's grammar. Code mode is entered at once - no Markdown furniture
  // on a code file while its grammar loads - and the grammar, the highlighting and completion follow when their
  // chunk is in (cached after the first file of a language).
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return undefined;
    let cancelled = false;
    const isCode = codeLanguage !== undefined;
    if (!isCode && !completionAccept) {
      appliedLanguage.current = undefined;
      if (surface.codeMode || surface._extras.length) surface.setMode({ code: false });
      return undefined;
    }
    const languageId = isCode && codeLanguage ? codeLanguage.id : null;
    if (isCode && (!surface.codeMode || appliedLanguage.current !== languageId)) surface.setMode({ code: true, extensions: [] });
    if (!isCode && surface.codeMode) surface.setMode({ code: false });
    appliedLanguage.current = isCode ? languageId : undefined;
    import('./codeMode.js').then(async (mode) => {
      if (cancelled) return;
      if (!isCode) { surface.setMode({ code: false, extras: mode.markdownWordsExtension({ acceptWith: completionAccept }) }); return; }
      const language = await mode.loadLanguage(codeLanguage ? codeLanguage.description : null);
      if (cancelled || surfaceRef.current !== surface) return;
      surface.setMode({ code: true, extensions: mode.codeExtensions({ language, languageId, text: surface.value, completion: completionAccept ? { acceptWith: completionAccept } : null }) });
    }).catch((error) => console.error('[Editor] code mode could not be loaded:', error));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the language's id: its description is the registry's own object
  }, [codeLanguage === undefined ? undefined : (codeLanguage ? codeLanguage.id : null), completionAccept, modeKey]);
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.setLineWrapping(lineWrapping); }, [lineWrapping]);

  useEffect(() => { if (surfaceRef.current) surfaceRef.current.readOnly = readOnly; }, [readOnly]);
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.placeholder = placeholder; }, [placeholder]);
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.spellcheck = spellcheck; }, [spellcheck]);
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.setSectionLine(sectionLine); }, [sectionLine]);
  // the [[doc:...]] chips follow the documents (their titles): a new resolver per change of the list
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.setDocLinkResolver(docLinkResolver); }, [docLinkResolver]);
  // the Run buttons of fenced code blocks (runBlocks.js): the owner's configuration, null for none
  useEffect(() => { if (surfaceRef.current) surfaceRef.current.setRunBlocks(runBlocks); }, [runBlocks]);

  return <div ref={hostRef} className={`sc-editor-cm-host ${className}`} style={style} data-testid="editor-codemirror" />;
}
