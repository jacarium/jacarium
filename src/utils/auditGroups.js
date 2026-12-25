/**
 * The audit log's vocabulary for Settings > Audit, and the client's own copy
 * of the server's grouping (backend/audit_view.py) for a server that is older
 * than the grouped view: such a server only sends its last lines, so what is
 * grouped, counted and called "new" here covers those lines and no more (the
 * page says so). Keep the rules in step with backend/audit_view.py.
 */

export const LABELS = {
  'sign-in': 'Signed in',
  'sign-in-failed': 'Sign-in failed',
  'central-ticket': 'Server ticket',
  'central-ticket-rate-limited': 'Server tickets rate-limited',
  'central-ticket-unlogged': 'Server tickets from many addresses (further ones not logged)',
  'step-up': 'Password confirmed (administration)',
  'step-up-failed': 'Password confirmation failed',
  'password-changed': 'Password changed',
  'password-changed-after-recovery': 'Password changed (after recovery)',
  'password-reset': 'Password reset by an administrator',
  'password-recovered': 'Password recovered from the server',
  'user-created': 'Account created',
  'user-disabled': 'Account disabled',
  'user-enabled': 'Account enabled',
  'user-deleted': 'Account deleted',
  'role-changed': 'Role changed',
  'session-ended': 'Session signed out',
  'sessions-ended': 'Other sessions signed out',
  'device-linked': 'Desktop profile linked',
  'device-revoked': 'Device revoked',
  'data-deleted': 'All data deleted on the server',
  'data-delete-refused': 'Data deletion refused',
  'settings-saved': 'Settings saved',
  'settings-fetched-with-secrets': 'Settings read with their secrets',
  'sso-sign-in': 'Signed in with single sign-on',
  'sso-user-created': 'Account created at a single sign-on',
  'sso-linked': 'Single sign-on identity linked',
  'sso-linked-by-invite': 'Single sign-on identity linked (administrator\'s approval)',
  'sso-unlinked': 'Single sign-on identity unlinked',
  'sso-invited': 'Single sign-on link approved for an email',
  'sso-invite-withdrawn': 'Single sign-on approval withdrawn',
  'sso-confirmed': 'Confirmed with single sign-on',
  'sso-refused': 'Single sign-on refused',
  'sso-link-refused': 'Single sign-on link refused',
  'sso-role-granted': 'Administrator role granted by group',
  'sign-in-refused-sso-only': 'Password sign-in refused (single sign-on only)',
  'password-set': 'First password set',
};
export const labelOf = (action) => LABELS[action] || action;

/** The filter's choices: `category` and `attention` are what the server is asked for. */
export const CATEGORY_FILTERS = [
  { id: 'all', label: 'All events' },
  { id: 'attention', label: 'Needs attention', attention: true },
  { id: 'signin', label: 'Sign-ins', category: 'signin' },
  { id: 'failure', label: 'Failed and refused', category: 'failure' },
  { id: 'account', label: 'Accounts, sessions and devices', category: 'account' },
  { id: 'data', label: 'Data and settings', category: 'data' },
  { id: 'routine', label: 'Server tickets (routine)', category: 'routine' },
];
export const RANGES = [
  { id: '24h', label: 'Last 24 hours', seconds: 86400 },
  { id: '7d', label: 'Last 7 days', seconds: 7 * 86400 },
  { id: '30d', label: 'Last 30 days', seconds: 30 * 86400 },
  { id: 'all', label: 'The whole log', seconds: null },
];

/** The Badge tone of a severity (src/components/ui: Badge). */
export const SEVERITY_TONE = { danger: 'red', warning: 'amber', notice: 'blue', info: 'green', routine: 'neutral' };

/** The short form of a device's reference (`device_id`: backend/accounts.py device_ref) a row shows. */
export const shortDevice = (id) => String(id || '').slice(0, 8);

/**
 * The device of a line, in words: its name, or else its short reference; what an older line says ("session",
 * "token", or the name a 'device-linked' line carries in `device`) as it is. A name nobody chose ("device")
 * tells two devices apart no better than nothing, so the reference stands in for it.
 */
export function deviceLabel(fields = {}) {
  const words = (text) => String(text).replace(/_/g, ' ');
  const { device, device_id: id, device_name: named } = fields;
  const name = named || (id && device !== 'token' && device !== 'session' ? device : '');
  if (name && !(id && name === 'device')) return words(name);
  if (id) return `device ${shortDevice(id)}`;
  return device ? words(device) : '';
}

/** Who and what, in words, without the address (the page shows that on its own). */
export function describe(fields = {}) {
  const f = fields;
  const parts = [];
  if (f.user) parts.push(f.user);
  if (f.by && f.by !== f.user) parts.push(`by ${f.by}`);
  if (f.role) parts.push(`-> ${f.role}`);
  const device = deviceLabel(f);
  if (device) parts.push(device);
  if (f.records) parts.push(`${f.records} record(s)`);
  if (f.files === '1') parts.push('files too');
  if (f.count) parts.push(`${f.count} session(s)`);
  if (f.reason) parts.push(f.reason.replace(/[-_]/g, ' '));
  if (f.devices_revoked && f.devices_revoked !== '0') parts.push(`${f.devices_revoked} device(s) revoked`);
  if (f.made_admin === '1') parts.push('made administrator');
  if (f.temporary === '1') parts.push('with a temporary password');
  if (f.scope) parts.push(`${f.scope} settings`);
  if (f.keys && f.keys !== '-') parts.push(f.keys.split(',').join(', '));
  return parts.join(' ');
}

