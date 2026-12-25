/* eslint-disable react-refresh/only-export-components */
/**
 * The app's UI primitives: one vocabulary for every page, window and dialog
 * (the Settings dialog, the pages' toolbars, the Kanban and task dialogs,
 * the sign-in pages ...), built on the theme tokens in src/index.css:
 *
 *   radius     --radius-control (buttons, fields), --radius-card, --radius-menu,
 *              --radius-chip (badges), --radius-check (checkboxes); full for pills
 *   weight     --weight-control (buttons, fields, labels: normal), headings 600
 *   colours    the --os-* tokens only (no raw hex, no gray-* in components);
 *              blue is the action colour, red danger, amber warning, green ok
 *   focus      the shared ring (focus-visible:ring-2 ring-os-blue/40)
 *
 * Policy: text buttons carry no icons (the label is the affordance);
 * icon-only controls use <IconButton> with an aria-label; section headings
 * are text. Each primitive carries a stable `sc-*` class the visual audits
 * recognise (tests/settings-visual-audit.test.mjs, tests/ui-primitives.test.mjs).
 */
import { useEffect, useRef } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Info, Send } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

export const FIELD_CLASS = 'sc-field w-full px-3 py-2 text-sm bg-os-input-bg border border-os-input-border rounded-sm text-os-text-primary placeholder:text-os-text-muted outline-hidden focus:border-os-blue focus-visible:ring-2 focus-visible:ring-os-blue/40 disabled:opacity-50 transition-colors';
export const FIELD_MONO_CLASS = `${FIELD_CLASS} font-mono`;
/** The same field, compact (toolbars, inline filters). */
export const FIELD_SM_CLASS = FIELD_CLASS.replace('px-3 py-2 text-sm', 'px-2.5 py-1.5 text-xs');

/* ------------------------------------------------------------------ */
/* Chat composer                                                       */
/* ------------------------------------------------------------------ */

/**
 * The message box of a chat sidebar (AI Chat, Team Chat): a three-row
 * textarea and, beside it, the tall square send button - the same height,
 * padding, radius and type on both; `accent` is the focus ring / button
 * colour ('blue' for the AI, 'purple' for the team).
 */
export const CHAT_COMPOSER_ROWS = 3;
const COMPOSER_BASE = 'flex-1 px-3 py-2 border border-os-border rounded-sm resize-none outline-hidden text-sm bg-os-input-bg text-os-text-primary disabled:bg-os-card-secondary disabled:text-os-text-muted';
const COMPOSER_FOCUS = { blue: 'focus:ring-2 focus:ring-os-blue/40 focus:border-os-blue', purple: 'focus:ring-2 focus:ring-(--os-blue) focus:border-(--os-blue)' };
export function chatComposerInputClass(accent = 'blue') {
  return `${COMPOSER_BASE} ${COMPOSER_FOCUS[accent] || COMPOSER_FOCUS.blue}`;
}
// The send button: the primary tokens, or the brand (violet) accent of the team chat
const SEND_ACCENT = { blue: 'btn btn-primary', purple: 'btn btn-brand' };
export function ChatSendButton({ accent = 'blue', title = 'Send message', className = '', ...props }) {
  return (
    <button type="button" title={title} aria-label={title} {...props}
      className={`px-4 py-2 h-[76px] ${SEND_ACCENT[accent] || SEND_ACCENT.blue} ${className}`}>
      <Send size={18} />
    </button>
  );
}

