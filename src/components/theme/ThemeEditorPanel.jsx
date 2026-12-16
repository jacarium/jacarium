import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useThemeOptional, isCustomScheme } from '../../contexts/ThemeContext';
import { useMobile } from '../../contexts/MobileContext';
import { Button, ButtonRow, Collapsible, Note } from '../common/modals/settings/ui';
import SchemeGallery from './SchemeGallery';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import BaseModal from '../common/modals/BaseModal';
import ConfirmationModal from '../common/modals/ConfirmationModal';
import ImportJsonModal from '../common/ImportJsonModal';
import ExportJsonModal from '../common/ExportJsonModal';
import CustomThemeEditor from '../common/modals/settings/CustomThemeEditor';
import ThemeSampleDialog from './ThemeSampleDialog';
import TextSizeControls from '../common/TextSizeControls';
import { THEME_EDITOR_EVENT } from '../../utils/openThemeEditor';
import {
  MAX_THEME_FILE_BYTES, loadCustomThemes, newThemeId, normalizeThemeName, planThemeImport, readThemeImport, schemeThemeId, themeFileName, themeFileObject, themeSchemeId, uniqueThemeName, validateCustomTheme,
} from '../../utils/customThemes';
import { schemeStarter, starterForScheme, themeFromStarter } from '../../utils/themeStarters';

const systemPrefersDark = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches;
const resolvedScheme = (scheme) => (scheme !== 'auto' ? scheme : (systemPrefersDark() ? 'dark' : 'light'));

/**
 * The model the editor starts from for a scheme: one of the user's themes as it is saved (kind 'custom'), or a
 * copy of the built-in scheme's / the palette's template named "<scheme> (custom)" (kind 'starter').
 */