// ---- the server's rules, again (backend/audit_view.py) ----
const SIGNIN = new Set(['sign-in', 'sso-sign-in', 'sso-confirmed', 'step-up']);
const ROUTINE = new Set(['central-ticket', 'central-ticket-unlogged']);
const DATA = new Set(['data-deleted', 'settings-saved', 'settings-fetched-with-secrets']);
const ACCOUNT_PREFIXES = ['user-', 'role-', 'password-', 'sso-', 'device-', 'session-', 'sessions-'];
const DANGER = new Set(['data-deleted', 'user-deleted']);
const WARNING = new Set(['password-recovered', 'sso-role-granted', 'settings-fetched-with-secrets', 'central-ticket-unlogged']);
const PRESENCE = new Set(['sign-in', 'sso-sign-in', 'sso-user-created', 'central-ticket', 'device-linked']);
export const MAX_TIMES = 200;

export const isFailure = (action) => action.includes('failed') || action.includes('refused') || action.includes('rate-limited');
export function categoryOf(action) {
  if (isFailure(action)) return 'failure';
  if (ROUTINE.has(action)) return 'routine';
  if (SIGNIN.has(action)) return 'signin';
  if (DATA.has(action)) return 'data';
  if (ACCOUNT_PREFIXES.some((p) => action.startsWith(p))) return 'account';
  return 'other';
}
export function severityOf(action) {
  if (DANGER.has(action)) return 'danger';
  if (isFailure(action) || WARNING.has(action)) return 'warning';
  const cat = categoryOf(action);
  return cat === 'routine' ? 'routine' : cat === 'signin' ? 'info' : 'notice';
}

/** { ts, offset } (epoch seconds, the line's UTC offset in minutes) of '2026-12-25T02:58:41+0100'; null when it is not one. */
export function parseTime(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:(Z)|([+-])(\d{2}):?(\d{2})?)?$/.exec(String(stamp || ''));
  if (!m) return null;
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000;
  if (m[7]) return { ts: base, offset: 0 };
  if (!m[8]) {
    const local = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000;
    return { ts: local, offset: Math.round((base - local) / 60) };
  }
  const offset = (m[8] === '-' ? -1 : 1) * (+m[9] * 60 + +(m[10] || 0));
  return { ts: base - offset * 60, offset };
}

const needsAttention = (e) => ['danger', 'warning'].includes(severityOf(e.action)) || e.newAddress || e.newDevice || e.revokedDevice;
const lineOf = (e) => [e.at, e.action, ...Object.entries(e.fields).map(([k, v]) => `${k}=${v}`)].join(' ');
const dayOf = (e, tz) => new Date((e.ts + (tz === null || tz === undefined ? e.offset : tz) * 60) * 1000).toISOString().slice(0, 10);
const codePointOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The server's `entries` (any order) as the rows the rules work on, oldest first, with the "new" flags. */
export function prepare(entries) {
  const rows = [];
  for (const raw of entries || []) {
    const parsed = parseTime(raw.at);
    if (!parsed || !raw.action) continue;
    rows.push({ at: raw.at, ts: parsed.ts, offset: parsed.offset, action: raw.action, fields: raw.fields || {}, newAddress: false, newDevice: false, revokedDevice: false });
  }
  // (the server sends newest first: back to the order written, then by time, stable)
  rows.reverse();
  rows.sort((a, b) => a.ts - b.ts);
  // a device is what a line names with device_id (a linked desktop's device token); a line without it (a
  // browser session, an older line) says nothing about the device, and the identity of a ticket is the account's
  const addresses = new Map();
  const devices = new Map();
  const revoked = new Map();
  const setOf = (map, user) => map.get(user) || map.set(user, new Set()).get(user);
  for (const e of rows) {
    const { user, ip, device_id: device } = e.fields;
    if (!user) continue;
    if (e.action === 'device-revoked') {
      if (device) setOf(revoked, user).add(device);
      continue;
    }
    if (e.action === 'password-recovered' && (e.fields.devices_revoked ?? '0') !== '0') {
      for (const known of devices.get(user) || []) setOf(revoked, user).add(known);
      continue;
    }
    if (!PRESENCE.has(e.action)) continue;
    if (ip) {
      const seen = setOf(addresses, user);
      e.newAddress = seen.size > 0 && !seen.has(ip);
      seen.add(ip);
    }
    if (device) {
      const seen = setOf(devices, user);
      e.newDevice = seen.size > 0 && !seen.has(device);
      seen.add(device);
      e.revokedDevice = !!revoked.get(user)?.has(device);
    }
  }
  return rows;
}