/** Label / control / hint (or error). */
export function Field({ label, hint, error, htmlFor, children, className = '', testId }) {
  return (
    <div className={`sc-field-row ${className}`} data-testid={testId}>
      {label && <label htmlFor={htmlFor} className="sc-label block text-xs text-os-text-primary mb-1.5">{label}</label>}
      {children}
      {error ? <p className="mt-1 text-xs text-(--chart-bad)">{error}</p> : hint ? <p className="mt-1 text-xs text-os-text-muted">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ mono = false, size = 'md', className = '', ...props }) {
  const base = size === 'sm' ? FIELD_SM_CLASS : FIELD_CLASS;
  return <input type="text" {...props} className={`${base} ${mono ? 'font-mono' : ''} ${className}`} />;
}
export const Input = TextInput;

export function PasswordInput({ className = '', ...props }) {
  return <input type="password" autoComplete="off" {...props} className={`${FIELD_MONO_CLASS} ${className}`} />;
}

export function NumberInput({ className = '', ...props }) {
  return <input type="number" {...props} className={`${FIELD_CLASS} ${className}`} />;
}

export function SearchInput({ size = 'md', className = '', ...props }) {
  return <input type="search" {...props} className={`${size === 'sm' ? FIELD_SM_CLASS : FIELD_CLASS} ${className}`} />;
}

export function Select({ size = 'md', className = '', children, ...props }) {
  return <select {...props} className={`${size === 'sm' ? FIELD_SM_CLASS : FIELD_CLASS} ${className}`}>{children}</select>;
}

export function TextArea({ mono = true, className = '', ...props }) {
  return <textarea rows={3} {...props} className={`${mono ? FIELD_MONO_CLASS : FIELD_CLASS} ${className}`} />;
}

const CHECK_CLASS = 'sc-check mt-0.5 shrink-0 accent-os-blue focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40';

/** A checkbox with its label and hint on the right. */
export function Checkbox({ label, hint, checked, onChange, disabled = false, title, testId, className = '' }) {
  return (
    <label className={`sc-checkbox flex items-start gap-3 ${disabled ? 'opacity-70' : 'cursor-pointer'} ${className}`} title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange?.(e.target.checked)} disabled={disabled} data-testid={testId} className={CHECK_CLASS} />
      <span className="min-w-0">
        {label && <span className="block text-xs text-os-text-primary">{label}</span>}
        {hint && <span className="block text-xs text-os-text-muted mt-0.5">{hint}</span>}
      </span>
    </label>
  );
}

/** A radio with its label on the right (name groups them). */
export function Radio({ label, hint, name, value, checked, onChange, disabled = false, testId, className = '' }) {
  return (
    <label className={`sc-radio flex items-start gap-3 ${disabled ? 'opacity-70' : 'cursor-pointer'} ${className}`}>
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange?.(value)} disabled={disabled} data-testid={testId} className={CHECK_CLASS} />
      <span className="min-w-0">
        {label && <span className="block text-xs text-os-text-primary">{label}</span>}
        {hint && <span className="block text-xs text-os-text-muted mt-0.5">{hint}</span>}
      </span>
    </label>
  );
}

