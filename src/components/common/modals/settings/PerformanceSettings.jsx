import { useEffect, useState } from 'react';
import { Button, ButtonRow, Collapsible, Field, Group, Note, NumberInput, Section, Segmented, Select, StatusLine, Toggle } from './ui';
import { usePerformanceSettings } from '../../../../hooks/usePerformanceSettings';
import {
  DEFAULT_PERFORMANCE, PERFORMANCE_FIELDS, PERFORMANCE_GROUPS, PREVIEW_SPEED_LABELS, clampField, previewSpeedOf, resetPerformance, savePerformance, setPreviewSpeed,
} from '../../../../utils/performanceSettings';
import { isDesktopApp } from '../../../../utils/platform';
import { apiFetch, getBackendUrl } from '../../../../utils/backendUrl';

/**
 * Settings > Performance. Two parts: the Documents editor and its preview on this device (DocumentsPerformance,
 * below), and how many CPU cores the backend's parallel work uses (Diagnostics > Log Collection: the Histogram and
 * the Log Viewer's large logs). The backend answers for its own machine - the desktop's computer, or the server in a
 * browser - through /api/settings/parallel (backend/parallel_settings.py): its cores, what Auto means there, the
 * stored choice, JACARIUM_WORKERS when it overrides, and whether this user may change it (on a server with accounts,
 * administrators only). A change applies to the next analysis or load.
 */
export default function PerformanceSettings() {
  return (
    <div className="space-y-6">
      <DocumentsPerformance />
      <ParallelProcessing />
    </div>
  );
}

const grouped = (n) => Number(n).toLocaleString('en-US');
const FIELD = Object.fromEntries(PERFORMANCE_FIELDS.map((f) => [f.id, f]));

/**
 * One of the numbers: typed freely, taken when the field is left or Enter is pressed - then it is what the
 * settings made of it (a value out of its range is brought to the nearest bound, so the field shows the bound).
 */
function PerformanceNumber({ field, value }) {
  const [draft, setDraft] = useState(null);   // what is being typed (null: the stored value shows)
  const commit = () => {
    if (draft === null) return;
    savePerformance({ [field.id]: clampField(field, draft) });
    setDraft(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NumberInput
        id={`performance-${field.id}`} data-testid={`performance-${field.id}`} className="w-36! max-w-full"
        value={draft === null ? String(value) : draft} min={field.min} max={field.max} step={field.step} inputMode="decimal"
        aria-describedby={`performance-${field.id}-hint`}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); } }}
      />
      <span className="text-xs text-os-text-secondary">{field.unit}</span>
    </div>
  );
}

function PerformanceField({ field, value }) {
  const changed = value !== field.def;
  const scope = field.applies === 'live' ? 'Applies at once.' : 'Applies to previews opened from now on.';
  return (
    <Field
      label={field.label} htmlFor={`performance-${field.id}`} testId={`performance-row-${field.id}`}
      hint={<span id={`performance-${field.id}-hint`}>{`${field.hint} Default ${grouped(field.def)}${changed ? ' (changed)' : ''}; ${grouped(field.min)} to ${grouped(field.max)}. ${scope}`}</span>}
    >
      <PerformanceNumber field={field} value={value} />
    </Field>
  );
}

/**
 * Settings > Performance, the Documents editor and its preview (src/utils/performanceSettings.js): three
 * things most people would ever change - how eagerly the side preview follows the typing, where "large document"
 * starts, whether a background thread reads large documents - and, folded away, the numbers behind them. Kept on
 * this device; every change is validated and in use at once.
 */