export function matches(e, flt = {}) {
  if (flt.since !== null && flt.since !== undefined && e.ts < flt.since) return false;
  if (flt.until !== null && flt.until !== undefined && e.ts > flt.until) return false;
  if (flt.category && categoryOf(e.action) !== flt.category) return false;
  if (flt.attention && !needsAttention(e)) return false;
  if (flt.user && flt.user !== e.fields.user && flt.user !== e.fields.by) return false;
  if (flt.q && !lineOf(e).toLowerCase().includes(String(flt.q).trim().toLowerCase())) return false;
  return true;
}

export function group(rows, by = 'day', tz = null) {
  const groups = new Map();
  for (const e of rows) {
    const day = by === 'day' ? dayOf(e, tz) : null;
    const key = JSON.stringify([day, e.action, Object.entries(e.fields).sort((a, b) => codePointOrder(a[0], b[0]))]);
    let g = groups.get(key);
    if (!g) {
      g = { day, action: e.action, category: categoryOf(e.action), severity: severityOf(e.action), fields: e.fields, count: 0, first: e.at, firstTs: e.ts, last: e.at, lastTs: e.ts, times: [], newAddress: false, newDevice: false, revokedDevice: false };
      groups.set(key, g);
    }
    g.count += 1;
    g.last = e.at; g.lastTs = e.ts;
    g.times.push(e.ts);
    g.newAddress = g.newAddress || e.newAddress;
    g.newDevice = g.newDevice || e.newDevice;
    g.revokedDevice = g.revokedDevice || e.revokedDevice;
  }
  const out = Array.from(groups.values());
  // newest first; equal keys keep the order they were made in (as the server's stable sort does)
  out.sort((a, b) => codePointOrder(b.day || '', a.day || '') || b.lastTs - a.lastTs);
  for (const g of out) {
    g.attention = ['danger', 'warning'].includes(g.severity) || g.newAddress || g.newDevice || g.revokedDevice;
    g.times = g.times.reverse().slice(0, MAX_TIMES);
  }
  return out;
}

export function summarise(rows, now) {
  const window = (seconds) => {
    const inside = rows.filter((e) => now - seconds <= e.ts);
    return {
      events: inside.length,
      failures: inside.filter((e) => isFailure(e.action)).length,
      attention: inside.filter(needsAttention).length,
      users: new Set(inside.map((e) => e.fields.user).filter(Boolean)).size,
      addresses: new Set(inside.map((e) => e.fields.ip).filter(Boolean)).size,
      newAddresses: inside.filter((e) => e.newAddress).length,
      newDevices: inside.filter((e) => e.newDevice).length,
    };
  };
  return { day: window(86400), week: window(7 * 86400) };
}

/** What backend/audit_view.py's overview() answers, made from an older server's `entries`. */
export function overviewFromEntries(entries, flt = {}, { offset = 0, limit = 50, now = Math.floor(Date.now() / 1000) } = {}) {
  const rows = prepare(entries);
  const chosen = rows.filter((e) => matches(e, flt));
  const groups = group(chosen, flt.by === 'period' ? 'period' : 'day', flt.tz);
  let start = Math.max(0, offset);
  if (start >= groups.length && groups.length) start = Math.floor((groups.length - 1) / limit) * limit;
  const names = new Set();
  for (const e of rows) for (const v of [e.fields.user, e.fields.by]) if (v) names.add(v);
  return {
    view: 'groups', now, by: flt.by === 'period' ? 'period' : 'day', summary: summarise(rows, now),
    groups: groups.slice(start, start + limit), offset: start, limit, totalGroups: groups.length, totalEvents: chosen.length,
    users: Array.from(names).sort((a, b) => codePointOrder(a.toLowerCase(), b.toLowerCase())),
    log: { events: rows.length, skipped: 0, first: rows[0]?.at || null, last: rows[rows.length - 1]?.at || null },
  };
}

/** The filtered lines, newest first, as backend/audit_view.py's events() answers them. */
export function eventsFromEntries(entries, flt = {}) {
  const chosen = prepare(entries).filter((e) => matches(e, flt)).reverse();
  return { view: 'events', total: chosen.length, truncated: false, entries: chosen.map((e) => ({ at: e.at, ts: e.ts, action: e.action, category: categoryOf(e.action), severity: severityOf(e.action), fields: e.fields, newAddress: e.newAddress, newDevice: e.newDevice, revokedDevice: e.revokedDevice })) };
}

// ---- export ----
// A cell that a spreadsheet would run as a formula is written as text (a leading apostrophe).
const csvCell = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export function toCsv(rows) {
  const head = ['when', 'event', 'action', 'user', 'by', 'address', 'new_address', 'new_device', 'revoked_device', 'details'];
  const lines = rows.map((e) => {
    const { user = '', by = '', ip = '', ...rest } = e.fields || {};
    return [e.at, labelOf(e.action), e.action, user, by, ip, e.newAddress ? 'yes' : '', e.newDevice ? 'yes' : '', e.revokedDevice ? 'yes' : '', Object.entries(rest).map(([k, v]) => `${k}=${v}`).join(' ')].map(csvCell).join(',');
  });
  return [head.join(','), ...lines].join('\r\n') + '\r\n';
}
