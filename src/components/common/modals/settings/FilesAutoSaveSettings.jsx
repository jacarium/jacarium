import { useState } from 'react';
import { Button, ButtonRow, Collapsible, Field, Group, Note, NumberInput, Select } from './ui';
import {
  AUTO_SAVE_MODES, DEFAULT_FILES_AUTO_SAVE, DELAY_RANGE, LINES_RANGE,
  effectiveRule, resetFilesAutoSaveTiers, ruleLabel, setFilesAutoSave, useFilesAutoSave,
} from '../../../../utils/filesAutoSave';

/**
 * Settings > Editor > "Files: Auto save": when a file of the Files section is written (src/utils/filesAutoSave.js).
 * Documents are not concerned. The mode and its delay, and under Advanced the size tiers: a big file is saved
 * less often than the chosen mode says, never more often.
 *
 * A number is kept as typed while the field has the focus and clamped to its range when it is left (as the
 * Performance settings do), so half-typed values are never applied.
 */
function ClampedNumber({ id, value, range, onCommit, testId, disabled }) {
  const [draft, setDraft] = useState(null);
  return (
    <NumberInput
      id={id}
      value={draft ?? String(value)}
      min={range.min}
      max={range.max}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft != null) { onCommit(draft); setDraft(null); } }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      data-testid={testId}
    />
  );
}

export default function FilesAutoSaveSettings() {
  const settings = useFilesAutoSave();
  const [advanced, setAdvanced] = useState(false);
  const update = (patch) => setFilesAutoSave((s) => ({ ...s, ...patch }));
  const updateTier = (index, patch) => setFilesAutoSave((s) => ({ ...s, tiers: s.tiers.map((t, i) => (i === index ? { ...t, ...patch } : t)) }));
  const changed = JSON.stringify(settings.tiers) !== JSON.stringify(DEFAULT_FILES_AUTO_SAVE.tiers);
  const off = settings.mode === 'off';
  return (
    <Group title="Files: Auto save" testId="files-autosave-group">
      <Field label="Files: Auto save" htmlFor="files-autosave-mode" hint="When a file of the Files section is written to disk. Cmd/Ctrl+S always saves the file you are in; an unsaved file is marked with a dot on its tab and in the tree. Documents are saved as before." testId="files-autosave-mode-field">
        <Select id="files-autosave-mode" value={settings.mode} onChange={(e) => update({ mode: e.target.value })} data-testid="files-autosave-mode">
          {AUTO_SAVE_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </Select>
      </Field>
      {settings.mode === 'afterDelay' && (
        <Field label="Files: Auto save delay (ms)" htmlFor="files-autosave-delay" hint={`How long after the last keystroke the file is written (${DELAY_RANGE.min.toLocaleString()}-${DELAY_RANGE.max.toLocaleString()} ms).`} testId="files-autosave-delay-field">
          <ClampedNumber id="files-autosave-delay" value={settings.delay} range={DELAY_RANGE} onCommit={(v) => update({ delay: v })} testId="files-autosave-delay" />
        </Field>
      )}
      <Collapsible
        id="files-autosave-advanced" title="Advanced" open={advanced} onToggle={setAdvanced} testId="files-autosave-advanced"
        summary={changed ? 'by file size (changed)' : 'by file size'}
      >
        <Note testId="files-autosave-tiers-note">
          {off
            ? 'Auto save is off: files of every size are saved only when you ask (Cmd/Ctrl+S).'
            : 'A big file is saved less often, because every save writes the whole file. A rule here can only make saving less frequent than the mode above, never more.'}
        </Note>
        {settings.tiers.map((tier, i) => {
          const applied = effectiveRule(settings, tier.lines + 1);
          return (
            <div key={i} className="flex flex-wrap items-end gap-3" data-testid={`files-autosave-tier-${i}`}>
              <Field label={`Above (lines)`} htmlFor={`files-autosave-tier-lines-${i}`} className="w-36">
                <ClampedNumber id={`files-autosave-tier-lines-${i}`} value={tier.lines} range={LINES_RANGE} onCommit={(v) => updateTier(i, { lines: v })} testId={`files-autosave-tier-lines-${i}`} disabled={off} />
              </Field>
              <Field label="Auto save" htmlFor={`files-autosave-tier-mode-${i}`} className="w-48">
                <Select id={`files-autosave-tier-mode-${i}`} value={tier.mode} onChange={(e) => updateTier(i, { mode: e.target.value })} disabled={off} data-testid={`files-autosave-tier-mode-${i}`}>
                  {AUTO_SAVE_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </Select>
              </Field>
              {tier.mode === 'afterDelay' && (
                <Field label="Delay (ms)" htmlFor={`files-autosave-tier-delay-${i}`} className="w-32">
                  <ClampedNumber id={`files-autosave-tier-delay-${i}`} value={tier.delay} range={DELAY_RANGE} onCommit={(v) => updateTier(i, { delay: v })} testId={`files-autosave-tier-delay-${i}`} disabled={off} />
                </Field>
              )}
              <span className="pb-2 text-xs text-os-text-muted" data-testid={`files-autosave-tier-effect-${i}`}>{`saved: ${ruleLabel(applied)}`}</span>
            </div>
          );
        })}
        <ButtonRow align="start">
          <Button size="sm" onClick={() => resetFilesAutoSaveTiers()} disabled={!changed} data-testid="files-autosave-tiers-reset">Reset to defaults</Button>
        </ButtonRow>
      </Collapsible>
    </Group>
  );
}
