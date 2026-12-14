#!/usr/bin/env node
/*
 * The must-gather pages drawn by the shared kinds page (backend/templates/tabs/_kinds.html over
 * backend/parsers/mustgather/_kinds.py) in the real Diagnostics frame: Network > Service / Route / Ingress,
 * Workloads > InstallPlan / CatalogSource / OperatorGroup / Job / CronJob / PersistentVolumeClaim and
 * Storage > PersistentVolume / StorageClass.
 *
 * Static: every tab is registered in its group, labelled by its full kind name, with an icon the sidebar maps; a
 * kind's template is two lines over the shared page; the shared page is on the shared pieces (the Findings strip,
 * the filter bar, the shared table, the pager, the detail page, k8sDetail.page) with no styling of its own (no
 * style attribute, no colour, no <style>, no innerHTML, no request); an owner and the object of an event link to
 * the new pages.
 *
 * Browser (the app in Vite, playwright-core, the synthetic must-gather rendered through Flask like
 * mustgather-olm-frame.test.mjs): the sidebar lists the tabs in their groups (Storage is a group of its own); for
 * every kind the list has its columns and the planted objects, the worst first, the status as the shared badge;
 * the Findings strip names the flagged ones; the search, the namespace select (a namespaced kind only) and the
 * problems checkbox filter; a header click sorts; no horizontal overflow at 1360 and 420; a row opens the shared
 * detail page - the breadcrumb, the badge, the object's Findings, the Summary, the parser's tables and the JSON
 * viewer with the whole object (a Route's private key masked, an InstallPlan's manifests left out); Back returns
 * to the list. Cross-links: a Route's Service, a claim's volume (another group), a Subscription's install plan
 * and catalog. A gather without any of these shows each page's Findings strip alone. Dark and light.
 *
 * Nothing here copies to the clipboard, and the only processes started are this test's own Vite and Chromium.
 *
 *   node tests/mustgather-kinds-frame.test.mjs    env: SMOKE_PORT, KINDS_OUT (screenshots), KINDS_ONLY=service,route (a subset), SKIP_BROWSER_TESTS=1 (static only)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 1500) : ''}`); if (!ok) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

// every page: its group, its columns, the planted objects in the order of the list (worst first, then by key), the
// Findings strip, a search, and the detail the test opens
const PAGES = [
  { key: 'service', label: 'Service', group: 'Network', tab: 'network', plural: 'Services', icon: 'fas fa-diagram-project', cols: 'Namespace,Name,Type,Cluster IP,Ports,Selector,Endpoints,Age,Status',
    keys: ['demo-app/demo-batch', 'payments-demo/payments-worker', 'demo-app/demo-cache', 'demo-app/demo-external', 'demo-app/demo-web', 'payments-demo/payments-api', 'payments-demo/postgres-demo'], problems: 2,
    strip: ['demo-app/demo-batch: No pods', 'payments-demo/payments-worker: No ready endpoints'], search: ['LOADBALANCER', 'payments-demo/payments-api'],
    first: 'demo-app|demo-batch|ClusterIP|172.30.41.9|http: 8080/TCP|app=demo-batch|0/0 ready|30 d|No pods', badge: 'warn:No pods',
    detail: { key: 'payments-demo/payments-worker', badge: 'No ready endpoints', kind: 'warn', finding: 'No ready endpoints', sections: ['Summary', 'Endpoints 1', 'Events 0', 'Service JSON'],
      kv: { Namespace: 'payments-demo', Type: 'ClusterIP', Ports: 'metrics: 9100/TCP', 'Pods selected': '1 in the must-gather', Endpoints: '0 of 1 addresses ready' },
      table: ['Endpoints', '10.128.2.77|payments-worker-7b8c9d0e1-efghi|master-1|[warn]Not ready|9100/TCP'], actions: 'Copy name,Copy JSON,Open pods' } },
  { key: 'route', label: 'Route', group: 'Network', tab: 'network', plural: 'Routes', icon: 'fas fa-route', cols: 'Namespace,Name,Host,Path,Service,Port,TLS,Certificate,Age,Status',
    keys: ['demo-app/demo-legacy', 'payments-demo/payments-admin', 'demo-app/demo-web', 'payments-demo/payments'], problems: 3,
    strip: ['demo-app/demo-legacy: Service missing', 'payments-demo/payments-admin: Not admitted', 'demo-app/demo-web: Certificate expires soon'], search: ['reencrypt', 'payments-demo/payments'],
    first: 'demo-app|demo-legacy|demo-legacy.apps.demo.example.test|-|demo-legacy|http|edge|12 days ago|30 d|Service missing', badge: 'bad:Service missing',
    detail: { key: 'demo-app/demo-legacy', badge: 'Service missing', kind: 'bad', finding: 'Service missing', sections: ['Summary', 'Routers 1', 'Events 0', 'Route JSON'],
      kv: { Host: 'demo-legacy.apps.demo.example.test', Service: 'demo-legacy (not in the must-gather)', 'TLS termination': 'edge', 'Certificate names': 'demo-legacy.apps.demo.example.test', 'Not after': '2026-09-30 12:00:00 (12 days ago)' },
      table: ['Routers', 'default|demo-legacy.apps.demo.example.test|[ok]True|||2026-10-03 14:40:12'], actions: 'Copy name,Copy JSON,Open services', findings: ['Certificate expired', 'Service missing'] } },
  { key: 'ingress', label: 'Ingress', group: 'Network', tab: 'network', plural: 'Ingresses', icon: 'fas fa-right-to-bracket', cols: 'Namespace,Name,Class,Hosts,Services,Address,Age,Status',
    keys: ['demo-app/demo-web'], problems: 1, strip: ['demo-app/demo-web: Service missing'], search: ['openshift-default', 'demo-app/demo-web'],
    first: 'demo-app|demo-web|openshift-default|demo.example.test|demo-batch-v2, demo-web|router-default.apps.demo.example.test|30 d|Service missing', badge: 'bad:Service missing',
    detail: { key: 'demo-app/demo-web', badge: 'Service missing', kind: 'bad', finding: 'Service missing', sections: ['Summary', 'Rules 2', 'Events 0', 'Ingress JSON'],
      kv: { Class: 'openshift-default', Hosts: 'demo.example.test', 'TLS secrets': 'demo-web-tls' }, table: ['Rules', 'demo.example.test|/batch|Prefix|demo-batch-v2|8080|[bad]Missing'], actions: 'Copy name,Copy JSON,Open services' } },
  { key: 'installplan', label: 'InstallPlan', group: 'Workloads', tab: 'workloads', plural: 'InstallPlans', icon: 'fas fa-clipboard-list', cols: 'Namespace,Name,CSVs,Approval,Approved,Age,Phase',
    keys: ['payments-demo/install-f3h8n', 'demo-app/install-x4k9q', 'demo-app/install-b7m2t'], problems: 2, strip: ['payments-demo/install-f3h8n: Failed', 'demo-app/install-x4k9q: RequiresApproval'], search: ['manual', 'demo-app/install-x4k9q'],
    first: 'payments-demo|install-f3h8n|example-mesh-operator.v0.3.0|Automatic|Yes|6 h|Failed', badge: 'bad:Failed',
    detail: { key: 'demo-app/install-x4k9q', badge: 'RequiresApproval', kind: 'warn', finding: 'RequiresApproval', sections: ['Summary', 'Steps 2', 'Events 0', 'InstallPlan JSON'],
      kv: { Phase: 'RequiresApproval', Approval: 'Manual', Approved: 'No', CSVs: 'example-cache-operator.v0.10.0 (not in the must-gather)', Subscriptions: 'example-cache-operator', Catalog: 'example-catalog in demo-app' },
      table: ['Steps', 'ClusterServiceVersion|example-cache-operator.v0.10.0|example-cache-operator.v0.10.0|[muted]Unknown'], actions: 'Copy name,Copy JSON,Open subscriptions' } },
  { key: 'catalogsource', label: 'CatalogSource', group: 'Workloads', tab: 'workloads', plural: 'CatalogSources', icon: 'fas fa-book', cols: 'Namespace,Name,Display name,Type,Publisher,Image / address,Subscriptions,Age,Connection',
    keys: ['payments-demo/example-partner-catalog', 'demo-app/example-catalog'], problems: 1, strip: ['payments-demo/example-partner-catalog: TRANSIENT_FAILURE'], search: ['partner', 'payments-demo/example-partner-catalog'],
    first: 'payments-demo|example-partner-catalog|Example Partner Operators|grpc|Example Org|quay.io/example-org/example-partner-catalog|1|30 d|TRANSIENT_FAILURE', badge: 'bad:TRANSIENT_FAILURE',
    detail: { key: 'payments-demo/example-partner-catalog', badge: 'TRANSIENT_FAILURE', kind: 'bad', finding: 'TRANSIENT_FAILURE', sections: ['Summary', 'Subscriptions 1', 'Events 0', 'CatalogSource JSON'],
      kv: { 'Display name': 'Example Partner Operators', Type: 'grpc', Connection: 'TRANSIENT_FAILURE (example-partner-catalog.payments-demo.svc:50051)', 'Poll interval': '10m' },
      table: ['Subscriptions', 'payments-demo|example-mesh-operator|fast'], actions: 'Copy name,Copy JSON,Open subscriptions' } },
  { key: 'operatorgroup', label: 'OperatorGroup', group: 'Workloads', tab: 'workloads', plural: 'OperatorGroups', icon: 'fas fa-object-group', cols: 'Namespace,Name,Target namespaces,Service account,Provided APIs,Age,Status',
    keys: ['demo-app/demo-app-extra', 'demo-app/demo-app-operators', 'payments-demo/payments-demo-operators'], problems: 2, strip: ['demo-app/demo-app-extra: Multiple OperatorGroups', 'demo-app/demo-app-operators: Multiple OperatorGroups'],
    search: ['payments', 'payments-demo/payments-demo-operators'], first: 'demo-app|demo-app-extra|demo-app|-|2|30 d|Multiple OperatorGroups', badge: 'bad:Multiple OperatorGroups',
    detail: { key: 'demo-app/demo-app-extra', badge: 'Multiple OperatorGroups', kind: 'bad', finding: 'Multiple OperatorGroups', sections: ['Summary', 'Events 0', 'OperatorGroup JSON'],
      kv: { 'Target namespaces': 'demo-app', 'In the namespace': '2 OperatorGroups', 'Upgrade strategy': 'Default' }, table: null, actions: 'Copy name,Copy JSON,Open ClusterServiceVersions' } },
  { key: 'job', label: 'Job', group: 'Workloads', tab: 'workloads', plural: 'Jobs', icon: 'fas fa-list-check', cols: 'Namespace,Name,Completions,Active,Failed,Duration,Owner,Age,Status',
    keys: ['demo-app/demo-migrate-schema', 'payments-demo/payments-settle-28811520', 'demo-app/demo-report-28811880', 'demo-app/demo-cleanup-28809900', 'demo-app/demo-report-28810440'], problems: 2,
    strip: ['demo-app/demo-migrate-schema: Failed', 'payments-demo/payments-settle-28811520: Retrying', '2 active Jobs'], search: ['cronjob demo-report', 'demo-app/demo-report-28811880,demo-app/demo-report-28810440'],
    first: 'demo-app|demo-migrate-schema|0/1|0|4|20 min|-|2 h|Failed', badge: 'bad:Failed',
    detail: { key: 'demo-app/demo-migrate-schema', badge: 'Failed', kind: 'bad', finding: 'Failed', sections: ['Summary', 'Pod template 1', 'Conditions 1', 'Events 0', 'Job JSON'],
      kv: { State: 'Failed (BackoffLimitExceeded: Job has reached the specified backoff limit)', Completions: '0 succeeded of 1 wanted', Pods: '0 active, 4 failed, 0 ready', 'Backoff limit': '3', Duration: '20 min' },
      table: null, actions: 'Copy name,Copy JSON,Open pods' } },
  { key: 'cronjob', label: 'CronJob', group: 'Workloads', tab: 'workloads', plural: 'CronJobs', icon: 'fas fa-clock', cols: 'Namespace,Name,Schedule,Suspend,Active,Last schedule,Last success,Age,Status',
    keys: ['demo-app/demo-backup', 'demo-app/demo-cleanup', 'demo-app/demo-report', 'payments-demo/payments-settle'], problems: 2, strip: ['demo-app/demo-backup: Schedule missed', 'demo-app/demo-cleanup: Suspended'],
    search: ['@hourly', 'demo-app/demo-backup'], first: 'demo-app|demo-backup|@hourly|No|0|9 h 40 min before the gather|9 h 38 min before the gather|30 d|Schedule missed', badge: 'warn:Schedule missed',
    detail: { key: 'demo-app/demo-report', badge: 'Active', kind: 'info', finding: null, sections: ['Summary', 'Jobs 2', 'Pod template 1', 'Events 0', 'CronJob JSON'],
      kv: { Schedule: '*/30 * * * * (every 30 min)', Suspend: 'No', Concurrency: 'Forbid', 'Active Jobs': 'demo-report-28811880', 'History kept': '3 successful, 1 failed' },
      table: ['Jobs', 'demo-report-28811880|[info]Active|2026-10-12 14:28:12|'], actions: 'Copy name,Copy JSON,Open jobs' } },
  { key: 'persistentvolumeclaim', label: 'PersistentVolumeClaim', group: 'Workloads', tab: 'workloads', plural: 'PersistentVolumeClaims', icon: 'fas fa-hard-drive', cols: 'Namespace,Name,Volume,Capacity,Access,StorageClass,Age,Status',
    keys: ['payments-demo/payments-old', 'payments-demo/payments-archive', 'demo-app/demo-cache-data', 'payments-demo/data-postgres-demo-0'], problems: 2, strip: ['payments-demo/payments-old: Lost', 'payments-demo/payments-archive: Pending'],
    search: ['example-nfs', 'demo-app/demo-cache-data'], first: 'payments-demo|payments-old|pv-demo-0009|5Gi|RWO|example-fast|30 d|Lost', badge: 'bad:Lost',
    detail: { key: 'payments-demo/payments-archive', badge: 'Pending', kind: 'warn', finding: 'Pending', sections: ['Summary', 'Mounted by 0', 'Events 0', 'PersistentVolumeClaim JSON'],
      kv: { Phase: 'Pending', StorageClass: 'example-archive', Requested: '100Gi', 'Access modes': 'RWO' }, table: null, actions: 'Copy name,Copy JSON,Open pods', findings: ['Pending', 'StorageClass missing'] } },
  { key: 'persistentvolume', label: 'PersistentVolume', group: 'Storage', tab: 'storage', plural: 'PersistentVolumes', icon: 'fas fa-hard-drive', cols: 'Name,Capacity,Access,Reclaim policy,Claim,StorageClass,Source,Age,Status',
    keys: ['pv-demo-0004', 'pv-demo-0003', 'pv-demo-0005', 'pv-demo-0001', 'pv-demo-0002'], problems: 2, strip: ['pv-demo-0004: Failed', 'pv-demo-0003: Released'], search: ['nfs', 'pv-demo-0002'],
    first: 'pv-demo-0004|8Gi|RWO|Delete|demo-app/demo-scratch|example-fast|csi|30 d|Failed', badge: 'bad:Failed', cluster: true,
    detail: { key: 'pv-demo-0003', badge: 'Released', kind: 'warn', finding: 'Released', sections: ['Summary', 'PersistentVolume JSON'],
      kv: { Phase: 'Released', Claim: 'payments-demo/payments-export (not in the must-gather)', StorageClass: 'example-fast', Capacity: '50Gi', 'Reclaim policy': 'Retain', Source: 'csi: driver csi.example.test, handle vol-0003' },
      table: null, actions: 'Copy name,Copy JSON' } },
  { key: 'storageclass', label: 'StorageClass', group: 'Storage', tab: 'storage', plural: 'StorageClasses', icon: 'fas fa-layer-group', cols: 'Name,Provisioner,Reclaim policy,Binding mode,Expansion,Volumes,Age,Default',
    keys: ['example-fast', 'example-standard', 'example-nfs'], problems: 2, strip: ['example-fast: Default (1 of 2)', 'example-standard: Default (1 of 2)'], search: ['immediate', 'example-nfs'],
    first: 'example-fast|csi.example.test|Delete|WaitForFirstConsumer|Yes|4|30 d|Default (1 of 2)', badge: 'warn:Default (1 of 2)', cluster: true,
    detail: { key: 'example-fast', badge: 'Default (1 of 2)', kind: 'warn', finding: 'Default (1 of 2)', sections: ['Summary', 'Parameters 2', 'Volumes 4', 'StorageClass JSON'],
      kv: { Provisioner: 'csi.example.test', Default: 'Yes', 'Binding mode': 'WaitForFirstConsumer', 'Volume expansion': 'Yes' }, table: ['Parameters', 'fsType|ext4'], actions: 'Copy name,Copy JSON' } },
];
const ONLY = process.env.KINDS_ONLY ? new Set(process.env.KINDS_ONLY.split(',')) : null;
const RUN = PAGES.filter((p) => !ONLY || ONLY.has(p.key));

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const registry = read('backend/log_viewer.py');
  const mg = registry.slice(registry.indexOf("'mustgather': {"));
  const diag = read('src/components/DiagnosticsPage.jsx');
  for (const p of PAGES) {
    check(`${p.label}: registered with its parser, its icon and its full kind name as the label; the sidebar maps the icon`,
      new RegExp(`'${p.key}': \\{\\s*'module': 'parsers\\.mustgather\\.${p.key}',\\s*'icon': '${p.icon}',\\s*'label': '${p.label}'\\s*\\}`).test(mg) && diag.includes(`'${p.icon}': `));
    const tpl = read(`backend/templates/tabs/mustgather_${p.key}.html`);
    check(`${p.label}: the template is two lines over the shared kinds page, nothing of its own`, tpl.split('\n').filter((l) => l.trim() && !l.startsWith('{#')).join('\n') === '{% import "tabs/_kinds.html" as kinds %}\n{{ kinds.page(data, findings) }}');
    check(`${p.label}: the verdict is the parser's (_kinds.judge): the list, the detail's badge and the Findings read one rule`, /_kinds\.judge\(obj, /.test(read(`backend/parsers/mustgather/${p.key}.py`)) && /_kinds\.finish\(result, PAGE, directory, NONE, /.test(read(`backend/parsers/mustgather/${p.key}.py`)));
  }
  const network = mg.slice(mg.indexOf("'network': {"), mg.indexOf("'audit': {"));
  check('Service, Route and Ingress lead the Network group, before the node network', /'sub_tabs': \{[\s\S]*'service': \{[\s\S]*'route': \{[\s\S]*'ingress': \{[\s\S]*'nmstate': \{/.test(network));
  const workloads = mg.slice(mg.indexOf("'workloads': {"), mg.indexOf("'storage': {"));
  check('InstallPlan, CatalogSource and OperatorGroup follow Subscription under Workloads, then Job, CronJob and PersistentVolumeClaim', /'subscription': \{[\s\S]*'installplan': \{[\s\S]*'catalogsource': \{[\s\S]*'operatorgroup': \{[\s\S]*'job': \{[\s\S]*'cronjob': \{[\s\S]*'persistentvolumeclaim': \{/.test(workloads));
  check('Storage is a group of its own after Workloads, with the cluster-scoped kinds; its page is the group page (its tabs\' Findings)',
    /'storage': \{\s*'module': 'parsers\.mustgather\.storage',\s*'icon': 'fas fa-database',\s*'label': 'Storage',\s*'sub_tabs': \{\s*'persistentvolume': \{[\s\S]*?'storageclass': \{/.test(mg) && mg.indexOf("'storage': {") > mg.indexOf("'workloads': {") && mg.indexOf("'storage': {") < mg.indexOf("'security': {")
    && read('backend/templates/tabs/mustgather_storage.html') === read('backend/templates/tabs/mustgather_compute.html') && /'fas fa-database': Database,/.test(diag));
  const tpl = read('backend/templates/tabs/_kinds.html');
  check('the shared kinds page is on the shared pieces - the Findings strip, the filter bar with the page\'s search field, the shared table, the pager, the detail page and the shared detail (k8sDetail.page)',
    /ui\.findings\(findings\)/.test(tpl) && /ui\.filter_bar\(\)/.test(tpl) && /data-ui-search/.test(tpl) && /<table class="ui-table">/.test(tpl) && /diagPager\.render/.test(tpl) && /ui\.detail_page\('kindDetail'\)/.test(tpl)
    && /detail\.k8s_detail_script\(\)/.test(tpl) && /return K\.page\(view, \{/.test(tpl) && /D\.register\(kindListPanel, document\.getElementById\('kindDetail'\), \{ rows: 'tbody tr\[data-detail\]', render: renderKindDetail \}\);/.test(tpl));
  check('its rows are drawn like the Stateful Sets\' (the same row class), the status is the shared badge (ui-badge-<kind>), the detail\'s tables are the shared ones (diagDetail.table), its links the shared cross-links (diagDetail.link)',
    tpl.includes('row.className = "cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800";') && read('backend/templates/tabs/mustgather_statefulset.html').includes('row.className = "cursor-pointer border-b hover:bg-gray-50 dark:hover:bg-gray-800";')
    && tpl.includes("badge.className = 'ui-badge ui-badge-' + it.state.kind;") && /D\.table\(t\.head, /.test(tpl) && /D\.link\(v\.link\.text, v\.link\.tab, v\.link\.sub_tab, v\.link\.query, v\.link\.title, v\.link\.aria\)/.test(tpl) && !/<table(?! class="ui-table">)/.test(tpl));
  check('it has no styling of its own: no style attribute, no <style>, no colour value, no innerHTML, no request', !/\sstyle=/.test(tpl) && !/<style/.test(tpl) && !/#[0-9a-fA-F]{3,8}\b/.test(tpl) && !/rgba?\(/.test(tpl) && !/\.style\./.test(tpl) && !/innerHTML/.test(tpl) && !/fetch\(|diagnosticsApiRequest|XMLHttpRequest/.test(tpl));
  const shared = read('backend/templates/tabs/_detail.html');
  const LINKED = "InstallPlan: ['workloads', 'installplan'], CatalogSource: ['workloads', 'catalogsource'], OperatorGroup: ['workloads', 'operatorgroup'], Job: ['workloads', 'job'], CronJob: ['workloads', 'cronjob'], PersistentVolumeClaim: ['workloads', 'persistentvolumeclaim'], Service: ['network', 'service'], Route: ['network', 'route'], Ingress: ['network', 'ingress']";
  check('an owner of these kinds is a link to its page (a Job\'s CronJob), and so is the object of an event', shared.includes(LINKED) && read('backend/templates/tabs/mustgather_events.html').includes(LINKED));
  check('the files are read through the shared reader: only inside the gather, up to its size limit, a list or one object per file, the cluster-scoped kinds from cluster-scoped-resources',
    /_objects\.candidates\(root, plural, group\)/.test(read('backend/parsers/mustgather/_kinds.py')) && /_objects\.load\(root, path, kind, MAX_FILE_BYTES\)/.test(read('backend/parsers/mustgather/_kinds.py')) && /os\.path\.join\(root, 'cluster-scoped-resources', group\)/.test(read('backend/parsers/mustgather/_kinds.py')));
  check('a Route\'s certificate is judged by the TLS Secrets page\'s rule, and its private key is masked by the parser', /tls_secrets\.expiry_status\(/.test(read('backend/parsers/mustgather/route.py')) && /masked = mask_tls\(tls\)/.test(read('backend/parsers/mustgather/route.py'))
    && /status, days_left, days_display = expiry_status\(expiry_time, current_time\)/.test(read('backend/parsers/mustgather/tls_secrets.py')));
  check('the group pages sum the new parsers', /SUBS = \('service', 'route', 'ingress', 'nmstate'\)/.test(read('backend/parsers/mustgather/network.py')) && /SUBS = \('persistentvolume', 'storageclass'\)/.test(read('backend/parsers/mustgather/storage.py'))
    && /'subscription', 'installplan', 'catalogsource', 'operatorgroup', 'job', 'cronjob', 'persistentvolumeclaim', 'securitycontextconstraints'\)/.test(read('backend/parsers/mustgather/workloads.py')));
}
if (process.env.SKIP_BROWSER_TESTS) { console.log(failed ? `\n${failed} check(s) failed` : '\nAll static checks passed (browser part skipped)'); process.exit(failed ? 1 : 0); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); process.exit(failed ? 1 : 0); }
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot render the tabs'); process.exit(failed ? 1 : 0); }

// ---------------------------------------------------------------------------
// The fixture: the synthetic must-gather, the tabs rendered through Flask; a gather without any of these kinds beside it
// ---------------------------------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mustgather-kinds-frame-'));
const gen = spawnSync(PYTHON, [path.join(REPO, 'tests', 'fixtures', 'diagnostics-mock', 'generate.py'), '--out', work, '--no-archives'], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIP: could not build the synthetic diagnostics fixtures: ' + (gen.stderr || '').slice(0, 200)); process.exit(failed ? 1 : 0); }
const NAME = 'must-gather.local.1234567890';
const GATHER = path.join(work, NAME);
const KEYS = [...PAGES.map((p) => p.key), 'subscription', 'pod'];
const render = (fixture, out, keys) => spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', out, '--fixture', fixture, '--report-type', 'mustgather', '--tabs', ...keys], { encoding: 'utf8' });
const htmlDir = path.join(work, 'html');
const ren = render(GATHER, htmlDir, KEYS);
check('every new tab (and Subscription, Pod) renders through Flask over the synthetic must-gather', ren.status === 0, (ren.stderr || '').slice(-400));
if (ren.status !== 0) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
// the same gather without these kinds' files: the empty state
const BARE = path.join(work, 'bare', NAME);
fs.cpSync(GATHER, BARE, { recursive: true });
const GONE_DIRS = new Set(['operators.coreos.com', 'route.openshift.io', 'networking.k8s.io', 'discovery.k8s.io', 'batch', 'storage.k8s.io', 'persistentvolumes', 'services', 'persistentvolumeclaims']);
const GONE_FILES = new Set(['services.yaml', 'endpoints.yaml', 'persistentvolumeclaims.yaml']);
const strip = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (GONE_DIRS.has(e.name)) fs.rmSync(p, { recursive: true, force: true }); else strip(p); } else if (GONE_FILES.has(e.name)) fs.rmSync(p); } };
strip(BARE);
const bareDir = path.join(work, 'html-bare');
const renBare = render(BARE, bareDir, PAGES.map((p) => p.key));
check('every new tab renders over a gather that holds none of these kinds', renBare.status === 0, (renBare.stderr || '').slice(-400));
const html = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(path.join(htmlDir, `${k}.html`), 'utf8')]));
const bareHtml = renBare.status === 0 ? Object.fromEntries(PAGES.map((p) => [p.key, fs.readFileSync(path.join(bareDir, `${p.key}.html`), 'utf8')])) : {};
const report = { name: NAME, path: '/tmp/mustgather-kinds/' + NAME, type: 'mustgather', modified: 1760000000, tabs: JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8')) };
check('the rendered pages hold the objects; the Route page never holds the private key, the InstallPlan page no embedded manifest',
  PAGES.every((p) => html[p.key].includes(`"name": "${p.keys[0].split('/').pop()}"`)) && !html.route.includes('not-a-key') && !html.installplan.includes('made-up manifest text'));

const PORT = Number(process.env.SMOKE_PORT || 5366);
const OUT = process.env.KINDS_OUT || '';   // screenshots of each list and one detail of each, dark and light, when set
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); process.exit(failed ? 1 : 0); }
let browser;
try { browser = await pw.chromium.launch(); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); process.exit(failed ? 1 : 0); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for the OS */ } };

async function open(theme, pages) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try { localStorage.setItem('whatsNewLastSeen', '99.0.0'); localStorage.setItem('app-theme', JSON.stringify(theme)); localStorage.setItem('diagnosticsReportsDirectory', '/tmp/mustgather-kinds'); localStorage.removeItem('diagnostics-page-session'); } catch { /* storage off */ }
  }, { theme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.6', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: [{ name: report.name, path: report.path, type: report.type, modified: report.modified }] } }));
  await context.route('http://localhost:8080/get_tabs', (r) => r.fulfill({ json: { tabs: report.tabs, report_type: report.type, directory: report.path } }));
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: read('backend/static/styles.css') }));
  await context.route('http://localhost:8080/load_tab', async (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } const key = body.sub_tab || body.tab; r.fulfill({ json: { html: pages[key] || `<div class="panel rounded-lg shadow-sm"><p>${key} (not rendered)</p></div>` } }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  await clickButton(page, 'Tools'); await sleep(400); await clickButton(page, 'Diagnostics'); await sleep(600);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name) && el.offsetParent); if (!b) return false; b.click(); return true; }, report.name, { timeout: 20000 }).then(() => true).catch(() => false);
  await page.waitForFunction(() => document.querySelectorAll('div.cursor-pointer span').length > 3, null, { timeout: 20000 }).catch(() => {});
  await sleep(400);
  return { context, page, errors, opened };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label && el.offsetParent); if (!b) return false; b.click(); return true; }, label);
const clickSidebar = (page, label, after) => page.evaluate(({ label, after }) => { const all = Array.from(document.querySelectorAll('div.cursor-pointer span')); const from = after ? all.findIndex((el) => el.textContent.trim() === after) + 1 : 0; const s = all.slice(from).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, { label, after });
const expandGroup = (page, label) => page.evaluate((label) => { const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); const row = span && span.closest('div.cursor-pointer').parentElement; const btn = row && row.querySelector('button[title="Expand"]'); if (btn) { btn.click(); return 'expanded'; } return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron'; }, label);
async function frameFor(page, key) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$(`iframe[title="Diagnostics content"][data-tab="${key}"]`);
    if (h) { const f = await h.contentFrame(); if (f) { try { if (await f.evaluate(() => document.readyState === 'complete' && !!document.querySelector('#diagnostics-content'))) return f; } catch { /* navigating */ } } }
    await sleep(250);
  }
  return null;
}
async function openTab(page, group, label, key) {
  await expandGroup(page, group); await sleep(200); await clickSidebar(page, label, group);
  const frame = await frameFor(page, key);
  if (frame) await sleep(900);
  return frame;
}
async function frameWidth(page, fw) {
  await page.evaluate(() => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.evaluate((fw) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); f.style.width = fw >= 1360 ? f.dataset.w : fw + 'px'; }, fw);
  await sleep(600);
}
// nothing reaches past the frame's right edge, except inside a scroll box of its own
const overflow = (frame) => frame.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const bad = [];
  const view = document.querySelector('.ui-detail:not([hidden])') || document.body;
  view.querySelectorAll('*').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (r.right > w + 1) {
      let clip = null;
      for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX)) { clip = p; break; } }
      if (!clip || clip.getBoundingClientRect().right > w + 1) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : '') + ' right ' + Math.round(r.right));
    }
  });
  return { w, pageOver: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 6) };
});
const setField = (frame, id, value) => frame.evaluate(({ id, value }) => { const f = document.getElementById(id); if (f.type === 'checkbox') { f.checked = !!value; f.dispatchEvent(new Event('change', { bubbles: true })); } else { f.value = value; f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); } }, { id, value });
const jsonText = async (frame, title) => {
  const openIt = (title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); if (!sec) return false; sec.open = true; sec.dispatchEvent(new Event('toggle')); return true; };
  if (!(await frame.evaluate(openIt, title))) return '';
  await sleep(700);
  return frame.evaluate((title) => { const sec = Array.from(document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim() === title); return Array.from(sec.querySelectorAll('.ui-code-line-text')).map((l) => l.textContent).join('\n'); }, title);
};
const titled = (f, title) => (f ? f.waitForFunction((title) => { const v = document.querySelector('.ui-detail:not([hidden])'); return !!v && v.querySelector('.ui-detail-title').textContent === title; }, title, { timeout: 30000 }).then(() => true).catch(() => false) : false);
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: path.join(OUT, name), fullPage: false }); };
// the list as the user reads it: the header, every row's cells (a badge with its kind), the status line, the strip
const list = (frame) => frame.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('#kind-table-body tr'));
  const ns = document.getElementById('kindNamespaceFilter');
  return {
    cols: Array.from(document.querySelectorAll('#kindListPanel thead th')).map((t) => t.textContent.trim()),
    rows: rows.map((r) => Array.from(r.cells).map((c) => c.textContent.trim())),
    badges: rows.map((r) => { const b = r.querySelector('.ui-badge'); return (Array.from(b.classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ':' + b.textContent.trim(); }),
    why: rows.map((r) => r.querySelector('.ui-badge').title),
    keys: rows.map((r) => r.getAttribute('data-detail')),
    count: document.getElementById('filteredKindCount').textContent, hidden: document.getElementById('kindListPanel').hidden,
    strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding-title')).map((f) => f.textContent.trim()),
    namespaces: ns ? Array.from(ns.options).map((o) => o.textContent) : null,
    pagerHidden: document.getElementById('kindPaginationControls').hidden,
    sorted: Array.from(document.querySelectorAll('#kindListPanel thead th')).filter((t) => t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none').map((t) => t.textContent.trim()),
    search: document.getElementById('kindSearchInput').getAttribute('aria-label'), only: document.querySelector('label[for="kind-only-problematic"]').textContent.trim(),
  };
});
const detail = (frame) => frame.evaluate(() => {
  const v = document.querySelector('.ui-detail:not([hidden])');
  if (!v) return { open: false };
  const section = (name) => Array.from(v.querySelectorAll('details.ui-detail-section')).find((d) => d.querySelector('summary').textContent.trim().startsWith(name));
  const kv = {}; const sum = section('Summary'); if (sum) sum.querySelectorAll('.ui-kv > div').forEach((d) => { kv[d.querySelector('dt').textContent] = d.querySelector('dd').textContent.trim(); });
  const tables = {};
  v.querySelectorAll('details.ui-detail-section').forEach((s) => { const t = s.querySelector('table.ui-table'); if (t) tables[s.querySelector('summary').textContent.trim().replace(/ \d+$/, '')] = Array.from(t.querySelectorAll('tbody tr')).map((r) => Array.from(r.cells).map((c) => { const b = c.querySelector('.ui-badge'); return (b ? '[' + (Array.from(b.classList).find((x) => x.startsWith('ui-badge-')) || '').replace('ui-badge-', '') + ']' : '') + c.textContent.trim(); }).join('|')); });
  const badge = v.querySelector('.ui-detail-badge');
  return {
    open: true, title: v.querySelector('.ui-detail-title').textContent, crumbs: Array.from(v.querySelectorAll('.ui-detail-crumb')).map((c) => c.textContent), badge: badge.textContent.trim(), badgeKind: (Array.from((badge.querySelector('.ui-badge') || badge).classList).find((c) => c.startsWith('ui-badge-')) || '').replace('ui-badge-', ''),
    actions: Array.from(v.querySelectorAll('.ui-detail-actions button')).map((b) => b.textContent.trim()), pos: v.querySelector('.ui-detail-pos').textContent,
    sections: Array.from(v.querySelectorAll('details.ui-detail-section > summary')).map((s) => s.textContent.trim()), findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((f) => f.textContent),
    kv, tables, wideLabels: sum ? Array.from(sum.querySelectorAll('.ui-kv > div > dt')).filter((dt) => dt.scrollWidth > dt.clientWidth + 1).map((dt) => dt.textContent) : [], links: Array.from(v.querySelectorAll('button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-tab'), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')),
    listHidden: document.getElementById('kindListPanel').hidden,
  };
});
const openDetail = async (frame, key, title) => { await frame.locator(`tr[data-detail="${key}"] > td:nth-child(2)`).click({ position: { x: 20, y: 10 } }); return titled(frame, title); };
// a cross-link of the open detail: click it, wait for the other tab's frame and its detail
const follow = async (page, frame, subTab, title) => {
  const clicked = await frame.evaluate((subTab) => { const b = document.querySelector(`.ui-detail:not([hidden]) details.ui-detail-section button.ui-link[data-sub-tab="${subTab}"]`); if (!b) return false; b.click(); return true; }, subTab);
  if (!clicked) return { clicked };
  let target = null, landed = false;
  for (let i = 0; i < 6 && !landed; i++) { target = await frameFor(page, subTab); landed = target ? await titled(target, title).catch(() => false) : false; }   // the frame is made anew on a tab change
  return { clicked, landed, d: landed ? await detail(target) : null };
};

try {
  for (const theme of ['dark', 'light']) {
    const { context, page, errors, opened } = await open(theme, html);
    check(`${theme}: the must-gather report opens`, opened);

    // ---- the sidebar
    for (const g of ['Workloads', 'Storage', 'Network']) { await expandGroup(page, g); await sleep(250); }
    const side = await page.evaluate(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).map((el) => el.textContent.trim()));
    const run = (labels) => labels.every((l, i) => side.indexOf(l) >= 0 && (i === 0 || side.indexOf(l, side.indexOf(labels[i - 1])) === side.indexOf(labels[i - 1]) + 1));
    check(`${theme}: the sidebar lists InstallPlan, CatalogSource, OperatorGroup, Job, CronJob and PersistentVolumeClaim after Subscription under Workloads`, run(['Subscription', 'InstallPlan', 'CatalogSource', 'OperatorGroup', 'Job', 'CronJob', 'PersistentVolumeClaim']) && side.indexOf('Workloads') < side.indexOf('Subscription'), side.join(','));
    check(`${theme}: Storage is a group after Workloads with PersistentVolume and StorageClass; Network starts with Service, Route, Ingress`, run(['Storage', 'PersistentVolume', 'StorageClass']) && side.indexOf('Storage') === side.indexOf('SCC') + 1 && side.indexOf('SCC') === side.indexOf('PersistentVolumeClaim') + 1 && run(['Network', 'Service', 'Route', 'Ingress']), side.join(','));

    for (const p of RUN) {
      const frame = await openTab(page, p.group, p.label, p.key);
      check(`${theme}: ${p.label}: the page renders in the frame`, !!frame);
      if (!frame) continue;
      await shot(page, `${p.key}-list-1360-${theme}.png`);
      let l = await list(frame);
      check(`${theme}: ${p.label} list: the columns (${p.cols.replace(/,/g, ', ')}); the planted objects, the flagged ones first (bad, then warn), then by ${p.cluster ? 'name' : 'namespace and name'}`,
        l.cols.join(',') === p.cols && l.keys.join(',') === p.keys.join(',') && l.count === `${p.keys.length} of ${p.keys.length} ${p.plural}` && !l.hidden && (!p.first || l.rows[0].join('|') === p.first), JSON.stringify({ cols: l.cols, keys: l.keys, count: l.count, first: l.rows[0] }));
      check(`${theme}: ${p.label} list: the status is the shared badge with the reason as its title; the Findings strip names the flagged objects; ${p.cluster ? 'a cluster-scoped kind has no namespace select' : 'the namespace select lists the namespaces'}; the search field is named after the page`,
        l.badges[0] === p.badge && l.why[0].length > 0 && l.strip.join('|') === p.strip.join('|') && (p.cluster ? l.namespaces === null : l.namespaces[0] === 'All' && l.namespaces.length >= 2) && l.search === `Search ${p.plural}` && l.sorted.length === 1, JSON.stringify({ b: l.badges[0], s: l.strip, n: l.namespaces, search: l.search, sorted: l.sorted }));
      await setField(frame, 'kindSearchInput', p.search[0]); const found = await list(frame);
      await setField(frame, 'kindSearchInput', 'no-such-thing'); const none = (await list(frame)).rows.length; await setField(frame, 'kindSearchInput', '');
      await setField(frame, 'kind-only-problematic', true); const onlyBad = await list(frame); await setField(frame, 'kind-only-problematic', false);
      check(`${theme}: ${p.label} list: the search finds by any cell (any case) and the status says the filter; nothing matches nothing; "${l.only}" leaves the flagged ones`,
        found.keys.join(',') === p.search[1] && found.count.includes(`filter: search "${p.search[0]}"`) && none === 0 && onlyBad.keys.join(',') === p.keys.slice(0, p.problems).join(',') && onlyBad.count.startsWith(`${p.problems} of ${p.keys.length} `) && onlyBad.count.includes(' · filter: '), JSON.stringify({ found: found.keys, c: found.count, none, onlyBad: onlyBad.keys, oc: onlyBad.count }));
      if (!p.cluster) {
        const nsName = p.keys[0].split('/')[0];
        await setField(frame, 'kindNamespaceFilter', nsName); const inNs = (await list(frame)).keys; await setField(frame, 'kindNamespaceFilter', '');
        check(`${theme}: ${p.label} list: the namespace select filters the list`, inNs.length > 0 && inNs.every((k) => k.startsWith(nsName + '/')) && inNs.length === p.keys.filter((k) => k.startsWith(nsName + '/')).length, JSON.stringify(inNs));
      }
      await frame.evaluate(() => window.sortKindBy('name')); const byName = (await list(frame)).keys.map((k) => k.split('/').pop());
      await frame.evaluate(() => window.sortKindBy('name')); const byNameDesc = (await list(frame)).keys.map((k) => k.split('/').pop());
      await frame.evaluate(() => window.sortKindBy('age')); const byAge = await list(frame);
      await frame.evaluate(() => window.sortKindBy('state'));
      const sortedNames = p.keys.map((k) => k.split('/').pop()).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
      check(`${theme}: ${p.label} list: a header click sorts (Name; again: reversed; Age), the marker follows; the status header returns to the worst first`,
        byName.join(',') === sortedNames.join(',') && byNameDesc.join(',') === sortedNames.slice().reverse().join(',') && byAge.sorted.join() === 'Age' && (await list(frame)).keys.join(',') === p.keys.join(','), JSON.stringify({ byName, byNameDesc, s: byAge.sorted }));
      check(`${theme}: ${p.label} list: the rows fit one page: no pager drawn`, l.pagerHidden);
      for (const fw of [1360, 420]) {
        await frameWidth(page, fw);
        const o = await overflow(frame);
        check(`${theme}: the ${p.label} list has no horizontal overflow at ${fw}`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      }
      await frameWidth(page, 1360);

      // ---- the detail: a real mouse click on the row
      const name = p.detail.key.split('/').pop();
      const shown = await openDetail(frame, p.detail.key, name);
      const d = await detail(frame);
      check(`${theme}: ${p.label} detail: a click on a row opens the shared detail page - the title, the breadcrumb ${p.plural} / ${p.cluster ? '' : 'namespace / '}name, the verdict as the badge, the quick actions; the list is hidden`,
        shown && d.open && d.title === name && d.crumbs.join('/') === [p.plural, ...p.detail.key.split('/')].join('/') && d.badge === p.detail.badge && d.badgeKind === p.detail.kind && d.actions.join(',') === p.detail.actions && d.listHidden, JSON.stringify({ t: d.title, c: d.crumbs, b: d.badge, k: d.badgeKind, a: d.actions }));
      if (!d.open) continue;
      check(`${theme}: ${p.label} detail: the sections in the order of every detail - Summary, the page's tables, then the shared ones, the JSON last (${p.detail.sections.join(', ')})`,
        p.detail.sections.every((s) => d.sections.includes(s)) && p.detail.sections.map((s) => d.sections.indexOf(s)).every((x, i, a) => i === 0 || x > a[i - 1]) && d.sections[0] === 'Summary' && d.sections[d.sections.length - 1] === `${p.label} JSON`, d.sections.join(' | '));
      check(`${theme}: ${p.label} detail: its own Findings ${p.detail.finding ? 'lead with the flag' : 'carry no flag'}`, p.detail.findings ? p.detail.findings.every((f) => d.findings.includes(f)) && d.findings[0] === p.detail.findings[0] : (p.detail.finding ? d.findings[0] === p.detail.finding : !d.findings.some((f) => /missed|Suspended/.test(f))), d.findings.join(' | '));
      check(`${theme}: ${p.label} detail: the Summary${p.cluster ? '' : ' (with the namespace)'} and Created; no label runs into its value`, Object.entries(p.detail.kv).every(([k, v]) => d.kv[k] === v) && (p.cluster ? !('Namespace' in d.kv) : d.kv.Namespace === p.detail.key.split('/')[0]) && /before the gather\)$/.test(d.kv.Created || '') && d.wideLabels.length === 0, JSON.stringify({ kv: d.kv, wide: d.wideLabels }));
      if (p.detail.table) check(`${theme}: ${p.label} detail: the ${p.detail.table[0]} table in the shared table, a status as the shared badge`, (d.tables[p.detail.table[0]] || []).includes(p.detail.table[1]), JSON.stringify(d.tables));
      const text = await jsonText(frame, `${p.label} JSON`);
      // (the viewer masks a value whose key looks like a credential's, so its text is read as text, not parsed)
      check(`${theme}: ${p.label} detail: the JSON viewer shows the whole object (kind, metadata${p.key === 'storageclass' ? ', provisioner' : ', spec, status'}) and none of the parser's own keys`,
        text.startsWith('{') && text.includes(`"kind": "${p.label}"`) && text.includes(`"name": "${name}"`) && (p.key === 'storageclass' ? text.includes('"provisioner": "csi.example.test"') : /\n {2}"spec": \{/.test(text) && /\n {2}"status": \{/.test(text))
        && !/\n {2}"_/.test(text) && !text.includes('"_detail"') && !text.includes('"_row"'), text.slice(0, 300));
      if (p.key === 'installplan') check(`${theme}: InstallPlan detail: the manifests of the steps are left out of the JSON, their size kept`, (text.match(/"manifest": "\(.+, not shown\)"/g) || []).length === 2 && !text.includes('made-up manifest text'), text.slice(0, 200));
      await frame.evaluate(() => { document.querySelectorAll('.ui-detail:not([hidden]) details.ui-detail-section').forEach((s) => { s.open = !/JSON$/.test(s.querySelector('summary').textContent.trim()); }); window.scrollTo(0, 0); const sc = document.scrollingElement; if (sc) sc.scrollTop = 0; }); await sleep(400);
      await shot(page, `${p.key}-detail-1360-${theme}.png`);
      for (const fw of [1360, 420]) {
        await frameWidth(page, fw);
        const o = await overflow(frame);
        check(`${theme}: the ${p.label} detail has no horizontal overflow at ${fw} with every section open`, !o.pageOver && o.bad.length === 0, JSON.stringify(o));
      }
      await frameWidth(page, 1360);
      await frame.evaluate(() => window.diagDetail.back()); await sleep(500);
      const back = await frame.evaluate(() => ({ list: !document.getElementById('kindListPanel').hidden, detail: document.getElementById('kindDetail').hidden, rows: document.querySelectorAll('#kind-table-body tr').length, focused: document.activeElement && document.activeElement.getAttribute('data-detail') }));
      check(`${theme}: ${p.label} detail: Back returns to the list, the opened row focused`, back.list && back.detail && back.rows === p.keys.length && back.focused === p.detail.key, JSON.stringify(back));
    }

    // ================================================================ the cross-links
    if (!ONLY) {
      // a Route's private key is masked in what the page shows
      let frame = await openTab(page, 'Network', 'Route', 'route');
      await openDetail(frame, 'payments-demo/payments', 'payments');
      let d = await detail(frame);
      const routeJson = await jsonText(frame, 'Route JSON');
      check(`${theme}: Route detail: a valid certificate is said with its end, the private key is masked in the Summary and in the JSON; the Service is a link`,
        d.badge === 'Admitted' && d.badgeKind === 'ok' && d.kv['Not after'] === '2028-01-01 12:00:00 (445 days left)' && d.kv['Private key'] === 'masked (never shown)' && /"key": "•••• \(\d+ bytes\)"/.test(routeJson) && !routeJson.includes('not-a-key')
        && d.links.includes('payments-api|network|service|detail=payments-demo/payments-api'), JSON.stringify({ kv: d.kv, links: d.links }));
      let f = await follow(page, frame, 'service', 'payments-api');
      check(`${theme}: Route detail: the Service's link opens Network > Service on that Service's detail, where its endpoints are listed and its Routes link back`,
        f.clicked && f.landed && f.d.badge === 'OK' && (f.d.tables.Endpoints || []).length === 2 && f.d.links.includes('payments|network|route|detail=payments-demo/payments') && f.d.links.some((x) => x.endsWith('|workloads|pod|detail=payments-demo/payments-api-5f6d7c8b9-uvwxy')), JSON.stringify(f));
      // a claim's volume: a link into another group
      frame = await openTab(page, 'Workloads', 'PersistentVolumeClaim', 'persistentvolumeclaim');
      await openDetail(frame, 'payments-demo/data-postgres-demo-0', 'data-postgres-demo-0');
      d = await detail(frame);
      check(`${theme}: PersistentVolumeClaim detail: a bound claim links its volume and its class, and lists the pod that mounts it`, d.badge === 'Bound' && d.links.includes('pv-demo-0001|storage|persistentvolume|detail=pv-demo-0001') && d.links.includes('example-fast|storage|storageclass|detail=example-fast')
        && (d.tables['Mounted by'] || []).join() === 'postgres-demo-0', JSON.stringify({ links: d.links, t: d.tables }));
      f = await follow(page, frame, 'persistentvolume', 'pv-demo-0001');
      check(`${theme}: PersistentVolumeClaim detail: the volume's link opens Storage > PersistentVolume on that volume, which links the claim back`, f.clicked && f.landed && f.d.badge === 'Bound' && f.d.links.includes('payments-demo/data-postgres-demo-0|workloads|persistentvolumeclaim|detail=payments-demo/data-postgres-demo-0'), JSON.stringify(f));
      // a Subscription's install plan and catalog
      frame = await openTab(page, 'Workloads', 'Subscription', 'subscription');
      await frame.evaluate(() => window.diagLinks.applyQuery('detail=demo-app/example-cache-operator'));
      await titled(frame, 'example-cache-operator');
      const subLinks = await frame.evaluate(() => Array.from(document.querySelectorAll('.ui-detail:not([hidden]) button.ui-link[data-tab]')).map((b) => [b.textContent.trim(), b.getAttribute('data-sub-tab'), b.getAttribute('data-query')].join('|')));
      check(`${theme}: Subscription detail: the install plan and the catalog that are in the gather are links`, subLinks.includes('install-x4k9q|installplan|detail=demo-app/install-x4k9q') && subLinks.includes('example-catalog in demo-app|catalogsource|detail=demo-app/example-catalog'), JSON.stringify(subLinks));
      f = await follow(page, frame, 'installplan', 'install-x4k9q');
      check(`${theme}: Subscription detail: the install plan's link opens Workloads > InstallPlan on the plan that waits for approval`, f.clicked && f.landed && f.d.badge === 'RequiresApproval' && f.d.badgeKind === 'warn', JSON.stringify(f));
      frame = await openTab(page, 'Workloads', 'Subscription', 'subscription');
      await frame.evaluate(() => window.diagLinks.applyQuery('detail=payments-demo/example-backup-operator'));
      await titled(frame, 'example-backup-operator');
      const lost = await frame.evaluate(() => { const v = document.querySelector('.ui-detail:not([hidden])'); return { findings: Array.from(v.querySelectorAll('.ui-finding-title')).map((x) => x.textContent), links: Array.from(v.querySelectorAll('button.ui-link[data-sub-tab="installplan"], button.ui-link[data-sub-tab="catalogsource"]')).length }; });
      check(`${theme}: Subscription detail: a catalog and an install plan that are not in the gather are findings of the detail, and plain text (no dead link)`, lost.findings.includes('CatalogSource missing') && lost.findings.includes('InstallPlan missing') && lost.links === 0, JSON.stringify(lost));
    }
    check(`${theme}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---- a gather without any of these kinds: each page's Findings strip alone
  if (renBare.status === 0) {
    const { context, page, errors } = await open('light', bareHtml);
    for (const p of RUN) {
      const frame = await openTab(page, p.group, p.label, p.key);
      const e = frame ? await frame.evaluate(() => ({ hidden: document.getElementById('kindListPanel').hidden, shown: !!document.getElementById('kindListPanel').offsetParent, strip: Array.from(document.querySelectorAll('#diagnostics-content > .ui-findings .ui-finding')).map((f) => f.textContent.replace(/\s+/g, ' ').trim()), detail: document.getElementById('kindDetail').hidden })) : null;
      check(`light: ${p.label} over a gather without any: the Findings strip alone says there is none and where the parser looked; no empty table`,
        !!e && e.hidden && !e.shown && e.detail && e.strip.length === 1 && e.strip[0].includes(`No ${p.plural} in this must-gather`) && e.strip[0].includes(p.cluster ? 'cluster-scoped-resources/' : 'namespaces/*/'), JSON.stringify(e));
      if (p.key === 'service') await shot(page, 'service-empty-1360-light.png');
    }
    check('light: no page error on the empty pages', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await stop();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
