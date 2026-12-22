import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ErrorBoundary from '../../common/ErrorBoundary';
import { Button, Checkbox, SearchInput, Select, TextInput } from '../../ui';
import { usePopupPosition } from '../../../hooks/usePopupPosition.js';
import { FILTER_LIMITS, FILTER_NUMBER_OPS, FILTER_TEXT_OPS } from '../../../utils/sheets/model.js';

/**
 * What the dropdown of a filter's header cell opens: Sort A to Z / Z to A (the filter's rows, by this column),
 * "Filter by values" (a searchable checklist of the texts the column's cells show, with how many rows have each;
 * "(Blanks)" for the empty ones), "Filter by condition", and OK / Cancel / Clear.
 *
 * A dialog: the focus stays inside it (Tab wraps), Escape and a press outside close it without a change. Beside
 * its button on a wide window (the app's popup placement); on a phone a sheet at the bottom, over the scrim, as
 * the phone's menus are.
 */
const CONDITIONS = [
  { op: '', label: 'None' },
  { op: 'contains', label: 'Text contains' },
  { op: 'notContains', label: 'Text does not contain' },
  { op: 'equals', label: 'Text is exactly' },
  { op: 'empty', label: 'Is empty' },
  { op: 'notEmpty', label: 'Is not empty' },
  { op: 'eq', label: 'Number =' },
  { op: 'ne', label: 'Number ≠' },
  { op: 'gt', label: 'Number >' },
  { op: 'ge', label: 'Number ≥' },
  { op: 'lt', label: 'Number <' },
  { op: 'le', label: 'Number ≤' },
  { op: 'between', label: 'Number is between' },
];
const LISTED = 500;   // rows of the checklist in the page at once (the search narrows the rest)
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]';
const numberOf = (text) => { const t = String(text).trim().replace(/,/g, ''); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null; };