function DocumentsPerformance() {
  const settings = usePerformanceSettings();
  const [advanced, setAdvanced] = useState(false);
  const speed = previewSpeedOf(settings);
  const isDefault = Object.keys(DEFAULT_PERFORMANCE).every((key) => settings[key] === DEFAULT_PERFORMANCE[key]);
  const changedCount = PERFORMANCE_FIELDS.filter((f) => settings[f.id] !== f.def).length;
  return (
    <Section
      title="Documents and preview" testId="performance-documents"
      description="How the editor and its preview handle long documents on this device. The defaults suit most machines; these are kept on this device only."
    >
      <Field
        label="Preview update speed" testId="performance-row-speed"
        hint={speed === 'custom'
          ? 'Custom: the pace was set by hand under Advanced. Choose one of the three to replace it.'
          : 'How eagerly the side preview follows your typing. Responsive updates more often; Battery saver waits longer between updates and for longer pauses.'}
      >
        <Segmented
          testId="performance-preview-speed" value={speed} onChange={(id) => setPreviewSpeed(id)}
          options={Object.entries(PREVIEW_SPEED_LABELS).map(([id, label]) => ({ id, label }))}
        />
      </Field>
      <Toggle
        label="Live side preview while typing" checked={settings.liveSidePreview} onChange={(on) => savePerformance({ liveSidePreview: on })} testId="performance-live-side"
        hint="Off: the side preview updates only when you pause, whatever the document."
      />
      <PerformanceField field={FIELD.largeDocumentLines} value={settings.largeDocumentLines} />
      <Toggle
        label="Use a background thread for large documents" checked={settings.backgroundThread} onChange={(on) => savePerformance({ backgroundThread: on })} testId="performance-background-thread"
        hint="A long document is read on a background thread when its preview opens, so the window keeps answering. Off: it is read in the window itself, which holds still meanwhile. Applies to previews opened from now on."
      />
      <Collapsible
        id="performance-advanced" title="Advanced" open={advanced} onToggle={setAdvanced} testId="performance-advanced"
        summary={changedCount ? `${changedCount} changed` : 'the numbers behind these'}
      >
        {PERFORMANCE_GROUPS.map((group) => (
          <Group key={group.id} title={group.title}>
            {PERFORMANCE_FIELDS.filter((f) => f.group === group.id && f.id !== 'largeDocumentLines').map((field) => (
              <PerformanceField key={field.id} field={field} value={settings[field.id]} />
            ))}
          </Group>
        ))}
      </Collapsible>
      <ButtonRow align="start">
        <Button onClick={() => resetPerformance()} disabled={isDefault} data-testid="performance-reset">Reset to defaults</Button>
      </ButtonRow>
      {isDefault ? null : <Note testId="performance-changed">Some of these differ from the defaults. Reset to defaults puts all of them back.</Note>}
    </Section>
  );
}

function ParallelProcessing() {
  const [view, setView] = useState(null);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await apiFetch(`${await getBackendUrl()}/api/settings/parallel`);
        if (cancelled) return;
        if (r.ok) setView(await r.json());
        else setUnreachable(true);
      } catch {
        if (!cancelled) setUnreachable(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);
  if (!view) {
    return (
      <Section title="Diagnostics" testId="performance-section">
        {unreachable
          ? <Note testId="parallel-unavailable">The backend did not answer: the parallel processing setting shows when it is running.</Note>
          : <p className="text-xs text-os-text-secondary">Loading...</p>}
      </Section>
    );
  }
  const machine = isDesktopApp() ? 'This computer' : 'The server';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : (word.endsWith('s') ? 'es' : 's')}`;   // 1 core, 2 cores; 1 process, 2 processes
  async function choose(raw) {
    const workers = raw === 'auto' ? 'auto' : Number(raw);
    setSaving(true);
    setStatus(null);
    try {
      const r = await apiFetch(`${await getBackendUrl()}/api/settings/parallel`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workers }) });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        setView(body);
        setStatus({ ok: true, text: `Saved: the next analysis uses ${plural(body.effective, 'process')}.` });
      } else {
        setStatus({ ok: false, text: body.error || `Not saved (HTTP ${r.status})` });
      }
    } catch (e) {
      setStatus({ ok: false, text: `Not saved: ${e.message}` });
    } finally {
      setSaving(false);
    }
  }
  const options = [];
  for (let n = 1; n <= view.max; n += 1) options.push(n);
  if (typeof view.value === 'number' && view.value > view.max) options.push(view.value);   // stored on a larger machine: shown, used as the cores allow
  return (
    <Section title="Diagnostics" testId="performance-section">
      <Field
        label="Parallel processing"
        htmlFor="parallel-workers"
        hint="How many processes read large logs at once (Diagnostics: the Log Collection Histogram and the Log Viewer). More is faster on a machine with cores to spare; 1 reads in one process."
      >
        <Select id="parallel-workers" value={String(view.value)} onChange={(e) => choose(e.target.value)} disabled={!view.canChange || saving} data-testid="parallel-workers">
          <option value="auto">{`Auto (${plural(view.auto, 'process')})`}</option>
          {options.map((n) => <option key={n} value={String(n)}>{n === 1 ? '1 (off: one process)' : `${n} processes`}</option>)}
        </Select>
      </Field>
      <p className="text-xs text-os-text-secondary" data-testid="parallel-cores">
        {`${machine} has ${plural(view.cores, 'core')}; Auto uses ${view.auto}.`}
        {view.override != null ? ` Set to ${view.override} by JACARIUM_WORKERS in the backend's environment.` : ''}
        {view.override == null && view.reason ? ` ${view.reason[0].toUpperCase()}${view.reason.slice(1)}.` : ''}
      </p>
      <StatusLine status={status} testId="parallel-status" />
    </Section>
  );
}