/** An on/off switch (role="switch"); `label` sits on the right. */
export function Toggle({ checked, onChange, label, hint, disabled = false, testId, className = '' }) {
  return (
    <label className={`sc-toggle flex items-start gap-3 ${disabled ? 'opacity-70' : 'cursor-pointer'} ${className}`}>
      <button type="button" role="switch" aria-checked={!!checked} disabled={disabled} data-testid={testId} onClick={() => onChange?.(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${checked ? 'bg-(--btn-selected-bg) border-(--btn-selected-bg)' : 'bg-os-card-secondary border-os-input-border'}`}>
        <span className={`absolute left-0 top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </button>
      <span className="min-w-0">
        {label && <span className="block text-xs text-os-text-primary">{label}</span>}
        {hint && <span className="block text-xs text-os-text-muted mt-0.5">{hint}</span>}
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

// The colours come from the shared .btn classes (src/index.css, "Buttons": the --btn-<role>-* theme tokens); only the sizes are utilities here
const BTN_SIZE = { sm: 'px-2.5 py-1 text-xs', md: 'px-3 py-1.5 text-xs', lg: 'px-4 py-2 text-sm' };
export const BUTTON = {
  primary: `sc-btn sc-btn-primary btn btn-primary ${BTN_SIZE.md}`,
  secondary: `sc-btn sc-btn-secondary btn btn-secondary ${BTN_SIZE.md}`,
  danger: `sc-btn sc-btn-danger btn btn-danger ${BTN_SIZE.md}`,
  dangerSolid: `sc-btn sc-btn-danger-solid btn btn-danger-solid ${BTN_SIZE.md}`,
  warning: `sc-btn sc-btn-warning btn btn-warning ${BTN_SIZE.md}`,
  success: `sc-btn sc-btn-success btn btn-success ${BTN_SIZE.md}`,
  ghost: `sc-btn sc-btn-ghost btn btn-ghost ${BTN_SIZE.md}`,
  link: `sc-btn sc-btn-link inline-flex items-center gap-1 hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 rounded-sm`,   // the colour: --link (src/index.css, Links)
};

/**
 * A text button. Variants: primary (blue), secondary (bordered), danger
 * (red outline), dangerSolid, warning, success, ghost, link. Sizes sm/md/lg.
 * Icons do not belong in text buttons (see the policy above); use
 * <IconButton> for an icon-only control.
 */
export function Button({ variant = 'secondary', size = 'md', children, className = '', type = 'button', ...props }) {
  const base = (BUTTON[variant] || BUTTON.secondary).replace(BTN_SIZE.md, BTN_SIZE[size] || BTN_SIZE.md);
  return <button type={type} {...props} className={`${base} ${className}`}>{children}</button>;
}

/** An icon-only button: `label` becomes the aria-label and the tooltip. */
export function IconButton({ icon: Icon, label, size = 16, variant = 'ghost', className = '', type = 'button', children, ...props }) {
  const tone = variant === 'danger' ? 'btn btn-danger-ghost' : variant === 'primary' ? 'btn btn-primary' : 'text-os-text-secondary hover:text-os-text-primary hover:bg-os-card-secondary';
  return (
    <button type={type} aria-label={label} title={label} {...props} className={`sc-icon-btn inline-flex items-center justify-center p-1.5 rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${tone} ${className}`}>
      {Icon ? <Icon size={size} /> : children}
    </button>
  );
}

/** A row of buttons for a dialog footer or a form's end (right-aligned). */
export function ButtonRow({ children, align = 'end', className = '' }) {
  return <div className={`sc-button-row flex flex-wrap items-center gap-2 ${align === 'start' ? 'justify-start' : align === 'between' ? 'justify-between' : 'justify-end'} ${className}`}>{children}</div>;
}

/** Segmented control: one of `options` ({ id, label }) is active. */
export function Segmented({ options, value, onChange, size = 'md', className = '', testId }) {
  return (
    <div className={`sc-segmented inline-flex rounded-sm border border-os-input-border overflow-hidden ${className}`} role="group" data-testid={testId}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} title={o.title}
          className={`${size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-xs'} transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${value === o.id ? 'btn-selected' : 'bg-os-modal text-os-text-secondary hover:bg-os-card-secondary hover:text-os-text-primary'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Structure                                                           */
/* ------------------------------------------------------------------ */

/** Uppercase section heading over a divider (text only). */
export function SectionHeading({ title, actions = null, className = '' }) {
  return (
    <div className={`flex items-center justify-between gap-3 pb-2 border-b border-os-border ${className}`}>
      <h3 className="sc-section-title text-xs font-text font-semibold text-os-text-primary uppercase tracking-wide truncate min-w-0">{title}</h3>
      {actions}
    </div>
  );
}

/**
 * A section that folds: its heading is a button (aria-expanded, aria-controls) with a chevron; the content
 * stays mounted while folded (hidden), so what was typed or picked in it is kept. Controlled: `open` and
 * `onToggle(next)`. `id` names the content region; `summary` is a short note shown beside the title while folded.
 */
export function Collapsible({ id, title, open, onToggle, summary = null, children, testId, className = '' }) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className={`sc-collapsible ${className}`} data-testid={testId} data-open={open ? 'true' : 'false'}>
      <button type="button" aria-expanded={!!open} aria-controls={id} onClick={() => onToggle && onToggle(!open)} data-testid={testId ? `${testId}-toggle` : undefined}
        className="w-full flex items-center gap-2 py-1.5 border-b border-os-border text-left rounded-none focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40">
        <Chevron size={14} className="shrink-0 text-os-text-muted" aria-hidden="true" />
        <span className="sc-section-title text-xs font-text font-semibold text-os-text-primary uppercase tracking-wide truncate min-w-0">{title}</span>
        {!open && summary && <span className="ml-auto text-xs text-os-text-muted truncate min-w-0">{summary}</span>}
      </button>
      <div id={id} role="region" aria-label={title} hidden={!open} className="pt-3 space-y-3">{children}</div>
    </section>
  );
}

/** A section: heading over a divider, optional description, then its content. `tone` is kept for callers; the heading stays text. */
export function Section({ title, description, children, testId, actions = null, className = '' }) {
  return (
    <section className={`sc-section space-y-3 ${className}`} data-testid={testId}>
      <SectionHeading title={title} actions={actions} />
      {description && <p className="text-xs text-os-text-muted">{description}</p>}
      {children}
    </section>
  );
}

/** The header of a page or a panel: title, optional subtitle, actions on the right. */
export function PageHeader({ title, subtitle, actions = null, className = '', testId }) {
  return (
    <div className={`sc-page-header flex items-start justify-between gap-3 ${className}`} data-testid={testId}>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-os-text-primary truncate">{title}</h2>
        {subtitle && <p className="text-xs text-os-text-secondary mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/** A toolbar strip: controls in a row with the panel's bottom border. */
export function Toolbar({ children, className = '', testId }) {
  return <div className={`sc-toolbar flex flex-wrap items-center gap-2 px-3 py-2 border-b border-os-border bg-os-card ${className}`} data-testid={testId}>{children}</div>;
}

/** A card: the panel surface with a border and the card radius. `padded` adds p-4. */
export function Card({ children, className = '', padded = true, testId, ...props }) {
  return <div className={`sc-card bg-os-card border border-os-border rounded-lg ${padded ? 'p-4' : ''} ${className}`} data-testid={testId} {...props}>{children}</div>;
}
export const Panel = Card;

/** A bordered group of related fields inside a section. */
export function Group({ title, children, className = '' }) {
  return (
    <div className={`sc-group rounded-sm border border-os-border p-3 space-y-3 ${className}`}>
      {title && <p className="text-xs font-semibold text-os-text-primary">{title}</p>}
      {children}
    </div>
  );
}

/** Rows of key/value information (quiet card). */
export function InfoRows({ children, testId }) {
  return <div className="sc-info rounded-sm border border-os-border bg-os-card-secondary divide-y divide-os-border" data-testid={testId}>{children}</div>;
}

export function InfoRow({ children, testId }) {
  return (
    <div className="p-3 flex items-start gap-3" data-testid={testId}>
      <div className="text-xs text-os-text-primary min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A table's container: border, the card radius, horizontal scroll. */
export function TableContainer({ children, className = '', testId }) {
  return <div className={`sc-table rounded-lg border border-os-border overflow-x-auto ${className}`} data-testid={testId}>{children}</div>;
}

/* ------------------------------------------------------------------ */
/* Feedback                                                            */
/* ------------------------------------------------------------------ */

/** A quiet note box; `tone` warning/danger/info colours it (the tone's marker icon stays: it is the callout's meaning). */
export function Note({ tone = 'neutral', icon, children, className = '', testId }) {
  const tones = {
    neutral: 'border-os-border bg-os-card-secondary text-os-text-secondary',
    info: 'border-(--status-info-border) bg-(--status-info-bg) text-(--status-info-fg)',
    warning: 'border-(--status-warning-border) bg-(--status-warning-bg) text-(--status-warning-fg)',
    danger: 'border-(--status-danger-border) bg-(--status-danger-bg) text-(--status-danger-fg)',
    success: 'border-(--status-success-border) bg-(--status-success-bg) text-(--status-success-fg)',
  };
  const Icon = icon === undefined ? (tone === 'warning' || tone === 'danger' ? AlertTriangle : tone === 'info' ? Info : null) : icon;
  return (
    <div className={`sc-note rounded-sm border p-3 text-xs flex items-start gap-2 ${tones[tone] || tones.neutral} ${className}`} data-testid={testId} role={tone === 'danger' ? 'alert' : undefined}>
      {Icon && <Icon size={14} className="mt-0.5 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
export const Notice = Note;

/** A one-line status: green when ok, red otherwise. */
export function StatusLine({ status, testId }) {
  if (!status) return null;
  return (
    <p className={`sc-status text-xs ${status.ok ? 'text-(--status-success-fg)' : 'text-(--status-danger-fg)'}`} role={status.ok ? 'status' : 'alert'} data-testid={testId}>
      {status.text}
    </p>
  );
}

/** A thin bar that says how full something is: `value` from 0 to 1; `tone` warning/danger colours it. */
export function Meter({ value, tone = 'neutral', label, className = '', testId }) {
  const percent = Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * 100);
  const fills = { neutral: 'bg-os-blue', warning: 'bg-(--status-warning-fg)', danger: 'bg-(--status-danger-fg)' };
  return (
    <div className={`sc-meter h-1 w-full rounded-full bg-os-border overflow-hidden ${className}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={label} data-tone={tone} data-testid={testId}>
      <div className={`h-full rounded-full ${fills[tone] || fills.neutral}`} style={{ width: `${percent}%` }} />
    </div>
  );
}

/** A small label: neutral, blue, green, amber, red, purple; `pill` rounds it fully. */
export function Badge({ tone = 'neutral', pill = false, children, className = '', title }) {
  const tones = {
    neutral: 'bg-os-card-secondary text-os-text-secondary border-os-border',
    blue: 'bg-(--status-info-bg) text-(--status-info-fg) border-(--status-info-border)',
    green: 'bg-(--status-success-bg) text-(--status-success-fg) border-(--status-success-border)',
    amber: 'bg-(--status-warning-bg) text-(--status-warning-fg) border-(--status-warning-border)',
    red: 'bg-(--status-danger-bg) text-(--status-danger-fg) border-(--status-danger-border)',
    purple: 'bg-(--status-brand-bg) text-(--status-brand-fg) border-(--status-brand-border)',
  };
  return <span className={`sc-badge inline-flex items-center gap-1 px-1.5 py-0.5 text-2xs leading-4 border ${pill ? 'rounded-full' : 'rounded-xs'} ${tones[tone] || tones.neutral} ${className}`} title={title}>{children}</span>;
}
export const Chip = Badge;

/** The empty state of a list or a page: a large muted icon, a title, a line of help, an optional action. */
export function EmptyState({ icon: Icon, title, description, action = null, compact = false, className = '', testId }) {
  return (
    <div className={`sc-empty flex flex-col items-center justify-center text-center ${compact ? 'py-6 px-3' : 'py-12 px-6'} ${className}`} data-testid={testId}>
      {Icon && <Icon size={compact ? 28 : 48} className="text-os-text-muted mb-3" strokeWidth={1.5} />}
      {title && <p className={`${compact ? 'text-xs' : 'text-base'} font-semibold text-os-text-primary`}>{title}</p>}
      {description && <p className={`ra-reading ${compact ? 'text-2xs ra-reading-2xs' : 'text-xs ra-reading-xs'} text-os-text-secondary mt-1 max-w-sm`}>{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Navigation inside a view                                            */
/* ------------------------------------------------------------------ */

/** Underlined sub-tabs. */
/**
 * The underlined tab bar of a dialog or panel (the Settings sub-tabs, the
 * Media Library's Browse / Upload, the Import dialog's modes...): a straight
 * 2px underline under the active tab, square ends (`rounded-none` - the
 * button base radius would curve it), no background. `className` replaces
 * the default outer margins (a dialog header passes its own padding); a
 * tab's `activeClassName` replaces the blue active colours (the AI chat's
 * yellow "Thinking" tab).
 */
export function SubTabs({ tabs, active, onChange, className = '-mt-1 mb-4' }) {
  return (
    <div className={`sc-subtabs border-b border-os-border ${className}`}>
      <div className="flex flex-wrap gap-1" role="tablist">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} onClick={() => onChange(tab.id)} data-testid={tab.testId}
            className={`px-3 py-1.5 text-xs transition-colors whitespace-nowrap border-b-2 -mb-px rounded-none focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${active === tab.id ? (tab.activeClassName || 'border-os-blue text-(--chart-info)') : 'border-transparent text-os-text-secondary hover:text-os-text-primary'}`}>
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}
export const Tabs = SubTabs;

/* ------------------------------------------------------------------ */
/* Dialog chrome (used with BaseModal)                                 */
/* ------------------------------------------------------------------ */

/** A dialog's header: title (text) and the close control on the right. */
export function ModalHeader({ title, subtitle, onClose, actions = null, className = '', closeLabel = 'Close' }) {
  return (
    <div className={`sc-modal-header p-4 border-b border-os-border bg-os-modal flex items-center justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-sm font-text font-semibold text-os-text-primary uppercase tracking-wide truncate">{title}</h2>
        {subtitle && <p className="text-xs text-os-text-secondary mt-0.5">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {actions}
        {onClose && <CloseButton onClick={onClose} label={closeLabel} />}
      </div>
    </div>
  );
}

/** A dialog's footer: an optional note on the left, the buttons on the right. */
export function ModalFooter({ note = null, children, className = '' }) {
  return (
    <div className={`sc-modal-footer p-4 border-t border-os-border bg-os-modal flex flex-wrap items-center ${note ? 'justify-between' : 'justify-end'} gap-3 ${className}`}>
      {note && <p className="text-xs text-os-text-muted min-w-0">{note}</p>}
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

/** The × of a dialog or a panel. */
export function CloseButton({ onClick, label = 'Close', className = '' }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={`sc-icon-btn p-1 rounded-sm text-os-text-secondary hover:text-os-text-primary hover:bg-os-card-secondary transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 ${className}`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

/** A link that opens outside the app (the desktop's default browser, a new tab otherwise). */
export function ExternalLink({ href, children, className = '' }) {
  const open = () => { if (window.electronAPI?.openExternal) window.electronAPI.openExternal(href); else window.open(href, '_blank', 'noopener'); };
  return <button type="button" onClick={open} className={`${BUTTON.link} ${className}`}>{children}</button>;
}

export function Code({ children, className = '' }) {
  return <code className={`bg-os-card-secondary px-1 py-0.5 rounded-xs font-mono ${className}`}>{children}</code>;
}

/* ------------------------------------------------------------------ */
/* Range                                                               */
/* ------------------------------------------------------------------ */

/**
 * A slider with its value spelled out next to it (`format(value)`), announced
 * to assistive technology through aria-valuetext. `onChange` gets the number.
 */
export function RangeInput({ value, min = 0, max = 100, step = 1, onChange, onCommit = null, pageStep = null, marks = null, format = (v) => String(v), disabled = false, id, testId, className = '', ...props }) {
  const text = format(Number(value));
  const ref = useRef(null);
  const listId = marks && marks.length ? `${id || testId || 'range'}-marks` : undefined;
  // the native change event (the pointer released, a key let go) is the commit; React's onChange is the live input
  useEffect(() => {
    const el = ref.current;
    if (!el || !onCommit) return undefined;
    const commit = (e) => onCommit(Number(e.target.value));
    el.addEventListener('change', commit);
    return () => el.removeEventListener('change', commit);
  }, [onCommit]);
  const onKeyDown = (e) => {
    if (!pageStep || (e.key !== 'PageUp' && e.key !== 'PageDown')) { props.onKeyDown?.(e); return; }
    e.preventDefault();
    const next = Math.min(max, Math.max(min, Number(value) + (e.key === 'PageUp' ? pageStep : -pageStep)));
    onChange?.(next);
    onCommit?.(next);
  };
  return (
    <div className={`sc-range flex items-center gap-3 ${className}`}>
      <div className="flex-1 min-w-0">
        <input
          ref={ref}
          type="range" id={id} min={min} max={max} step={step} value={value} disabled={disabled} list={listId}
          onChange={(e) => onChange?.(Number(e.target.value))}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={Number(value)} aria-valuetext={text}
          className="w-full accent-os-blue focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40 rounded-sm disabled:opacity-50"
          data-testid={testId}
          {...props}
          onKeyDown={onKeyDown}
        />
        {listId && (
          <>
            <datalist id={listId}>{marks.map((m) => <option key={m.value} value={m.value} label={m.label || String(m.value)} />)}</datalist>
            <div className="relative h-4 text-3xs text-os-text-muted" aria-hidden="true">
              {marks.map((m) => <span key={m.value} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${((m.value - min) / (max - min)) * 100}%` }}>{m.label || m.value}</span>)}
            </div>
          </>
        )}
      </div>
      <span className="text-xs text-os-text-secondary tabular-nums w-20 text-right shrink-0" aria-hidden="true">{text}</span>
    </div>
  );
}
