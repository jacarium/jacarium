/**
 * Settings > Audit (administrators): the server's account audit log -
 * sign-ins and failed attempts, password changes, resets and host-side
 * recoveries, user administration, sessions and devices ended, settings
 * saved, and every "delete all data on the server" (backend/accounts.py
 * audit(), /data/accounts-audit.log). Never a secret.
 *
 * The page answers "who signed in from where, when, and is anything
 * unusual": a summary of the last 24 hours and 7 days, then the events
 * grouped - every repeat of the same event (the same account, device and
 * address) is one row with its count and its first and last time, and
 * opens to the single times. Failures, refusals, deletions and an account
 * used from a new address or by a new device (a linked desktop is told
 * apart by its device token's reference, device_id) are marked; the routine
 * server tickets are quiet. The server groups, filters and pages the whole
 * log (backend/audit_view.py), so a count is true beyond the page shown; a
 * server older than that sends its last lines only, which are then grouped
 * here (src/utils/auditGroups.js) under a note that says so.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { admin } from '../../../../utils/auth';
import { CATEGORY_FILTERS, RANGES, SEVERITY_TONE, describe, eventsFromEntries, labelOf, overviewFromEntries, shortDevice, toCsv } from '../../../../utils/auditGroups';
import { downloadBlob, dateStamp } from '../../../../utils/exportHelpers';
import { Badge, Button, EmptyState, IconButton, Note, SearchInput, Section, Segmented, Select, StatusLine } from './ui';

const PAGE = 50;
const LEGACY_LINES = 2000;   // the most an older server sends
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Times are shown in the reader's time zone, with the very offset the server grouped the days by.
const zoneOffset = () => -new Date().getTimezoneOffset();
const wall = (ts, tz) => new Date((ts + tz * 60) * 1000).toISOString();   // 'YYYY-MM-DDTHH:MM:SS.000Z', read as wall time
const clock = (ts, tz, seconds = true) => wall(ts, tz).slice(11, seconds ? 19 : 16);
const dayKey = (ts, tz) => wall(ts, tz).slice(0, 10);
const shortDay = (key) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
function dayTitle(key, now, tz) {
  if (key === dayKey(now, tz)) return 'Today';
  if (key === dayKey(now - 86400, tz)) return 'Yesterday';
  const date = new Date(`${key}T00:00:00Z`);
  return `${WEEKDAYS[date.getUTCDay()]} ${shortDay(key)} ${key.slice(0, 4)}`;
}
const stamp = (ts, tz) => `${dayKey(ts, tz)} ${clock(ts, tz)}`;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** When a group happened: one time, or its first and last. */
function whenOf(g, byDay, tz) {
  if (byDay) return g.count === 1 ? clock(g.lastTs, tz) : `${clock(g.firstTs, tz, false)} - ${clock(g.lastTs, tz, false)}`;
  if (g.count === 1) return `${shortDay(dayKey(g.lastTs, tz))} ${clock(g.lastTs, tz, false)}`;
  const [first, last] = [dayKey(g.firstTs, tz), dayKey(g.lastTs, tz)];
  return first === last ? `${shortDay(last)} ${clock(g.firstTs, tz, false)} - ${clock(g.lastTs, tz, false)}` : `${shortDay(first)} - ${shortDay(last)} ${clock(g.lastTs, tz, false)}`;
}

function Tile({ value, label, detail, tone = 'neutral', testId, children }) {
  return (
    <Note tone={tone} icon={null} testId={testId}>
      <p className="text-base font-semibold leading-5 tabular-nums">{value}</p>
      <p className="text-xs">{label}</p>
      {detail && <p className="text-2xs opacity-80">{detail}</p>}
      {children}
    </Note>
  );
}

