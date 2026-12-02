import { useThemeOptional } from '../../../../contexts/ThemeContext';
import { Button, ButtonRow, Section } from './ui';
import { openThemeEditor } from '../../../../utils/openThemeEditor';

/**
 * Settings > Theme: the way into the theme editor, and nothing else. Choosing a scheme (the built-in ones, the
 * palettes, the user's own themes), changing its colours, the text sizes, importing, exporting and deleting
 * themes all live in the editor docked beside the app (src/components/theme/ThemeEditorPanel.jsx), where every
 * choice shows on the real app at once. The button closes this dialog (`onOpenEditor`) and opens it. Nothing
 * here goes through Save Settings.
 */
export default function ThemeSettings({ onOpenEditor }) {
  // the editor needs the ThemeContext; rendered without the provider (a test) there is nothing to open
  const ctx = useThemeOptional();
  const open = () => { if (onOpenEditor) onOpenEditor(); openThemeEditor(); };
  return (
    <Section title="Theme" testId="theme-section">
      <p className="text-xs text-os-text-muted" data-testid="theme-opener-hint">Choose a colour scheme, change its colours and set the text sizes in the theme editor: it opens beside the app, so every choice shows on the real app as you make it.</p>
      {ctx && (
        <ButtonRow align="start">
          <Button variant="primary" onClick={open} data-testid="theme-customize-open">Open theme editor</Button>
        </ButtonRow>
      )}
    </Section>
  );
}
