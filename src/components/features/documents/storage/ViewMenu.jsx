import { ContextMenuItem, ContextSubmenu } from '../../../common/menus/ContextMenu';
import { desktopOnly } from '../../../../utils/platform';

/**
 * The "View" row of the Documents sidebar's menus and its submenu: which sections the sidebar shows.
 *
 *   Documents  the local database's documents (shown by default)
 *   Files      Markdown files in a folder (the desktop app); turning it on the first time asks for the folder
 *   Templates  the document templates (the "/" commands work whether the section is shown or not)
 *
 * Each row is a checked menu item (ContextMenuItem `checked`: role="menuitemcheckbox", the shared check mark):
 * checked means shown, and choosing it toggles the section and closes the menu (turning Files on the first time
 * opens the folder dialog). The last shown section cannot be unchecked - its row is disabled (one section
 * always stays). In a browser Files is disabled and says it needs the desktop app.
 *
 * The same submenu is in every section's menu, so it is in reach whichever sections are shown.
 *
 * @param {object} view  { documents, files, templates: boolean (shown), filesAvailable: boolean, toggle(section) }
 * @param {function} [onDone]  close the menu the row sits in
 */
export default function ViewMenu({ view, onDone }) {
  if (!view) return null;
  const shown = ['documents', 'files', 'templates'].filter((section) => view[section]);
  const last = (section) => shown.length === 1 && shown[0] === section;
  const row = (section, label, extra = {}) => (
    <ContextMenuItem
      key={section}
      checked={!!view[section]}
      label={label}
      disabled={last(section) || extra.disabled}
      title={extra.title}
      hint={extra.hint}
      onClick={() => { onDone?.(); view.toggle(section); }}
      testId={`view-menu-${section}`}
    />
  );
  return (
    <ContextSubmenu label="View" action="view" submenuLabel="View" testId="view-menu" submenuClassName="w-60 max-w-[calc(100vw-1.5rem)]">
      {row('documents', 'Documents')}
      {row('files', 'Files', view.filesAvailable ? {} : { disabled: true, title: desktopOnly('Markdown files in a folder'), hint: desktopOnly('Markdown files in a folder') })}
      {row('templates', 'Templates')}
    </ContextSubmenu>
  );
}
