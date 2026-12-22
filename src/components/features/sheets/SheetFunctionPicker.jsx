import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ErrorBoundary from '../../common/ErrorBoundary';
import { SearchInput } from '../../ui';
import { usePopupPosition } from '../../../hooks/usePopupPosition.js';
import { FUNCTION_INFO, searchFunctions } from '../../../utils/sheets/formula.js';

/**
 * What the formula bar's "fx" button opens: a search field over the list of every function a formula may call
 * (src/utils/sheets/formula.js FUNCTION_INFO - the evaluator's own list), each with how it is called and one line
 * on what it gives; the example of the highlighted one at the bottom. Without a search the list is in its
 * categories; a search finds the name first, then words of the description (searchFunctions).
 *
 * A dialog, as the filter's dropdown is (SheetFilterPopover): the focus stays in it, Escape and a press outside
 * close it without a change. Inside, the search field is a combobox over a listbox - the focus stays in the
 * field, Up / Down / Home / End move the highlight (aria-activedescendant), Enter chooses it, a click chooses a
 * row. Under the button on a wide window (the app's popup placement); on a phone a sheet at the bottom over the
 * scrim, which takes the focus itself (a field would bring the keyboard up over it - a tap on the field does).
 */
export default function SheetFunctionPicker({ anchor, mobile = false, onChoose, onClose }) {
  const panel = useRef(null);
  const list = useRef(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = useMemo(() => searchFunctions(query), [query]);
  const grouped = query.trim() === '';
  const current = found[Math.min(at, found.length - 1)] || null;

  usePopupPosition(panel, { open: !mobile, anchor: () => anchor, deps: [anchor], side: 'below', align: 'start', gap: 2 });
  useEffect(() => {
    const el = panel.current;
    if (!el) return undefined;
    const first = mobile ? el : el.querySelector('input');
    (first || el).focus({ preventScroll: true });
    if (mobile) return undefined;
    // (a press on the "fx" button is the button's own: it closes the list)
    const outside = (e) => { if (!el.contains(e.target) && !(e.target.closest && e.target.closest('[data-testid="sheet-fx"]'))) onClose(); };
    window.document.addEventListener('mousedown', outside, true);
    return () => window.document.removeEventListener('mousedown', outside, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);
  // (the highlighted row into view, in the list that scrolls)
  useLayoutEffect(() => {
    const el = list.current ? list.current.querySelector('[aria-selected="true"]') : null;
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [at, query]);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    e.stopPropagation();   // (the keys in here are the dialog's, never the grid's or the app's)
    const last = found.length - 1;
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(last, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, Math.min(last, i) - 1)); }
    else if (e.key === 'Home' && (e.target.tagName !== 'INPUT' || !query)) { e.preventDefault(); setAt(0); }
    else if (e.key === 'End' && (e.target.tagName !== 'INPUT' || !query)) { e.preventDefault(); setAt(Math.max(0, last)); }
    else if (e.key === 'PageDown') { e.preventDefault(); setAt((i) => Math.min(last, i + 6)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 6)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (current) onChoose(current.name); }
    // (Tab: the field is the dialog's one stop - the focus stays in it)
    else if (e.key === 'Tab') { e.preventDefault(); const field = panel.current.querySelector('input'); if (field) field.focus({ preventScroll: true }); }
  };

  const heading = 'px-3 pt-2 pb-1 text-2xs font-semibold tracking-[0.06em] text-os-text-muted';
  const body = (
    <div
      ref={panel} role="dialog" aria-modal="true" aria-label="Insert function" tabIndex={-1} data-testid="sheet-function-picker"
      onKeyDown={onKeyDown}
      className={mobile
        ? 'sc-mobile-sheet fixed left-0 right-0 z-50 bg-os-card border-t border-os-border rounded-t-lg pt-[10px] flex flex-col max-h-[70vh] focus:outline-hidden'
        : 'fixed z-50 w-96 max-w-[calc(100vw-16px)] bg-os-card border border-os-border rounded-sm shadow-lg flex flex-col focus:outline-hidden'}
    >
      {mobile && <div className="sc-sheet-handle w-9 h-1 rounded-sm bg-os-input-border self-center mb-[10px]" />}
      <div className="px-3 pt-2 pb-2 shrink-0">
        <SearchInput
          role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={current ? `${id}-${current.name}` : undefined}
          aria-label="Search the functions" placeholder="Search functions" autoComplete="off" spellCheck={false}
          value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} data-testid="sheet-function-search"
        />
      </div>
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Functions" data-testid="sheet-function-list" className={`overflow-y-auto border-t border-os-border ${mobile ? 'min-h-0 flex-1' : 'max-h-72'}`}>
        {found.map((fn, index) => {
          const selected = current === fn;
          const first = grouped && (index === 0 || found[index - 1].category !== fn.category);
          return (
            <div key={fn.name} role="presentation">
              {first && <div role="presentation" className={heading} data-testid="sheet-function-category">{fn.category}</div>}
              <div
                id={`${id}-${fn.name}`} role="option" aria-selected={selected} data-testid="sheet-function-option" data-function={fn.name}
                onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (!selected) setAt(index); }} onClick={() => onChoose(fn.name)}
                className={`px-3 cursor-pointer ${mobile ? 'py-2.5' : 'py-1.5'} ${selected ? 'bg-os-card-secondary' : ''}`}
              >
                <div className="text-sm text-os-text-primary font-mono truncate"><span className="font-semibold">{fn.name}</span><span className="text-os-text-secondary">{fn.signature.slice(fn.name.length)}</span></div>
                <div className="text-xs text-os-text-secondary">{fn.description}</div>
              </div>
            </div>
          );
        })}
        {!found.length && <div className="px-3 py-3 text-xs text-os-text-muted" data-testid="sheet-function-none">No function matches.</div>}
      </div>
      <div role="status" data-testid="sheet-function-example" className="shrink-0 border-t border-os-border px-3 py-2 text-xs text-os-text-secondary flex items-baseline gap-2 min-h-[2.25rem]">
        {current ? <><span className="text-os-text-muted shrink-0">Example</span><span className="font-mono text-os-text-primary truncate">{current.example}</span></> : <span className="text-os-text-muted">{`${FUNCTION_INFO.length} functions`}</span>}
      </div>
    </div>
  );
  return createPortal(
    <ErrorBoundary scope="popup" label="This list">
      {mobile && <button type="button" aria-label="Close" tabIndex={-1} data-testid="sheet-function-backdrop" onClick={onClose} className="sc-mobile-scrim fixed inset-0 z-40 rounded-none" />}
      {body}
    </ErrorBoundary>,
    window.document.body,
  );
}