function sourceFor(scheme, customThemes) {
  if (isCustomScheme(scheme)) {
    const t = customThemes.find((c) => c.id === schemeThemeId(scheme));
    return t ? { kind: 'custom', theme: { ...t, colors: { ...t.colors }, fills: { ...t.fills } } } : null;
  }
  const starter = schemeStarter(scheme) || starterForScheme(resolvedScheme(scheme));
  return starter ? { kind: 'starter', theme: themeFromStarter(starter, customThemes, `${starter.name} (custom)`) } : null;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** The panel's sections and whether each is unfolded when nothing is remembered (this device remembers the rest). */
const SECTIONS = { themes: true, colours: true, text: true };

/**
 * The theme editor, docked beside the app - everything about the app's look
 * in one place, in three sections that fold (the choice is remembered on
 * this device):
 *   Themes   the scheme gallery (the built-in schemes, the palettes, the
 *            user's themes): a click or the arrow keys apply a scheme to the
 *            app at once and for good, exactly as choosing one always did -
 *            no Save involved - and it becomes what Colours edits. Import,
 *            export and delete of the user's themes are here too.
 *   Colours  the scheme on screen as an editable theme (name, base, the
 *            colours in their groups, the rail's fill, the logo with a
 *            seasonal decoration to try), Reset and the sample dialog.
 *   Text     the Interface and Documents text sizes (this device's).
 * Choosing another scheme while the colours have unsaved changes asks first:
 * save them, discard them, or keep editing - the same question as on close.
 *
 * It is a panel at the window's right edge - no dialog, no dimming:
 * the real app stays visible and usable next to it and every change shows on
 * it at once, through the same path a saved theme takes (the ThemeContext's
 * preview theme: the custom tokens on the root element), so what is on screen
 * is exactly what Save stores. On a phone it is a sheet over the lower half
 * of the screen (the shared .sc-mobile-sheet), the app live above it.
 *
 * Opened by openThemeEditor() (Settings > Theme > Open theme editor, which
 * closes the Settings dialog first). The footer is always in view: Cancel (every
 * live change is undone - the theme in effect is the one from before),
 * Save as new theme for a built-in scheme or a palette, Save theme and Save
 * as new for one of the user's themes. "Sample dialog" shows a dialog with
 * buttons in every state, a field and a menu over the app, to judge those
 * colours; the panel stays beside it. Closing with unsaved changes (the
 * close button, Escape, Cancel is the explicit discard) asks: save, discard
 * or keep editing - never half-applied colours left behind. The preview is
 * in memory only, so a reload mid-edit shows the saved theme.
 *
 * While it is docked the app's root gives it room
 * (html[data-theme-editor="docked"] in src/index.css).
 */
export default function ThemeEditorPanel() {
  const ctx = useThemeOptional();
  const { isMobile } = useMobile();
  const [open, setOpen] = useState(false);
  const theme = ctx ? ctx.theme : 'auto';
  const setTheme = ctx ? ctx.setTheme : null;
  const customThemes = ctx ? ctx.customThemes : [];
  const selectedCustom = isCustomScheme(theme) ? customThemes.find((t) => t.id === schemeThemeId(theme)) || null : null;
  // the draft follows the scheme on screen (and, for a theme of the user's, its last save)
  const key = `${open}|${theme}|${selectedCustom ? selectedCustom.updatedAt : ''}`;
  const [seen, setSeen] = useState(null);
  const [source, setSource] = useState(null);
  const [draft, setDraft] = useState(null);
  if (ctx && open && key !== seen) {
    const s = sourceFor(theme, customThemes);
    setSeen(key);
    setSource(s);
    setDraft(s ? s.theme : null);
  }
  const dirty = open && !!(source && draft) && !same(draft, source.theme);
  // the unsaved-changes question: null, { to: 'close' } or { to: 'scheme', id } (what was asked for)
  const [pending, setPending] = useState(null);
  const leaving = pending !== null;
  const [sections, setSections] = useLocalStorage('themeEditorSections', SECTIONS);
  const unfolded = (id) => (sections && typeof sections[id] === 'boolean' ? sections[id] : SECTIONS[id]);
  const fold = (id) => (next) => setSections((prev) => ({ ...SECTIONS, ...(prev || {}), [id]: next }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [sample, setSample] = useState(false);
  const [notice, setNotice] = useState(null);
  const panelRef = useRef(null);
  const openerRef = useRef(null);

  // an import of the database (Settings > General) changed the stored themes: the gallery reads them again
  const replaceCustomThemes = ctx ? ctx.replaceCustomThemes : null;
  useEffect(() => {
    if (!replaceCustomThemes) return undefined;
    const reload = () => replaceCustomThemes(loadCustomThemes());
    window.addEventListener('jacarium-custom-themes-changed', reload);
    return () => window.removeEventListener('jacarium-custom-themes-changed', reload);
  }, [replaceCustomThemes]);

  // open on the event; the focus moves into the panel and goes back where it was on close
  useEffect(() => {
    const onOpen = () => { openerRef.current = document.activeElement; setNotice(null); setSample(false); setOpen(true); };
    window.addEventListener(THEME_EDITOR_EVENT, onOpen);
    return () => window.removeEventListener(THEME_EDITOR_EVENT, onOpen);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    // (not when the focus is inside the panel by then: a field clicked or typed in within that frame keeps it)
    const raf = window.requestAnimationFrame(() => { const panel = panelRef.current; if (panel && !panel.contains(document.activeElement)) panel.focus(); });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);
  // docked: the app's full-width containers make room; a phone's sheet covers the lower half instead
  useEffect(() => {
    const root = document.documentElement;
    if (!open) { root.removeAttribute('data-theme-editor'); return undefined; }
    root.setAttribute('data-theme-editor', isMobile ? 'sheet' : 'docked');
    window.dispatchEvent(new Event('resize'));   // layouts that measure the window (the editor, the canvases) re-measure
    return () => { root.removeAttribute('data-theme-editor'); window.dispatchEvent(new Event('resize')); };
  }, [open, isMobile]);

  // a changed draft previews on the whole app; an unchanged one lets the scheme itself paint
  const setPreviewTheme = ctx ? ctx.setPreviewTheme : null;
  useEffect(() => {
    if (!setPreviewTheme) return undefined;
    if (!dirty) { setPreviewTheme(null); return undefined; }
    const v = validateCustomTheme(draft);
    if (v.ok) setPreviewTheme(v.theme);   // an incomplete colour keeps the last valid preview
    return undefined;
  }, [draft, dirty, setPreviewTheme]);

  const close = useCallback(() => {
    if (setPreviewTheme) setPreviewTheme(null);
    setOpen(false); setPending(null); setSample(false); setSeen(null);
    const opener = openerRef.current;
    if (opener && opener.isConnected && typeof opener.focus === 'function') { try { opener.focus(); } catch { /* gone */ } }
  }, [setPreviewTheme]);
  const requestClose = useCallback(() => { if (dirty) setPending({ to: 'close' }); else close(); }, [dirty, close]);

  // Escape: the sample dialog first, then the panel (with the question when there are changes); never while
  // another dialog is open (it handles its own Escape) or a popup inside the panel took the key
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (leaving || confirmDelete || importOpen || exportOpen) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const inPanel = panelRef.current && panelRef.current.contains(e.target);
      if (!inPanel && e.target !== document.body && !(e.target instanceof HTMLElement && e.target.closest('[data-testid="theme-sample-dialog"]'))) return;
      e.preventDefault();
      if (sample) { setSample(false); return; }
      requestClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, leaving, confirmDelete, importOpen, exportOpen, sample, requestClose]);

  if (!ctx || !open) return null;

  const nameError = draft && !normalizeThemeName(draft.name) ? 'A name of 1 to 60 characters' : (draft && customThemes.some((t) => t.id !== draft.id && t.name.toLowerCase() === normalizeThemeName(draft.name)?.toLowerCase()) ? 'Another theme has this name' : '');
  const isCustomSource = source?.kind === 'custom';
  const store = (candidate) => {
    const stored = ctx.saveCustomTheme(candidate);
    if (!stored) { setNotice({ tone: 'danger', text: 'The theme could not be saved: a colour or the rail fill is not complete.' }); return null; }
    return stored;
  };
  // Save: one of the user's themes is saved in place; a built-in scheme or a palette becomes a new theme, chosen
  const save = () => {
    if (!draft || nameError) return null;
    const now = new Date().toISOString();
    const stored = isCustomSource ? store({ ...draft, updatedAt: now }) : store({ ...draft, id: newThemeId(), createdAt: now, updatedAt: now });
    if (stored) { if (!isCustomSource) setTheme(themeSchemeId(stored)); setNotice({ tone: 'success', text: isCustomSource ? `Saved "${stored.name}".` : `Saved "${stored.name}" as a theme of yours; it is the theme in use now.` }); }
    return stored;
  };
  // Save as new: the draft under its own id (a clashing name gets "(copy)"), the original untouched
  const saveAsNew = () => {
    if (!draft || !normalizeThemeName(draft.name)) return;
    const now = new Date().toISOString();
    const stored = store({ ...draft, id: newThemeId(), name: uniqueThemeName(draft.name, customThemes, 'copy'), createdAt: now, updatedAt: now });
    if (stored) { setTheme(themeSchemeId(stored)); setNotice({ tone: 'success', text: `Saved "${stored.name}" as a new theme; it is the theme in use now.` }); }
  };
  const canSave = !!draft && !nameError && !(isCustomSource && !dirty);
  const saveLabel = isCustomSource ? 'Save theme' : 'Save as new theme';
  // Choosing a scheme in the gallery: applied to the app at once and remembered (ThemeContext), as it always
  // was - nothing to save. With unsaved colour changes it asks first; the answer goes through `proceed`.
  const selectScheme = (id) => {
    if (id === theme) return;
    if (dirty) { setPending({ to: 'scheme', id }); return; }
    setNotice(null);
    setTheme(id);
  };
  const switching = pending && pending.to === 'scheme' ? pending.id : null;
  // after the question: close the panel, or switch to the scheme that was chosen (the draft follows the scheme)
  const proceed = () => {
    if (switching === null) { close(); return; }
    if (setPreviewTheme) setPreviewTheme(null);
    setPending(null);
    setTheme(switching);
  };
  const reset = () => { if (source) setDraft(source.theme); };
  const remove = () => { if (selectedCustom) ctx.deleteCustomTheme(selectedCustom.id); setConfirmDelete(false); };
  const exportTheme = (() => { if (!draft) return null; const v = validateCustomTheme(draft); return v.ok ? v.theme : (source ? source.theme : null); })();
  const parseThemes = (text) => {
    if (text.length > MAX_THEME_FILE_BYTES) throw new Error(`the input is larger than ${Math.round(MAX_THEME_FILE_BYTES / 1024)} KB (a theme file is a few KB)`);
    return readThemeImport(JSON.parse(text));
  };
  const validateThemes = (r) => (r.errors.length ? `Not imported: ${r.errors.join('; ')}` : (r.themes.length ? true : 'No theme in the input'));
  const dryRunThemes = (r) => {
    const plan = planThemeImport(r.themes, customThemes);
    const n = plan.filter((p) => !p.skipped).length;
    return { lines: [`${n} theme${n === 1 ? '' : 's'} would be added`, ...plan.map((p) => (p.skipped ? `"${p.name}" would be skipped: ${p.skipped}` : `"${p.finalName}" would be added${p.renamed ? ` (renamed: "${p.name}" exists)` : ''}`))], errors: [] };
  };
  const importThemes = (r) => {
    const plan = planThemeImport(r.themes, customThemes);
    let first = null;
    const added = [];
    r.themes.forEach((t, i) => {
      const p = plan[i];
      if (!p || p.skipped) return;
      const stored = ctx.saveCustomTheme({ ...t, id: newThemeId(), name: p.finalName });
      if (stored) { added.push(stored.name); if (!first) first = stored; }
    });
    if (first) setTheme(themeSchemeId(first));
    setNotice(added.length ? { tone: 'success', text: `Imported ${added.map((n) => `"${n}"`).join(', ')}${first ? ` and applied "${first.name}"` : ''}.` } : { tone: 'danger', text: 'Nothing imported: the list of custom themes is full.' });
  };

  const shell = isMobile
    ? 'sc-mobile-sheet sc-theme-editor fixed left-0 right-0 z-[45] bg-os-card border-t border-os-border rounded-t-lg flex flex-col h-[50vh] max-h-[50vh]'
    : 'sc-theme-editor fixed top-0 right-0 bottom-0 z-[45] bg-os-card border-l border-os-border shadow-lg flex flex-col';
  return (
    <>
      <aside
        ref={panelRef}
        role="complementary"
        aria-label="Theme editor"
        tabIndex={-1}
        data-testid="theme-editor-panel"
        data-layout={isMobile ? 'sheet' : 'docked'}
        className={`${shell} focus:outline-hidden`}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-os-border shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-medium text-os-text-primary">Theme editor</p>
            <p className="text-xs text-os-text-muted truncate">Schemes, colours and text sizes - every choice shows on the app at once</p>
          </div>
          <Button variant="ghost" size="sm" onClick={requestClose} aria-label="Close the theme editor" data-testid="theme-editor-close"><X size={16} aria-hidden="true" /></Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3" data-testid="theme-editor-body">
          {notice && <Note tone={notice.tone} testId="custom-theme-notice">{notice.text}</Note>}
          {/* Themes: choosing a scheme applies it to the app at once (no Save: the footer's buttons are for the
              colours); the files and the removal of the user's themes are with the list they change */}
          <Collapsible id="theme-editor-themes" title="Themes" open={unfolded('themes')} onToggle={fold('themes')} summary={draft && source ? source.theme.name.replace(/ \(custom\)$/, '') : null} testId="theme-editor-themes">
            <p className="text-xs text-os-text-muted">Click a scheme to use it at once. The arrow keys move between them. Auto follows the system. Your themes are the ones you saved or imported.</p>
            <SchemeGallery theme={theme} customThemes={customThemes} onSelect={selectScheme} systemDark={systemPrefersDark()} compact />
            <ButtonRow align="start">
              <Button size="sm" onClick={() => { setNotice(null); setImportOpen(true); }} disabled={dirty} data-testid="custom-theme-import" title={dirty ? 'save or reset your changes first' : 'a theme file, pasted or chosen'}>Import JSON</Button>
              <Button size="sm" onClick={() => { setNotice(null); setExportOpen(true); }} disabled={!exportTheme} data-testid="custom-theme-export" title="the theme as shown, as JSON to copy or download">Export JSON</Button>
              {isCustomSource && <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)} data-testid="custom-theme-delete" title="remove the chosen theme of yours from this device">Delete</Button>}
            </ButtonRow>
          </Collapsible>
          {/* Text: the interface's and the documents' size, live on the app beside the panel like the colours. They
              are this device's (with the reading aids, as in Settings > Accessibility: the same component and
              store), not part of the theme: they apply as they move, and Cancel / Save do not touch them. */}
          <Collapsible id="theme-editor-colours" title="Colours" open={unfolded('colours')} onToggle={fold('colours')} summary={dirty ? 'unsaved changes' : null} testId="theme-editor-colours">
            <p className="text-xs text-os-text-muted">{isCustomSource ? 'The chosen theme of yours' : 'The chosen scheme, as a theme of your own'}: changes show on the app at once. Keep them with the buttons at the bottom.</p>
            <ButtonRow align="start">
              <Button size="sm" onClick={() => setSample((v) => !v)} aria-pressed={sample} data-testid="theme-editor-sample-toggle" title="a dialog with buttons, a field and a menu, over the app">{sample ? 'Hide sample dialog' : 'Show sample dialog'}</Button>
              <Button size="sm" onClick={reset} disabled={!dirty} data-testid="custom-theme-reset" title="back to the scheme's own values">Reset</Button>
            </ButtonRow>
            {draft && (
              <div data-testid="theme-customize">
                <CustomThemeEditor theme={draft} onChange={(next) => { setNotice(null); setDraft(next); }} nameError={nameError} compact />
              </div>
            )}
          </Collapsible>
          <Collapsible id="theme-editor-text-section" title="Text" open={unfolded('text')} onToggle={fold('text')} testId="theme-editor-text">
            <p className="text-xs text-os-text-muted">The sizes of this device, not of the theme: they apply as you move them (also under Settings &gt; Accessibility).</p>
            <TextSizeControls compact idPrefix="te" />
          </Collapsible>
        </div>
        <div className="shrink-0 px-4 py-3 border-t border-os-border bg-os-card flex flex-wrap items-center justify-end gap-2" data-testid="theme-editor-footer">
          <Button variant="ghost" onClick={close} data-testid="theme-editor-cancel" title={dirty ? 'undo the unsaved colour changes and close (the chosen scheme stays)' : 'close the theme editor'}>{dirty ? 'Cancel' : 'Close'}</Button>
          {isCustomSource && <Button onClick={saveAsNew} disabled={!draft || !normalizeThemeName(draft.name)} data-testid="custom-theme-save-as-new" title="a new theme with these values; this one stays as it is">Save as new</Button>}
          <Button variant="primary" onClick={save} disabled={!canSave} data-testid="custom-theme-save" title={nameError || undefined}>{saveLabel}</Button>
        </div>
      </aside>
      {sample && <ThemeSampleDialog onClose={() => setSample(false)} mobile={isMobile} />}
      <BaseModal isOpen={leaving} onClose={() => setPending(null)} trapFocus ariaLabel="Unsaved theme changes" testId="theme-editor-leave" className="max-w-md w-full">
        <div className="p-5 space-y-3" data-leave-for={switching === null ? 'close' : 'scheme'}>
          <p className="text-base font-medium text-os-text-primary">Save your changes to the theme?</p>
          <p className="ra-reading ra-reading-sm text-sm text-os-text-secondary">The colours on screen are not saved. {canSave ? `${saveLabel} keeps them; ` : (nameError ? `They cannot be saved yet (${nameError.toLowerCase()}); ` : '')}{switching === null ? 'Discard puts the app back to the theme it had.' : 'Discard drops them. Either way the scheme you chose is applied next.'}</p>
          <ButtonRow>
            <Button variant="ghost" onClick={() => setPending(null)} data-testid="theme-editor-leave-keep">Keep editing</Button>
            <Button variant="danger" onClick={proceed} data-testid="theme-editor-leave-discard">{switching === null ? 'Discard' : 'Discard and switch'}</Button>
            <Button variant="primary" disabled={!canSave} onClick={() => { if (save()) proceed(); else setPending(null); }} data-testid="theme-editor-leave-save">{switching === null ? saveLabel : `${saveLabel} and switch`}</Button>
          </ButtonRow>
        </div>
      </BaseModal>
      <ConfirmationModal
        isOpen={confirmDelete}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
        title="Delete this theme?"
        message={selectedCustom ? `"${selectedCustom.name}" is removed from this device; the colour scheme goes back to Auto. An exported copy is not affected.` : ''}
        type="danger"
        confirmLabel="Delete"
      />
      {exportTheme && (
        <ExportJsonModal
          isOpen={exportOpen}
          onClose={() => setExportOpen(false)}
          title="Export Theme"
          description={`"${exportTheme.name}" as a theme file: copy it to paste into another Jacarium's Import JSON, or download it as ${themeFileName(exportTheme)}.`}
          text={JSON.stringify(themeFileObject(exportTheme), null, 2)}
          filename={themeFileName(exportTheme)}
          testId="export-theme-modal"
        />
      )}
      <ImportJsonModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Theme"
        description={`Upload a theme file (.jacarium-theme.json, as Export JSON writes it) or paste its JSON. Several themes can come as an array. The file is checked (at most ${Math.round(MAX_THEME_FILE_BYTES / 1024)} KB) and added to your themes.`}
        importLabel="Import Theme"
        placeholder='{ "format": "jacarium-theme", "formatVersion": 1, "theme": { ... } }'
        parse={parseThemes}
        validateFn={validateThemes}
        onDryRun={(r) => dryRunThemes(r)}
        onValidated={(r) => importThemes(r)}
        accept=".json,application/json"
        testId="import-theme-modal"
      />
    </>
  );
}
