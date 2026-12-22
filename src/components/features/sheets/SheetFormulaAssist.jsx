import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import ErrorBoundary from '../../common/ErrorBoundary';
import { IconButton } from '../../ui';
import { usePopupPosition } from '../../../hooks/usePopupPosition.js';
import { callAt, functionPrefix, signatureParts, suggestFunctions } from '../../../utils/sheets/formulaAssist.js';
import { checkFormula } from '../../../utils/sheets/formulaCheck.js';

/**
 * What a formula says about itself while it is typed - in the cell and in the formula bar alike (`field`: the
 * editor's ref to the field of the edit, `from`: which of the two it is, `text`: the edit's text):
 *
 *  - the LIST of the functions whose name the letters before the caret begin (=SU: SUBSTITUTE..., SUM, SUMIF -
 *    formulaAssist.js functionPrefix / suggestFunctions, over the one list of functions the "fx" picker has), each
 *    with how it is called, the highlighted one with its line of description. Up / Down move the highlight; Tab
 *    and Enter take it - NAME( goes in for the letters, the caret inside the bracket (`onAccept`) - and so does a
 *    click or a tap; Escape closes the list and leaves the edit open (the next letter typed opens it again);
 *  - the HINT of the function whose brackets the caret is in (functionAt): its signature with the argument the
 *    caret is in set in bold, its description and its example. The hint lets every press through to what is
 *    under it - a click on a cell it covers still writes that cell's address into the formula; only its close
 *    button takes a press, and hides the hint until the caret is in another call. Escape is not the hint's: it
 *    leaves the edit, as it always did.
 *  - what is WRONG with the formula as it is written (formulaCheck.js checkFormula: a range where one value is
 *    taken, too many arguments, a name that is no function, ...), in the hint, under the signature, in the colour
 *    of an error: the reasons of the call the caret is in - and, with the caret outside every call (a formula
 *    typed to its end), every reason of the formula, in a hint of their own. Said, never enforced: the text can
 *    be typed and put into its cell all the same. The formula bar underlines the places (SheetEditor).
 *
 * One of the two at a time (the list while a name is typed). The focus never leaves the field: the field is the
 * combobox of the list (role, aria-expanded, aria-controls, aria-activedescendant - set on it here while the
 * list is open, as SheetFunctionPicker's search field has them) and is described by the hint (role="tooltip"),
 * which a polite live region also reads out. Under the field, above it when there is no room below (the app's
 * popup placement), on a phone too; nothing is animated.
 *
 * The keys reach it through the editor: `ref.current.onKey(event)` answers whether the key was the list's.
 */