export default function SheetFilterPopover({ column, title, values, criterion = null, anchor, mobile = false, onApply, onSort, onClose }) {
  const panel = useRef(null);
  const id = useId();
  const [hidden, setHidden] = useState(() => new Set(criterion && criterion.hidden ? criterion.hidden : []));
  const [query, setQuery] = useState('');
  const [op, setOp] = useState(criterion && criterion.op ? criterion.op : '');
  const [a, setA] = useState(criterion && criterion.a !== undefined ? String(criterion.a) : '');
  const [b, setB] = useState(criterion && criterion.b !== undefined ? String(criterion.b) : '');
  const [problem, setProblem] = useState('');

  usePopupPosition(panel, { open: !mobile, anchor: () => anchor, deps: [anchor], side: 'below', align: 'start', gap: 2 });
  useEffect(() => {
    const el = panel.current;
    if (!el) return undefined;
    // (a phone: the sheet itself takes the focus - a field would bring the keyboard up over it)
    const first = mobile ? el : el.querySelector('input[type="search"], input');
    (first || el).focus({ preventScroll: true });
    if (mobile) return undefined;
    const outside = (e) => { if (!el.contains(e.target)) onClose(); };
    window.document.addEventListener('mousedown', outside, true);
    return () => window.document.removeEventListener('mousedown', outside, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);

  const q = query.trim().toLowerCase();
  const matching = useMemo(() => (q ? values.filter((v) => (v.text === '' ? '(blanks)' : v.text.toLowerCase()).includes(q)) : values), [values, q]);
  const listed = matching.slice(0, LISTED);
  const toggle = (text, on) => setHidden((old) => { const next = new Set(old); if (on) next.delete(text); else next.add(text); return next; });
  const setAll = (on) => setHidden((old) => { const next = new Set(old); for (const v of matching) { if (on) next.delete(v.text); else next.add(v.text); } return next; });

  const apply = () => {
    const next = {};
    // (only values the column has now are remembered as hidden)
    const have = new Set(values.map((v) => v.text));
    const hiddenNow = [...hidden].filter((text) => have.has(text)).slice(0, FILTER_LIMITS.maxHidden);
    if (hiddenNow.length) next.hidden = hiddenNow;
    if (FILTER_TEXT_OPS.includes(op)) {
      if (a === '') { setProblem('Type the text to look for.'); return; }
      next.op = op; next.a = a.slice(0, FILTER_LIMITS.maxText);
    } else if (FILTER_NUMBER_OPS.includes(op)) {
      const x = numberOf(a); const y = op === 'between' ? numberOf(b) : null;
      if (x === null || (op === 'between' && y === null)) { setProblem(op === 'between' ? 'Type the two numbers.' : 'Type a number.'); return; }
      next.op = op; next.a = x; if (op === 'between') next.b = y;
    } else if (op) next.op = op;
    onApply(Object.keys(next).length ? next : null);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    e.stopPropagation();   // (the keys in here are the dialog's, never the grid's or the app's)
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); apply(); return; }
    if (e.key !== 'Tab') return;
    const items = Array.from(panel.current.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0]; const last = items[items.length - 1];
    const at = window.document.activeElement;
    if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };

  const textOp = FILTER_TEXT_OPS.includes(op); const numberOp = FILTER_NUMBER_OPS.includes(op);
  const row = 'w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left text-os-text-primary transition-colors hover:bg-os-card-secondary focus:outline-hidden focus-visible:bg-os-card-secondary';
  const heading = 'px-3 pt-2 pb-1 text-2xs font-semibold tracking-[0.06em] text-os-text-muted';
  const body = (
    <div
      ref={panel} role="dialog" aria-modal="true" aria-label={`Filter column ${column}${title ? `: ${title}` : ''}`} tabIndex={-1} data-testid="sheet-filter-popover" data-column={column}
      onKeyDown={onKeyDown}
      className={mobile
        ? 'sc-mobile-sheet fixed left-0 right-0 z-50 bg-os-card border-t border-os-border rounded-t-lg pt-[10px] pb-2 flex flex-col max-h-[80vh] overflow-y-auto focus:outline-hidden'
        : 'fixed z-50 w-80 bg-os-card border border-os-border rounded-sm shadow-lg py-1 flex flex-col focus:outline-hidden'}
    >
      {mobile && <div className="sc-sheet-handle w-9 h-1 rounded-sm bg-os-input-border self-center mb-[10px]" />}
      <button type="button" className={row} data-testid="sheet-filter-sort-asc" onClick={() => onSort(false)}>Sort A to Z</button>
      <button type="button" className={row} data-testid="sheet-filter-sort-desc" onClick={() => onSort(true)}>Sort Z to A</button>
      <div className="border-t border-os-border my-1" />

      <div className={heading} id={`${id}-values`}>Filter by values</div>
      <div className="px-3 pb-1 flex flex-col gap-1.5">
        <SearchInput aria-label="Search the values" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="sheet-filter-search" />
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setAll(true)} data-testid="sheet-filter-select-all">Select all</Button>
          <Button size="sm" onClick={() => setAll(false)} data-testid="sheet-filter-clear-all">Clear</Button>
          <span className="flex-1 text-right text-xs text-os-text-muted" role="status">{`${values.filter((v) => !hidden.has(v.text)).length} of ${values.length}`}</span>
        </div>
      </div>
      <div role="group" aria-labelledby={`${id}-values`} data-testid="sheet-filter-values" className={`px-3 py-1 flex flex-col gap-1.5 overflow-y-auto ${mobile ? 'max-h-[30vh]' : 'max-h-48'}`}>
        {listed.map((v) => (
          <div key={v.text} className="flex items-start gap-2" data-testid="sheet-filter-value" data-value={v.text}>
            <Checkbox className="flex-1 min-w-0" label={v.text === '' ? '(Blanks)' : v.text.replace(/\s*\n\s*/g, ' ')} checked={!hidden.has(v.text)} onChange={(on) => toggle(v.text, on)} />
            <span className="text-xs text-os-text-muted shrink-0" aria-label={`${v.count} ${v.count === 1 ? 'row' : 'rows'}`}>{v.count}</span>
          </div>
        ))}
        {!listed.length && <div className="text-xs text-os-text-muted py-1">{values.length ? 'No value matches.' : 'There are no rows under this header.'}</div>}
        {matching.length > listed.length && <div className="text-xs text-os-text-muted py-1">{`${matching.length - listed.length} more values: search to find them.`}</div>}
      </div>
      <div className="border-t border-os-border my-1" />

      <label className={heading} htmlFor={`${id}-op`}>Filter by condition</label>
      <div className="px-3 pb-1 flex flex-col gap-1.5">
        <Select id={`${id}-op`} size="sm" value={op} onChange={(e) => { setOp(e.target.value); setProblem(''); }} data-testid="sheet-filter-condition">
          {CONDITIONS.map((c) => <option key={c.op} value={c.op}>{c.label}</option>)}
        </Select>
        {(textOp || numberOp) && (
          <div className="flex items-center gap-2">
            <TextInput size="sm" aria-label={numberOp ? (op === 'between' ? 'From' : 'Number') : 'Text'} inputMode={numberOp ? 'decimal' : undefined} value={a} onChange={(e) => { setA(e.target.value); setProblem(''); }} data-testid="sheet-filter-condition-a" />
            {op === 'between' && <><span className="text-xs text-os-text-secondary">and</span><TextInput size="sm" aria-label="To" inputMode="decimal" value={b} onChange={(e) => { setB(e.target.value); setProblem(''); }} data-testid="sheet-filter-condition-b" /></>}
          </div>
        )}
        {problem && <div role="alert" className="text-xs text-(--chart-bad)" data-testid="sheet-filter-problem">{problem}</div>}
      </div>
      <div className="border-t border-os-border my-1" />

      <div className="px-3 py-1.5 flex items-center justify-end gap-2 flex-wrap">
        <Button size="sm" className="mr-auto" disabled={!criterion} onClick={() => onApply(null)} data-testid="sheet-filter-clear-column">Clear filter for this column</Button>
        <Button size="sm" onClick={onClose} data-testid="sheet-filter-cancel">Cancel</Button>
        <Button size="sm" variant="primary" onClick={apply} data-testid="sheet-filter-ok">OK</Button>
      </div>
    </div>
  );
  return createPortal(
    <ErrorBoundary scope="popup" label="This filter">
      {mobile && <button type="button" aria-label="Close" tabIndex={-1} data-testid="sheet-filter-backdrop" onClick={onClose} className="sc-mobile-scrim fixed inset-0 z-40 rounded-none" />}
      {body}
    </ErrorBoundary>,
    window.document.body,
  );
}
