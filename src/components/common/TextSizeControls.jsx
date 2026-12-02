import { useRef, useState } from 'react';
import { Button, ButtonRow, Field, RangeInput } from './modals/settings/ui';
import { useReadingAids } from './ReadingAidsSurface';
import {
  INTERFACE_SCALES, INTERFACE_SCALE_MAX, INTERFACE_SCALE_MIN, INTERFACE_SCALE_STEP, TEXT_SCALES, TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP,
  applyAppReadingAids, saveReadingAids, snapInterfaceScale, snapTextScale,
} from '../../utils/readingAids';

const percent = (v) => `${Number.isInteger(v) ? v : v.toFixed(1)} %`;

/**
 * The two text sizes, each its own slider: Interface (menus, tabs, sidebars,
 * toolbars, buttons, dialogs, icons - the root rem, 80 to 150 %) and
 * Documents (the editor, the preview and the other reading text - chat,
 * descriptions, reports - with their code, 90 to 200 %). One moves its own
 * area only (src/utils/readingAids.js, src/index.css). Stored on this device
 * with the other reading aids - not part of a theme.
 *
 * One component, one source of truth (the reading aids' store, through
 * useReadingAids): Settings > Accessibility and the theme editor's Text
 * section both render it and follow each other. A slider is live while it
 * moves (one application per animation frame, straight onto <html>) and
 * stored when it is released or after a short pause.
 *
 * @param {boolean} [compact] - one column (the docked theme editor)
 * @param {string} [idPrefix] - distinct ids when two copies are on the page
 */
export default function TextSizeControls({ compact = false, idPrefix = 'ra' }) {
  const settings = useReadingAids();
  const [draft, setDraft] = useState(null);   // { key, value } while a slider moves
  const raf = useRef(0);
  const timer = useRef(0);
  const commit = (key, value) => { clearTimeout(timer.current); setDraft(null); saveReadingAids({ [key]: value }); };
  const preview = (key, value) => {
    setDraft({ key, value });
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; applyAppReadingAids({ ...settings, [key]: value }); });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(key, value), 400);
  };
  const valueOf = (key) => (draft && draft.key === key ? draft.value : settings[key]);
  const interfaceScale = valueOf('interfaceScale');
  const textScale = valueOf('textScale');
  return (
    <div className={compact ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-2'} data-testid={`${idPrefix}-text-sizes`}>
      <Field label="Interface size" hint="Menus, tabs, the sidebars and the rail, toolbars, buttons, dialogs and icons. Smaller fits more on the screen; documents keep their own size." htmlFor={`${idPrefix}-interface-scale`}>
        <RangeInput id={`${idPrefix}-interface-scale`} min={INTERFACE_SCALE_MIN} max={INTERFACE_SCALE_MAX} step={INTERFACE_SCALE_STEP} pageStep={25} value={Math.min(interfaceScale, INTERFACE_SCALE_MAX)} onChange={(v) => preview('interfaceScale', snapInterfaceScale(v))} onCommit={(v) => commit('interfaceScale', snapInterfaceScale(v))} format={() => percent(interfaceScale)} marks={INTERFACE_SCALES.map((v) => ({ value: v, label: v === 100 ? 'Default' : `${v} %` }))} testId={`${idPrefix}-interface-scale`} />
        {interfaceScale !== 100 && (
          <ButtonRow align="start" className="mt-1">
            <Button size="sm" variant="ghost" onClick={() => commit('interfaceScale', 100)} data-testid={`${idPrefix}-interface-scale-reset`}>Back to 100 %</Button>
          </ButtonRow>
        )}
      </Field>
      <Field label="Document text size" hint="The editor, the preview and the other reading text - chat, descriptions, reports - with their code and logs, in their own fonts. Separate from the desktop app's zoom (⌘+ / ⌘− / ⌘0), which scales the whole window; they multiply." htmlFor={`${idPrefix}-text-scale`}>
        <RangeInput id={`${idPrefix}-text-scale`} min={TEXT_SCALE_MIN} max={TEXT_SCALE_MAX} step={TEXT_SCALE_STEP} pageStep={25} value={textScale} onChange={(v) => preview('textScale', snapTextScale(v))} onCommit={(v) => commit('textScale', snapTextScale(v))} format={percent} marks={TEXT_SCALES.map((v) => ({ value: v, label: v === 100 ? 'Default' : `${v} %` }))} testId={`${idPrefix}-text-scale`} />
        {textScale !== 100 && (
          <ButtonRow align="start" className="mt-1">
            <Button size="sm" variant="ghost" onClick={() => commit('textScale', 100)} data-testid={`${idPrefix}-text-scale-reset`}>Back to 100 %</Button>
          </ButtonRow>
        )}
      </Field>
    </div>
  );
}
