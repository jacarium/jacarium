/**
 * Open the docked theme editor (src/components/theme/ThemeEditorPanel.jsx)
 * from anywhere: Settings > Theme's "Open theme editor" button closes the
 * dialog and calls this. The panel - the scheme gallery, the colours, the
 * text sizes - is mounted once, beside the app, and listens for the event.
 */
export const THEME_EDITOR_EVENT = 'openThemeEditor';

export function openThemeEditor() {
  if (typeof window === 'undefined') return;
  const EventCtor = window.CustomEvent || CustomEvent;
  window.dispatchEvent(new EventCtor(THEME_EDITOR_EVENT));
}
