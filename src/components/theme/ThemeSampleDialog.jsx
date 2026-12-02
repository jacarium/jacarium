import { useState } from 'react';
import { Button, ButtonRow, Field, TextInput } from '../common/modals/settings/ui';
import { ContextMenuItem, ContextMenuDivider, ContextMenuLabel } from '../common/menus/ContextMenu';

/**
 * A sample dialog for the theme editor: what a dialog of the app looks like
 * with the colours on screen - the dimmed backdrop, the dialog's surface (the
 * shared modal classes, the same tokens every dialog uses), a field, a menu
 * (the shared context menu's rows on its surface) and buttons in every state:
 * primary, secondary, danger, disabled. It is not modal: it lies over the app
 * area only, beside the docked editor (above a phone's sheet), so the
 * editor's controls stay reachable and each change repaints it live. A click
 * on the backdrop, the Close button or Escape (the editor handles the key)
 * hides it.
 */
export default function ThemeSampleDialog({ onClose, mobile = false }) {
  const [text, setText] = useState('Text in a field');
  return (
    <div
      className={`sc-theme-sample ${mobile ? 'sc-theme-sample-sheet' : ''} sc-modal-backdrop fixed top-0 left-0 z-[44] bg-black/50 flex items-center justify-center p-4`}
      data-testid="theme-sample-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-modal="false" aria-label="Sample dialog" data-testid="theme-sample-dialog" className="sc-modal-panel bg-os-modal shadow-lg border border-os-border max-w-md w-full max-h-full overflow-y-auto">
        <div className="p-4 border-b border-os-border">
          <p className="text-base font-medium text-os-text-primary">Sample dialog</p>
          <p className="text-xs text-os-text-muted">Not a real dialog: it shows the dialog colours of the theme you are editing.</p>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-sm text-os-text-secondary">Secondary text in a dialog, with <a href="#sample" onClick={(e) => e.preventDefault()} className="text-(--link)">a link</a>.</p>
          <Field label="A field" hint="a hint under the field">
            <TextInput value={text} onChange={(e) => setText(e.target.value)} data-testid="theme-sample-input" aria-label="Sample field" />
          </Field>
          <div role="menu" aria-label="Sample menu" data-testid="theme-sample-menu" className="sc-context-menu bg-os-card border border-os-border shadow-lg rounded-lg py-1.5 max-w-[240px]">
            <ContextMenuLabel label="A menu" />
            <ContextMenuItem label="Copy" action="copy" shortcut="C" onClick={() => {}} />
            <ContextMenuItem label="Disabled item" action="paste" disabled onClick={() => {}} />
            <ContextMenuDivider />
            <ContextMenuItem label="Delete" action="delete" danger onClick={() => {}} />
          </div>
        </div>
        <div className="p-4 border-t border-os-border">
          <ButtonRow>
            <Button variant="ghost" onClick={onClose} data-testid="theme-sample-close">Close</Button>
            <Button disabled data-testid="theme-sample-disabled">Disabled</Button>
            <Button variant="danger" data-testid="theme-sample-danger">Danger</Button>
            <Button data-testid="theme-sample-secondary">Secondary</Button>
            <Button variant="primary" data-testid="theme-sample-primary">Primary</Button>
          </ButtonRow>
        </div>
      </div>
    </div>
  );
}