function GroupRow({ group, byDay, tz, open, onToggle }) {
  const id = useId();
  const f = group.fields || {};
  const what = describe(f);
  const label = labelOf(group.action);
  const many = group.count > 1;
  const Chevron = open ? ChevronDown : ChevronRight;
  const hidden = group.count - group.times.length;
  return (
    <li className="py-1.5 text-xs text-os-text-primary" data-testid="audit-group" data-action={group.action} data-count={group.count} data-severity={group.severity}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`font-mono tabular-nums text-os-text-secondary whitespace-nowrap shrink-0 ${byDay ? 'w-28' : 'w-44'}`} data-testid="audit-group-when" title={many ? `First ${stamp(group.firstTs, tz)}, last ${stamp(group.lastTs, tz)}` : stamp(group.lastTs, tz)}>{whenOf(group, byDay, tz)}</span>
        <Badge tone={SEVERITY_TONE[group.severity] || 'neutral'}>{label}</Badge>
        {what && <span className="min-w-0 break-words" title={f.device_id ? `Device ${f.device_id}` : undefined}>{what}</span>}
        {f.ip && <span className="text-os-text-secondary whitespace-nowrap">from <span className="font-mono">{f.ip}</span></span>}
        {group.newAddress && <Badge tone="amber" title="The first time this account was used from this address">New address</Badge>}
        {group.newDevice && <Badge tone="amber" title="The first time this account was used by this device">New device</Badge>}
        {group.revokedDevice && <Badge tone="red" title="This device was revoked before: it should not have been accepted">Revoked device</Badge>}
        {many && (
          <IconButton className="ml-auto shrink-0 gap-1 text-xs tabular-nums" aria-expanded={open} aria-controls={id} onClick={onToggle} data-testid="audit-group-toggle"
            label={`${label}${what ? `, ${what}` : ''}${f.ip ? ` from ${f.ip}` : ''}: ${group.count} times. ${open ? 'Hide' : 'Show'} each time`}>
            <span aria-hidden="true">{group.count.toLocaleString('en-US')}x</span>
            <Chevron size={14} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {many && open && (
        <div id={id} className="mt-1 pl-3 border-l border-os-divider text-os-text-secondary" data-testid="audit-group-times">
          <ul className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono tabular-nums" aria-label={`The ${group.times.length} ${hidden > 0 ? 'latest ' : ''}times`}>
            {group.times.map((ts, i) => <li key={`${ts}-${i}`} className="whitespace-nowrap">{byDay ? clock(ts, tz) : stamp(ts, tz)}</li>)}
          </ul>
          {hidden > 0 && <p className="mt-1 text-os-text-muted">and {plural(hidden, 'earlier time')} (the export has them all)</p>}
          {f.device_id && <p className="mt-1 text-os-text-muted">Device <span className="font-mono">{shortDevice(f.device_id)}</span> (the same reference in its linking, its tickets and its revoking)</p>}
          {f.identity && <p className="mt-1 text-os-text-muted">Account identity on the central server <span className="font-mono break-all">{f.identity}</span></p>}
        </div>
      )}
    </li>
  );
}

export default function AuditSettings({ server = null }) {
  const [range, setRange] = useState('7d');
  const [category, setCategory] = useState('all');
  const [user, setUser] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [by, setBy] = useState('day');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [open, setOpen] = useState(() => new Set());
  const [exportStatus, setExportStatus] = useState(null);
  const legacyEntries = useRef(null);
  const request = useRef(0);
  const [tz] = useState(zoneOffset);

  // the search box asks the server once the typing pauses
  useEffect(() => {
    const timer = setTimeout(() => { setQ(search.trim()); setOffset(0); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filters = useCallback((now = Math.floor(Date.now() / 1000)) => {
    const chosen = CATEGORY_FILTERS.find((c) => c.id === category) || CATEGORY_FILTERS[0];
    const seconds = (RANGES.find((r) => r.id === range) || {}).seconds;
    return { since: seconds ? now - seconds : null, category: chosen.category || '', attention: chosen.attention ? 1 : '', user, q, by, tz };
  }, [range, category, user, q, by, tz]);

  const load = useCallback(async ({ fresh = false } = {}) => {
    const mine = ++request.current;
    setBusy(true);
    setError('');
    try {
      const flt = filters();
      let answer = null;
      if (fresh) legacyEntries.current = null;
      if (!legacyEntries.current) {
        answer = await admin.auditView('groups', { ...flt, offset, limit: PAGE });
        if (answer?.view !== 'groups') {
          // a server older than the grouped view: its last lines, grouped here
          const flat = Array.isArray(answer?.entries) && answer.entries.length < PAGE ? answer : await admin.audit(LEGACY_LINES);
          legacyEntries.current = flat.entries || [];
        }
      }
      if (legacyEntries.current) answer = overviewFromEntries(legacyEntries.current, flt, { offset, limit: PAGE });
      if (mine !== request.current) return;
      setLegacy(!!legacyEntries.current);
      setData(answer);
      if (answer.offset !== offset) setOffset(answer.offset);
    } catch (err) {
      if (mine !== request.current) return;
      setError(err.message);
      setData((d) => d || { groups: [], totalGroups: 0, totalEvents: 0, users: [], summary: null, log: { events: 0 } });
    } finally {
      if (mine === request.current) setBusy(false);
    }
  }, [filters, offset]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const change = (setter) => (value) => { setter(value); setOffset(0); setOpen(new Set()); setExportStatus(null); };
  const page = (next) => { setOffset(next); setOpen(new Set()); };

  async function exportAs(kind) {
    setExportStatus(null);
    try {
      const flt = filters();
      const answer = legacyEntries.current ? eventsFromEntries(legacyEntries.current, flt) : await admin.auditView('events', { ...flt, limit: 20000 });
      const rows = answer.entries || [];
      const name = `jacarium-audit-${dateStamp()}.${kind}`;
      const blob = kind === 'csv'
        ? new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
        : new Blob([JSON.stringify({ exported: new Date().toISOString(), server: server || null, filters: flt, total: answer.total, truncated: !!answer.truncated, events: rows }, null, 2)], { type: 'application/json' });
      downloadBlob(blob, name);
      setExportStatus({ ok: true, text: `${plural(rows.length, 'event')} written to ${name}${answer.truncated ? ` (the newest of ${answer.total.toLocaleString('en-US')}: narrow the filters for the rest)` : ''}.` });
    } catch (err) {
      setExportStatus({ ok: false, text: err.message });
    }
  }

  const groups = data?.groups || [];
  const summary = data?.summary;
  const now = data?.now || 0;   // the server's clock: what "Today" is measured from
  const byDay = (data?.by || by) === 'day';
  const filtered = range !== 'all' || category !== 'all' || !!user || !!q;
  const users = data?.users || [];
  const toggle = (key) => setOpen((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const reset = () => { setRange('all'); setCategory('all'); setUser(''); setSearch(''); setQ(''); setOffset(0); };

  // the rows of the page, under their day
  const sections = [];
  groups.forEach((g, i) => {
    const title = byDay ? g.day : '';
    if (!sections.length || sections[sections.length - 1].key !== title) sections.push({ key: title, rows: [] });
    sections[sections.length - 1].rows.push({ g, key: `${offset + i}` });
  });

  return (
    <Section title={server ? `Audit log of ${server}` : 'Audit log'} testId="audit-settings"
      description="Who signed in, from where and when; failed and refused attempts; password, account, session, device and settings changes; data deletions. Repeats of the same event are one row with a count. The file is /data/accounts-audit.log on the server."
      actions={<Button onClick={() => load({ fresh: true })} disabled={busy}>Refresh</Button>}>
      <StatusLine status={error ? { ok: false, text: error } : null} />
      {data === null ? (
        <p className="text-xs text-os-text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading...</p>
      ) : (
        <>
          {legacy && (
            <Note tone="info" testId="audit-legacy-note">
              This server is older than the grouped audit view: it sent its last {plural(data.log?.events || 0, 'event')} (at most {LEGACY_LINES.toLocaleString('en-US')}), and the counts, the first times and the &quot;new&quot; marks below cover those only. Update the server for the whole log.
            </Note>
          )}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="audit-summary" role="group" aria-label="Summary">
              <Tile testId="audit-tile-day" value={summary.day.events.toLocaleString('en-US')} label="events in the last 24 hours" detail={summary.day.failures ? `${summary.day.failures.toLocaleString('en-US')} failed or refused` : 'none failed or refused'} />
              <Tile testId="audit-tile-week" value={summary.week.events.toLocaleString('en-US')} label="events in the last 7 days" detail={summary.week.failures ? `${summary.week.failures.toLocaleString('en-US')} failed or refused` : 'none failed or refused'} />
              <Tile testId="audit-tile-who" value={`${summary.week.users.toLocaleString('en-US')} / ${summary.week.addresses.toLocaleString('en-US')}`} label="accounts / addresses in 7 days"
                detail={summary.week.newAddresses || summary.week.newDevices ? `${plural(summary.week.newAddresses, 'new address', 'new addresses')}, ${plural(summary.week.newDevices, 'new device')}` : 'no new address or device'} />
              <Tile testId="audit-tile-attention" tone={summary.week.attention ? 'warning' : 'neutral'} value={summary.week.attention.toLocaleString('en-US')} label="need attention in 7 days">
                {summary.week.attention > 0 && !(category === 'attention' && range === '7d') && (
                  <Button variant="link" className="text-2xs underline" onClick={() => { setRange('7d'); change(setCategory)('attention'); }} data-testid="audit-show-attention">Show them</Button>
                )}
              </Tile>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2" data-testid="audit-filters" role="search" aria-label="Filter the audit log">
            <div className="flex-1 min-w-40">
              <SearchInput size="sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search account, address, event" aria-label="Search the audit log" data-testid="audit-search" />
            </div>
            <div className="w-44 max-w-full">
              <Select size="sm" value={category} onChange={(e) => change(setCategory)(e.target.value)} aria-label="Kind of event" data-testid="audit-filter-category">
                {CATEGORY_FILTERS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </div>
            <div className="w-36 max-w-full">
              <Select size="sm" value={user} onChange={(e) => change(setUser)(e.target.value)} aria-label="Account" data-testid="audit-filter-user">
                <option value="">Every account</option>
                {user && !users.includes(user) && <option value={user}>{user}</option>}
                {users.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            </div>
            <div className="w-36 max-w-full">
              <Select size="sm" value={range} onChange={(e) => change(setRange)(e.target.value)} aria-label="Time range" data-testid="audit-filter-range">
                {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </Select>
            </div>
            <Segmented size="sm" value={by} onChange={change(setBy)} testId="audit-group-by"
              options={[{ id: 'day', label: 'By day', title: 'Repeats are grouped within each day' }, { id: 'period', label: 'Whole period', title: 'Repeats are grouped over the whole time range' }]} />
          </div>

          {groups.length === 0 ? (
            <EmptyState compact testId="audit-empty"
              title={data.log?.events ? 'Nothing matches' : 'Nothing recorded yet'}
              description={data.log?.events ? `The log holds ${plural(data.log.events, 'event')}; none is in this time range with these filters.` : undefined}
              action={data.log?.events && filtered ? <Button onClick={reset} data-testid="audit-reset">Show the whole log</Button> : null} />
          ) : (
            <div data-testid="audit-list" aria-busy={busy}>
              {sections.map((section) => (
                <section key={section.key || 'period'} className="mb-3" data-testid="audit-day" data-day={section.key || undefined}>
                  {byDay && <h4 className="text-xs font-semibold text-os-text-secondary pb-1 border-b border-os-divider">{dayTitle(section.key, now, tz)}</h4>}
                  <ul className="divide-y divide-os-divider" aria-label={byDay ? `Events of ${dayTitle(section.key, now, tz)}` : 'Events'}>
                    {section.rows.map(({ g, key }) => <GroupRow key={key} group={g} byDay={byDay} tz={tz} open={open.has(key)} onToggle={() => toggle(key)} />)}
                  </ul>
                </section>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-os-text-muted" data-testid="audit-pager">
            <p className="mr-auto" role="status" data-testid="audit-count">
              {groups.length ? `Rows ${(data.offset + 1).toLocaleString('en-US')} - ${(data.offset + groups.length).toLocaleString('en-US')} of ${data.totalGroups.toLocaleString('en-US')}, for ${plural(data.totalEvents, 'event')}` : 'No rows'}
              {filtered && data.log?.events ? ` of ${data.log.events.toLocaleString('en-US')} in the log` : ''}.
            </p>
            {data.totalGroups > PAGE && (
              <>
                <Button size="sm" onClick={() => page(Math.max(0, data.offset - PAGE))} disabled={busy || data.offset === 0} data-testid="audit-prev">Previous</Button>
                <span className="tabular-nums" aria-hidden="true">Page {Math.floor(data.offset / PAGE) + 1} of {Math.ceil(data.totalGroups / PAGE)}</span>
                <Button size="sm" onClick={() => page(data.offset + PAGE)} disabled={busy || data.offset + PAGE >= data.totalGroups} data-testid="audit-next">Next</Button>
              </>
            )}
            <Button size="sm" onClick={() => exportAs('csv')} disabled={!data.totalEvents} title="Every event the filters match, one line each" data-testid="audit-export-csv">Export CSV</Button>
            <Button size="sm" onClick={() => exportAs('json')} disabled={!data.totalEvents} title="Every event the filters match, one object each" data-testid="audit-export-json">Export JSON</Button>
          </div>
          <StatusLine status={exportStatus} testId="audit-export-status" />
        </>
      )}
    </Section>
  );
}