const SheetFormulaAssist = forwardRef(function SheetFormulaAssist({ field, from, text, mobile = false, onAccept }, ref) {
  const panel = useRef(null);
  const id = useId();
  const [el, setEl] = useState(null);           // the field, once it is in the page
  const [caret, setCaret] = useState(null);     // the caret in it; null without the focus, and while a part is selected
  const [mark, setMark] = useState({ prefix: '', index: 0 });   // the highlighted row, of the letters it was moved in
  const [closedFor, setClosedFor] = useState(null);             // the text Escape closed the list in
  const [hiddenCall, setHiddenCall] = useState(null);           // the call whose hint was closed

  // Where the caret is. It is read when the field says so, in the field's own events - a key typed sets it with the
  // text it changed, in one render - and a moment after the text was changed for the field (the editor puts the
  // caret after a reference or a function it wrote). Never in an effect itself: a key held down renders without a
  // pause, and a state set after each of those renders is one React takes for a loop.
  const readCaret = () => {
    const node = field.current;
    const now = node && node.isConnected && window.document.activeElement === node && node.selectionStart === node.selectionEnd ? node.selectionStart : null;
    setCaret(now);
  };
  const latestRead = useRef(readCaret);
  useEffect(() => { latestRead.current = readCaret; });
  // (the field of the edit: the cell's, or the formula bar's - it changes when the edit moves to the bar)
  useEffect(() => {
    const node = field.current && field.current.isConnected ? field.current : null;
    if (node !== el) setEl(node);
  }, [field, el, from, text]);
  useEffect(() => {
    if (!el) return undefined;
    let frame = 0;
    const now = () => latestRead.current();
    const later = () => { if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; latestRead.current(); }); };
    const events = ['keyup', 'mouseup', 'touchend', 'select', 'focus', 'blur'];
    el.addEventListener('input', now);
    events.forEach((name) => el.addEventListener(name, later));
    window.document.addEventListener('selectionchange', later);
    later();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      el.removeEventListener('input', now);
      events.forEach((name) => el.removeEventListener(name, later));
      window.document.removeEventListener('selectionchange', later);
    };
  }, [el]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => latestRead.current());
    return () => window.cancelAnimationFrame(frame);
  }, [text]);

  const at = el && caret !== null && text[0] === '=' && caret <= text.length ? caret : null;
  const word = at === null ? null : functionPrefix(text, at);
  const prefix = word ? word.prefix.toUpperCase() : '';
  const found = useMemo(() => suggestFunctions(prefix), [prefix]);
  const listOpen = found.length > 0 && closedFor !== text;
  const index = listOpen ? Math.min(mark.prefix === prefix ? mark.index : 0, found.length - 1) : -1;
  const current = listOpen ? found[index] : null;
  const call = at === null || listOpen ? null : callAt(text, at);
  const info = call ? call.info : null;
  const issues = at === null || listOpen ? [] : checkFormula(text);
  const reasons = [...new Set(issues.filter((issue) => !call || issue.call === call.from || issue.call === null).map((issue) => issue.message))];
  const callKey = call ? `${call.name}@${call.from}` : 'formula';
  const hintOpen = (!!info || reasons.length > 0) && hiddenCall !== callKey;
  const mode = listOpen ? 'list' : hintOpen ? 'hint' : null;

  const accept = (fn) => { if (fn && word) onAccept(fn.name, word.from, word.to); };
  useImperativeHandle(ref, () => ({
    /** A key of the field: true when it was the list's (the event is spent), false when it is the edit's own. */
    onKey(e) {
      if (!listOpen) return false;
      const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
      const spent = () => { e.preventDefault(); e.stopPropagation(); return true; };
      if (e.key === 'ArrowDown' && plain) { setMark({ prefix, index: Math.min(found.length - 1, index + 1) }); return spent(); }
      if (e.key === 'ArrowUp' && plain) { setMark({ prefix, index: Math.max(0, index - 1) }); return spent(); }
      if ((e.key === 'Enter' || e.key === 'Tab') && plain) { accept(current); return spent(); }
      if (e.key === 'Escape') { setClosedFor(text); return spent(); }
      return false;
    },
  }));

  // (the keyboard of a phone takes the lower part of the window: what is under it is no room for the list)
  const anchor = () => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const vv = window.visualViewport;
    const height = panel.current ? panel.current.offsetHeight : 0;
    const covered = !!vv && vv.height < window.innerHeight - 1 && rect.bottom + height + 2 > vv.offsetTop + vv.height;
    return { left: rect.left, right: rect.right, top: rect.top, bottom: covered ? window.innerHeight : rect.bottom };
  };
  usePopupPosition(panel, { open: !!mode, anchor, deps: [el, mode, text, at, mobile], side: 'below', align: 'start', flip: false, gap: 2, mobile: true, cap: mode === 'list' ? (mobile ? 220 : 264) : undefined });

  // The field is the list's combobox and is described by the hint - while they are there.
  useEffect(() => {
    if (!el || !mode) return undefined;
    const set = mode === 'list'
      ? { role: 'combobox', 'aria-expanded': 'true', 'aria-haspopup': 'listbox', 'aria-autocomplete': 'list', 'aria-controls': `${id}-list` }
      : { 'aria-describedby': `${id}-hint` };
    Object.entries(set).forEach(([name, value]) => el.setAttribute(name, value));
    return () => Object.keys(set).forEach((name) => el.removeAttribute(name));
  }, [el, mode, id]);
  useEffect(() => {
    if (!el || !current) return undefined;
    el.setAttribute('aria-activedescendant', `${id}-${current.name}`);
    return () => el.removeAttribute('aria-activedescendant');
  }, [el, current, id]);
  // (the highlighted row into view, in the list that scrolls)
  useLayoutEffect(() => {
    const row = mode === 'list' && panel.current ? panel.current.querySelector('[aria-selected="true"]') : null;
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [mode, index, prefix]);

  const parts = hintOpen && info ? signatureParts(info.signature, call.arg) : null;
  const activePart = parts ? parts.params.find((part) => part.active) : null;
  const spoken = !hintOpen ? '' : [...(info ? [`${info.signature}${activePart ? `. Argument ${call.arg + 1}: ${activePart.text}` : ''}`] : []), ...reasons, ...(info ? [info.description] : [])].map((line) => line.replace(/\.$/, '')).join('. ').concat('.');
  const keep = (e) => e.preventDefault();   // (a press here never takes the focus - and the edit - from the field)

  return createPortal(
    <ErrorBoundary scope="popup" label="This list">
      {mode === 'list' && (
        <div
          key="list" ref={panel} id={`${id}-list`} role="listbox" aria-label="Functions" data-testid="sheet-formula-suggestions"
          onMouseDown={keep}
          className="fixed z-50 w-96 max-w-[calc(100vw-16px)] bg-os-card border border-os-border rounded-sm shadow-lg"
        >
          {found.map((fn, i) => {
            const selected = i === index;
            return (
              <div
                key={fn.name} id={`${id}-${fn.name}`} role="option" aria-selected={selected} data-testid="sheet-formula-suggestion" data-function={fn.name}
                onMouseMove={() => { if (!selected) setMark({ prefix, index: i }); }} onClick={() => accept(fn)}
                className={`px-3 cursor-pointer ${mobile ? 'py-2.5' : 'py-1.5'} ${selected ? 'bg-os-card-secondary' : ''}`}
              >
                <div className="text-sm text-os-text-primary font-mono truncate"><span className="font-semibold">{fn.name}</span><span className="text-os-text-secondary">{fn.signature.slice(fn.name.length)}</span></div>
                {selected && <div className="text-xs text-os-text-secondary" data-testid="sheet-formula-suggestion-description">{fn.description}</div>}
              </div>
            );
          })}
        </div>
      )}
      {mode === 'hint' && (
        <div
          key="hint" ref={panel} id={`${id}-hint`} role="tooltip" data-testid="sheet-formula-hint" data-function={call ? call.name : undefined}
          className="fixed z-50 w-max max-w-[min(28rem,calc(100vw-16px))] bg-os-card border border-os-border rounded-sm shadow-lg pl-3 pr-1 py-1.5 pointer-events-none"
        >
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0 py-1">
              {parts && (
                <div className="text-sm font-mono text-os-text-secondary break-words" data-testid="sheet-formula-hint-signature">
                  <span className="text-os-text-primary">{parts.name}</span>(
                  {parts.params.map((part, i) => (
                    <span key={i}>
                      {i > 0 && ', '}
                      {part.active ? <strong className="font-bold text-os-text-primary" data-testid="sheet-formula-hint-argument">{part.text}</strong> : part.text}
                    </span>
                  ))}
                  )
                </div>
              )}
              {reasons.map((reason) => <div key={reason} className="text-xs text-(--chart-bad) break-words" data-testid="sheet-formula-hint-reason">{reason}</div>)}
            </div>
            <IconButton icon={X} size={14} label="Hide this hint" tabIndex={-1} data-testid="sheet-formula-hint-close" onMouseDown={keep} onClick={() => setHiddenCall(callKey)} className="shrink-0 pointer-events-auto" />
          </div>
          {info && <div className="pr-2 text-xs text-os-text-secondary">{info.description}</div>}
          {info && !mobile && <div className="pr-2 pt-1 pb-0.5 text-xs text-os-text-secondary flex items-baseline gap-2"><span className="text-os-text-muted shrink-0">Example</span><span className="font-mono text-os-text-primary truncate" data-testid="sheet-formula-hint-example">{info.example}</span></div>}
        </div>
      )}
      <span className="sr-only" role="status" aria-live="polite" data-testid="sheet-formula-hint-announce">{spoken}</span>
    </ErrorBoundary>,
    window.document.body,
  );
});

export default SheetFormulaAssist;
