/**
 * The editor toolbar's icon button, shared by every toolbar of the Documents page's panes: the Markdown
 * editor's (DocumentEditor), the code toolbar of a text file and the image viewer's (ImageViewer).
 *
 * An icon-only control: the icon is the whole button, `title` is its tooltip and its accessible name. `pressed`
 * (true / false) makes it a toggle: aria-pressed, and the app's "on" look (.btn-selected) while it is on.
 * `label`: a button that is a short word instead of (or beside) an icon.
 * `attach`: the button element, for a menu that opens under it (ToolbarMenu's anchor); `expanded`: that menu is open.
 */
export const TOOLBAR_BUTTON = 'sc-toolbar-button p-1.5 rounded-sm transition-colors hover:bg-os-card-secondary disabled:opacity-50 inline-flex items-center justify-center gap-1 text-os-text-primary';
const TOOLBAR_BUTTON_ON = 'sc-toolbar-button p-1.5 rounded-sm transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-1 btn-selected';

export default function ToolbarButton({ Icon, title, onClick, testId, disabled = false, pressed, label, attach, expanded }) {
  return (
    <button
      type="button"
      ref={attach}
      onClick={onClick}
      className={`${pressed === true ? TOOLBAR_BUTTON_ON : TOOLBAR_BUTTON}${label ? ' px-2 text-sm' : ''}`}
      aria-haspopup={expanded == null ? undefined : 'menu'}
      aria-expanded={expanded == null ? undefined : expanded}
      title={title}
      aria-label={title}
      aria-pressed={pressed == null ? undefined : pressed}
      data-testid={testId}
      disabled={disabled}
    >
      {Icon && <Icon size={16} aria-hidden="true" />}
      {label && <span>{label}</span>}
    </button>
  );
}

/** The thin vertical rule between two groups of a toolbar. */
export function ToolbarSeparator() {
  return <div className="w-px h-6 bg-os-border mx-1" role="separator" aria-orientation="vertical" />;
}
