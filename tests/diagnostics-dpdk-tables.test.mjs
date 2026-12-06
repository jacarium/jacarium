#!/usr/bin/env node
/**
 * The tables of Diagnostics > OpenStack > DPDK (backend/templates/tabs/
 * sosreport_openstack_dpdk.html) inside the REAL app's diagnostics frame:
 * Instances, Open vSwitch Interfaces, PMD Queue Statistics, PMD Thread
 * Performance.
 *
 * THE REPORT: the Instances table ran far past its box with no scrollbar to
 * be seen, vCPU Pinning (one badge per vCPU) stretched it, and vCPUs, RAM,
 * Disk, Created, User, Project and Root Image were a dash in every row.
 *
 * WHAT IS CHECKED
 *   parser (backend venv, synthetic domain XML): the nova metadata is read
 *   under either namespace version (1.0 and 1.1; a fixed 1.1 left every
 *   flavor / owner / image field empty on a 1.0 report), an instance whose
 *   <vcpupin cpuset> is a range or a list is kept (int() on it dropped the
 *   instance), the pinning summary names the count and the NUMA node(s),
 *   <memory unit> is honoured.
 *
 *   static: the four tables sit in the shared table box (.ui-table-wrap) and
 *   opt in to data-hide-empty; the template defines no table or scrollbar
 *   style of its own; the stylesheet hands the box's scrollbar back to the
 *   ::-webkit-scrollbar rules where they exist.
 *
 *   live (Vite from this checkout + playwright-core's Chromium started
 *   WITH its scrollbars: headless hides them by default; the backend calls
 *   on localhost:8080 are answered by routes from HTML rendered by tests/
 *   helpers/diagnostics-render.py over synthetic reports written here, so
 *   the user's own app is never touched), dark and light, in a window of
 *   1920, 1410 and 1160 px (the frame: 1520, 1010 and 760) and in a 420 px
 *   frame (the stacked rows):
 *     - every table fits its box or its box shows a real scrollbar (a
 *       gutter with a size, not an overlay bar that paints only mid-scroll);
 *     - no content column is wider than 460 px (the one flexible column,
 *       Name, takes what the box has left), vCPU Pinning under 240 px;
 *     - vCPU Pinning is one line ("16 pinned · NUMA 0"), the whole mapping
 *       in its tooltip and, as the page's CPU badges, in the row's details;
 *     - a column with no value in any row is out, the line under the table
 *       counts and names it, Show brings it back, Hide takes it out again;
 *       a table without data-hide-empty keeps its columns (the opt-in);
 *     - memory reads in the largest binary unit ("62.5 GiB") through the
 *       frame's one formatter (the Processes table's), the exact KiB in the
 *       tooltip, and the column sorts by the real value;
 *     - the search filters an instance with its details;
 *     - the shared component probes of tests/helpers/diagnostics-probe.mjs
 *       (the ones the every-tab run uses, whose mock report has no
 *       instance) pass on the filled tables: every table fits its box, the
 *       hidden columns open from a row, one sort marker that agrees with
 *       the rows, nested tables and panels inside their box, the rows open
 *       by click and keyboard.
 * Screenshots go to DPDK_OUT (or a temp dir).
 *
 * Synthetic data only: documentation address ranges (192.0.2.0/24,
 * 2001:db8::/32), made-up names and ids.
 *
 * SKIPS (exit 0) without playwright-core / Chromium, without backend/venv,
 * or with SKIP_BROWSER_TESTS set (the parser and static parts still run when
 * the venv is there).
 * Run: node tests/diagnostics-dpdk-tables.test.mjs   (SMOKE_PORT=<port> for the dev server)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { tablesFit, hiddenColumns, headerButtons, nestedTables, panelClipping, exerciseXrows, exerciseSort } from './helpers/diagnostics-probe.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 900) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const finish = () => { console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed'); process.exit(failed ? 1 : 0); };

// ---------------------------------------------------------------------------
// The synthetic reports
// ---------------------------------------------------------------------------
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOVA = (v) => `http://openstack.org/xmlns/libvirt/nova/${v}`;
/** One libvirt domain as nova writes it. meta: null (no nova metadata at all) or { ns, name, flavor, vcpus, ram, disk, ports }. */
function domainXml({ id, meta, memoryKib, pins = [], pinRange = null, hugepage = null, ifaces = 2 }) {
  const m = meta ? `  <metadata>
    <nova:instance xmlns:nova="${NOVA(meta.ns)}">
      <nova:package version="20.6.2"/>
      <nova:name>${meta.name}</nova:name>
      <nova:creationTime>2026-09-0${1 + (id % 9)} 10:0${id % 10}:00</nova:creationTime>
      <nova:flavor name="${meta.flavor}">
        <nova:memory>${meta.ram}</nova:memory>
        <nova:disk>${meta.disk}</nova:disk>
        <nova:swap>0</nova:swap>
        <nova:ephemeral>0</nova:ephemeral>
        <nova:vcpus>${meta.vcpus}</nova:vcpus>
      </nova:flavor>
      <nova:owner>
        <nova:user uuid="${uuid(9000 + id)}">operator-${id}</nova:user>
        <nova:project uuid="${uuid(8000 + id)}">telco-lab-${id % 2}</nova:project>
      </nova:owner>
      <nova:root type="image" uuid="${uuid(7000 + id)}"/>
${meta.ports ? `      <nova:ports>
${Array.from({ length: meta.ports }, (_, k) => `        <nova:port uuid="${uuid(6000 + id * 10 + k)}">
          <nova:ip type="fixed" address="192.0.2.${10 + id * 4 + k}" ipVersion="4"/>
          <nova:ip type="fixed" address="2001:db8::${(10 + id * 4 + k).toString(16)}" ipVersion="6"/>
        </nova:port>`).join('\n')}
      </nova:ports>` : ''}
    </nova:instance>
  </metadata>` : '';
  const cputune = pins.length || pinRange ? `  <cputune>
${pinRange ? Array.from({ length: pinRange.vcpus }, (_, v) => `    <vcpupin vcpu='${v}' cpuset='${pinRange.cpuset}'/>`).join('\n') : pins.map((cpu, v) => `    <vcpupin vcpu='${v}' cpuset='${cpu}'/>`).join('\n')}
    <emulatorpin cpuset='2-3'/>
  </cputune>` : '';
  return `<domain type='kvm'>
  <name>instance-${String(id).padStart(8, '0')}</name>
  <uuid>${uuid(id)}</uuid>
${m}
  <memory unit='KiB'>${memoryKib}</memory>
  <currentMemory unit='KiB'>${memoryKib}</currentMemory>
${hugepage ? `  <memoryBacking><hugepages><page size='${hugepage.size}' unit='KiB' nodeset='${hugepage.node}'/></hugepages></memoryBacking>` : ''}
  <vcpu placement='static'>${pins.length || (pinRange ? pinRange.vcpus : 2)}</vcpu>
${cputune}
  <devices>
    <disk type='file' device='disk'>
      <source file='/var/lib/nova/instances/${uuid(id)}/disk'/>
      <target dev='vda' bus='virtio'/>
    </disk>
    <disk type='file' device='cdrom'>
      <source file='/var/lib/nova/instances/${uuid(id)}/disk.config'/>
      <target dev='sda' bus='sata'/>
    </disk>
${Array.from({ length: ifaces }, (_, k) => `    <interface type='vhostuser'>
      <mac address='52:54:00:00:${String(id).padStart(2, '0')}:0${k}'/>
      <source type='unix' path='/var/lib/vhost_sockets/vhu${String(id).padStart(4, '0')}abcd-0${k}' mode='server'/>
      <target dev='vhu${String(id).padStart(4, '0')}abcd-0${k}'/>
      <model type='virtio'/>
      <driver queues='8' rx_queue_size='1024' tx_queue_size='1024'/>
    </interface>`).join('\n')}
  </devices>
</domain>
`;
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// 96 CPUs on two sockets, hyper-threaded: node 0 = 0-23,48-71, node 1 = 24-47,72-95
const LSCPU = ['Architecture:        x86_64', 'CPU(s):              96', 'Thread(s) per core:  2', 'Core(s) per socket:  24', 'Socket(s):           2', 'NUMA node(s):        2', 'Vendor ID:           GenuineExample', 'Model name:          Example CPU 6000 @ 2.40GHz', 'NUMA node0 CPU(s):   0-23,48-71', 'NUMA node1 CPU(s):   24-47,72-95', ''].join('\n');
const CPUINFO = range(0, 95).map((cpu) => `processor\t: ${cpu}\nphysical id\t: ${Math.floor((cpu % 48) / 24)}\ncore id\t\t: ${cpu % 24}\n`).join('\n') + '\n';
const PMD_CORES = [[0, 2], [0, 50], [1, 26], [1, 74]];
const PMD_STATS = PMD_CORES.map(([numa, core], i) => `pmd thread numa_id ${numa} core_id ${core}:
  packets received: ${123456789012 + i * 1000}
  packet recirculations: ${98765432 + i}
  avg. datapath passes per packet: 1.00
  emc hits: ${88888888888 + i}
  smc hits: 0
  megaflow hits: ${4444444444 + i}
  avg. subtable lookups per megaflow hit: 1.23
  miss with success upcall: ${1234 + i}
  miss with failed upcall: 0
  avg. packets per output batch: 12.34
  idle cycles: ${987654321098765 + i} (${61 + i}.21%)
  processing cycles: ${123456789012345 + i} (${38 - i}.79%)
  avg cycles per packet: 9000.12 (1111111111111110/123456789012)
  avg processing cycles per packet: 1000.45 (123456789012345/123456789012)
`).join('');
const PMD_RXQ = PMD_CORES.map(([numa, core], i) => `pmd thread numa_id ${numa} core_id ${core}:
  isolated : false
  port: dpdk${i % 2}             queue-id:  ${i} (enabled)   pmd usage: ${20 + i * 5} %
  port: vhu0001abcd-0${i % 2}    queue-id:  ${i} (enabled)   pmd usage: ${5 + i} %
  overhead:  ${i} %
`).join('');
const PMD_PERF = PMD_CORES.map(([numa, core], i) => `pmd thread numa_id ${numa} core_id ${core}:

  Iterations:        ${9876543210 + i}  (0.12 us/it)
  - Used TSC cycles: ${2222222222222222 + i}  (100.0 % of total cycles)
  - idle iterations: ${9000000000 + i}  ( 61.2 % of used cycles)
  - busy iterations: ${876543210 + i}  ( 38.8 % of used cycles)
  Rx packets:        ${123456789012 + i}  (2345 Kpps, 1000 cycles/pkt)
  Datapath passes:   ${123456789012 + i}  (1.00 passes/pkt)
  - EMC hits:        ${88888888888 + i}  ( 72.0 %)
  - SMC hits:                 0  (  0.0 %)
  - Megaflow hits:   ${4444444444 + i}  (  3.6 %, 1.23 subtbl lookups/hit)
  - Upcalls:              ${1234 + i}  (  0.0 %, 0.0 us/upcall)
  - Lost upcalls:             0  (  0.0 %)
  Tx packets:        ${123456789000 + i}  (2345 Kpps)
  Tx batches:        ${10000000000 + i}  (12.34 pkts/batch)
`).join('\n');
const OVS_IFACES = ['dpdk0', 'dpdk1', 'vhu0001abcd-00', 'vhu0001abcd-01', 'br-int'].map((name, i) => [
  `_uuid               : ${uuid(500 + i)}`, 'admin_state         : up', `link_state          : up`, `mac_in_use          : "52:54:00:aa:00:0${i}"`, `mtu                 : ${name.startsWith('dpdk') ? 9000 : 1500}`,
  `name                : ${name.includes('-') ? `"${name}"` : name}`, 'external_ids        : {}',
  `statistics          : {ovs_rx_qos_drops=0, ovs_tx_retries=${i}, rx_bytes=${99999999999 + i}, rx_dropped=${i * 3}, rx_errors=0, rx_missed_errors=${i}, rx_packets=${123456789012 + i}, tx_bytes=${88888888888 + i}, tx_dropped=0, tx_packets=${123456789000 + i}}`,
  `status              : {driver_name=net_example${name.startsWith('dpdk') ? ', numa_id="0"' : ''}}`, `type                : ${name.startsWith('dpdk') ? 'dpdk' : name.startsWith('vhu') ? 'dpdkvhostuserclient' : 'internal'}`,
].join('\n')).join('\n\n') + '\n';
const NODE0 = range(4, 11).concat(range(52, 59));   // 16 host CPUs, all on node 0
const INSTANCES = {
  // nova 1.0 (the older releases): no <nova:ports>; one instance pinned to a cpuset range, one unpinned
  train: [
    { id: 1, meta: { ns: '1.0', name: 'vnf-01-fastpath', flavor: 'dpdk.xlarge', vcpus: 16, ram: 64000, disk: 80 }, memoryKib: 65536000, pins: NODE0, hugepage: { size: 1048576, node: 0 }, ifaces: 3 },
    { id: 2, meta: { ns: '1.0', name: 'vnf-02-fastpath', flavor: 'dpdk.large', vcpus: 8, ram: 16384, disk: 40 }, memoryKib: 16777216, pins: range(12, 15).concat(range(24, 27)), hugepage: { size: 1048576, node: 0 } },
    { id: 3, meta: { ns: '1.0', name: 'vnf-03-shared', flavor: 'general.medium', vcpus: 4, ram: 4096, disk: 20 }, memoryKib: 4194304, pinRange: { vcpus: 4, cpuset: '28-31,76-79' }, hugepage: { size: 2048, node: 1 } },
    { id: 4, meta: { ns: '1.0', name: 'vnf-04-jump', flavor: 'general.tiny', vcpus: 1, ram: 512, disk: 1 }, memoryKib: 524288, ifaces: 1 },
  ],
  // domains without nova metadata at all: the flavor / owner / image columns have no value in any row
  bare: [
    { id: 1, meta: null, memoryKib: 65536000, pins: NODE0, hugepage: { size: 1048576, node: 0 }, ifaces: 3 },
    { id: 2, meta: null, memoryKib: 16777216, pins: range(12, 19), hugepage: { size: 1048576, node: 0 } },
    { id: 3, meta: null, memoryKib: 2147483648, pins: range(24, 47).concat(range(72, 95)), hugepage: { size: 1048576, node: 1 } },
  ],
  // nova 1.1 with ports and addresses: every column has a value, and 12 instances
  full: range(1, 12).map((id) => ({ id, meta: { ns: '1.1', name: `vnf-dpdk-fastpath-with-a-long-name-${String(id).padStart(2, '0')}`, flavor: 'dpdk.xlarge.hugepages', vcpus: 16, ram: 65536, disk: 80, ports: 3 }, memoryKib: 67108864, pins: NODE0.map((c) => c + (id % 2) * 24), hugepage: { size: 1048576, node: id % 2 }, ifaces: 3 })),
};
const REPORT_NAME = (kind) => `sosreport-compute-${kind}-2026-10-13-dpdkfix`;
function writeReport(work, kind) {
  const dir = path.join(work, REPORT_NAME(kind));
  const put = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  put('proc/cmdline', 'BOOT_IMAGE=/vmlinuz root=/dev/mapper/rhel-root ro isolcpus=2-47,50-95 nohz_full=2-47,50-95 rcu_nocbs=2-47,50-95 default_hugepagesz=1GB hugepagesz=1G hugepages=320 iommu=pt\n');
  put('proc/cpuinfo', CPUINFO);
  put('sos_commands/processor/lscpu', LSCPU);
  put('sos_commands/host/hostnamectl_status', '   Static hostname: compute-0.example.test\n  Operating System: Example Linux 9\n            Kernel: Linux 5.14.0-example\n      Architecture: x86-64\n');
  put('sos_commands/openvswitch/ovs-vsctl_-t_5_get_Open_vSwitch_._other_config', '{dpdk-init="true", dpdk-socket-mem="4096,4096", pmd-cpu-mask="4000004000004000004"}\n');
  put('sos_commands/openvswitch/ovs-appctl_dpif-netdev.pmd-stats-show', PMD_STATS);
  put('sos_commands/openvswitch/ovs-appctl_dpif-netdev.pmd-rxq-show', PMD_RXQ);
  put('sos_commands/openvswitch/ovs-appctl_dpif-netdev.pmd-perf-show', PMD_PERF);
  put('sos_commands/openvswitch/ovs-vsctl_-t_5_list_interface', OVS_IFACES);
  for (const inst of INSTANCES[kind]) put(`etc/libvirt/qemu/instance-${String(inst.id).padStart(8, '0')}.xml`, domainXml(inst));
  return dir;
}

// ---------------------------------------------------------------------------
// Static
// ---------------------------------------------------------------------------
{
  const tpl = fs.readFileSync(path.join(REPO, 'backend', 'templates', 'tabs', 'sosreport_openstack_dpdk.html'), 'utf8');
  const ids = ['ovs-interface-table', 'pmd-stats-table', 'pmd-perf-table', 'instance-table'];
  const boxed = ids.filter((id) => new RegExp(`<div class="ui-table-wrap">\\s*<table id="${id}" class="ui-table" data-hide-empty>`).test(tpl));
  check('the four DPDK tables sit in the shared table box (.ui-table-wrap) and opt in to data-hide-empty', boxed.length === 4, 'only ' + boxed.join(', '));
  check('the template has no legacy .overflow-x-auto wrapper, no table / scrollbar style of its own', !/overflow-x-auto/.test(tpl) && !/<style/.test(tpl) && !/scrollbar/.test(tpl));
  check('the Instances rows are the shared expandable rows with the shared key/value grid, size cells and column sort', /<tr class="ui-xrow">/.test(tpl) && /ui\.xrow_panel\(18\)/.test(tpl) && /ui\.kv\(\[/.test(tpl) && /ui\.size_cell\(memory\.get\('total_kib'\)\)/.test(tpl) && /diagTables\.sortable\(/.test(tpl) && /ui\.xrow_all\('#instance-table'\)/.test(tpl));
  check('the memory cells no longer print raw KiB from the template', !/total_kib', '—'\) \}\} KiB/.test(tpl));
  const css = fs.readFileSync(path.join(REPO, 'backend', 'static', 'styles.css'), 'utf8');
  check('styles.css: where ::-webkit-scrollbar exists the table box goes back to it (scrollbar-width / -color: auto), so the bar is the classic always-visible one', /@supports selector\(::-webkit-scrollbar\)\s*\{[^}]*\.ui-table-wrap[^}]*scrollbar-width:\s*auto;\s*scrollbar-color:\s*auto;/.test(css));
  check('styles.css: an empty column is out of the row layout and the stacked one (.ui-col-empty), on the tokens of the table note', /\.ui-col-empty[^{]*\{\s*display:\s*none;/.test(css) && /\.ui-table-note, #diagnostics-content \.ui-table-empty-note \{[^}]*var\(--os-text-secondary\)/.test(css));
  const js = fs.readFileSync(path.join(REPO, 'backend', 'static', 'diagnostics-ui.js'), 'utf8');
  check('diagnostics-ui.js: hiding empty columns is opt-in (data-hide-empty) and the size cells go through the one byte formatter (diagChart.fmt.bytes)', /if \(!table\.hasAttribute\('data-hide-empty'\) \|\| table\.\$showEmpty/.test(js) && /node\.textContent = fmt\.bytes\(kib \* 1024\)/.test(js) && (js.match(/var u = \['B', 'KiB', 'MiB', 'GiB', 'TiB'\]/g) || []).length === 1);
  const ui = fs.readFileSync(path.join(REPO, 'backend', 'templates', 'tabs', '_ui.html'), 'utf8');
  check('_ui.html: the size cell is a shared macro (ui.size_cell / ui.size) with the exact value in the title and the real value in data-sort', /macro size_cell\(kib, exact=None\)/.test(ui) && /macro size\(kib, exact=None\)/.test(ui) && /class="ui-num" data-kib="\{\{ kib \}\}" data-sort="\{\{ kib \}\}" title=/.test(ui));
}

// ---------------------------------------------------------------------------
// Parser (backend venv)
// ---------------------------------------------------------------------------
const PYTHON = path.join(REPO, 'backend', 'venv', 'bin', 'python');
if (!fs.existsSync(PYTHON)) { console.log('SKIP: backend/venv missing - cannot parse or render the tab'); finish(); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdk-tables-'));
const KINDS = ['train', 'bare', 'full'];
const dirs = Object.fromEntries(KINDS.map((k) => [k, writeReport(work, k)]));
{
  const code = `import sys, json\nsys.path.insert(0, ${JSON.stringify(path.join(REPO, 'backend'))})\nfrom parsers.sosreport import openstack_dpdk\nprint(json.dumps({k: openstack_dpdk.parse(v)['instances'] for k, v in json.loads(sys.argv[1]).items()}))`;
  const r = spawnSync(PYTHON, ['-I', '-c', code, JSON.stringify(dirs)], { encoding: 'utf8' });
  let out = null; try { out = JSON.parse(r.stdout); } catch { /* reported below */ }
  check('the parser reads the three synthetic reports', !!out, (r.stderr || '').slice(-400));
  if (out) {
    const t = out.train, f = (n) => `instance-${String(n).padStart(8, '0')}.xml`;
    const a = t[f(1)] || {};
    check('parser: nova metadata under the 1.0 namespace is read (name, flavor, vCPUs, RAM, disk, created, user, project, root image)',
      a.metadata && a.metadata.name === 'vnf-01-fastpath' && a.metadata.flavor && a.metadata.flavor.name === 'dpdk.xlarge' && a.metadata.flavor.vcpus === '16' && a.metadata.flavor.memory === '64000' && a.metadata.flavor.memory_kib === 65536000 && a.metadata.flavor.disk === '80' && /^2026-09-02 10:01:00$/.test(a.metadata.creation_time) && a.metadata.owner.user.name === 'operator-1' && a.metadata.owner.project.name === 'telco-lab-1' && a.metadata.root.type === 'image' && a.metadata.root.uuid === uuid(7001), JSON.stringify(a.metadata));
    const full = out.full[f(1)] || {};
    check('parser: nova metadata under the 1.1 namespace is read too, with its ports and addresses', full.metadata && full.metadata.flavor && full.metadata.flavor.vcpus === '16' && (full.metadata.ports || []).length === 3 && full.metadata.ports[0].ips[0].address === '192.0.2.14', JSON.stringify(full.metadata).slice(0, 400));
    check('parser: a domain without nova metadata keeps its libvirt facts (memory, pins, interfaces, disks) and an empty metadata', out.bare[f(1)] && Object.keys(out.bare[f(1)].metadata).length === 0 && out.bare[f(1)].memory.total_kib === 65536000 && Object.keys(out.bare[f(1)].vcpupins).length === 16 && out.bare[f(1)].interfaces.length === 3 && out.bare[f(1)].disks.length === 2, JSON.stringify(out.bare[f(1)]).slice(0, 300));
    check('parser: an instance pinned to a cpuset range / list is kept (it was dropped), the cpuset as text', Object.keys(t).length === 4 && t[f(3)] && t[f(3)].vcpupins['0'] === '28-31,76-79', Object.keys(t).join(','));
    check('parser: the pinning summary - "16 pinned · NUMA 0" on one node, both nodes named when the pins cross, the range instance on node 1, none for an unpinned instance',
      a.pinning.text === '16 pinned · NUMA 0' && a.pinning.cpus === '4-11,52-59' && a.pinning.split === false && /^vCPU→host CPU: 0→4, 1→5, /.test(a.pinning.title) && t[f(2)].pinning.text === '8 pinned · NUMA 0,1' && t[f(2)].pinning.split === true && t[f(3)].pinning.text === '4 pinned · NUMA 1' && t[f(4)].pinning.text === '' && t[f(4)].pinning.count === 0,
      JSON.stringify([a.pinning, t[f(2)].pinning, t[f(3)].pinning, t[f(4)].pinning]));
  }
  // <memory unit>, and a report without lscpu (no NUMA map): the host CPU ranges stand in
  const odd = path.join(work, 'sosreport-odd');
  fs.mkdirSync(path.join(odd, 'etc', 'libvirt', 'qemu'), { recursive: true });
  fs.writeFileSync(path.join(odd, 'etc', 'libvirt', 'qemu', 'instance-00000009.xml'), `<domain type='kvm'><name>instance-00000009</name><memory unit='GiB'>4</memory><currentMemory unit='MiB'>2048</currentMemory><memoryBacking><hugepages><page size='1' unit='GiB' nodeset='0'/></hugepages></memoryBacking><cputune><vcpupin vcpu='1' cpuset='9'/><vcpupin vcpu='0' cpuset='8'/><vcpupin vcpu='x' cpuset='1'/></cputune></domain>`);
  const r2 = spawnSync(PYTHON, ['-I', '-c', code, JSON.stringify({ odd })], { encoding: 'utf8' });
  let o = null; try { o = JSON.parse(r2.stdout).odd['instance-00000009.xml']; } catch { /* reported below */ }
  check('parser: <memory unit="GiB"> / "MiB" and a hugepage size in GiB become KiB; without lscpu the summary names the host CPUs; the pins are in vCPU order; a malformed pin is skipped',
    !!o && o.memory.total_kib === 4194304 && o.memory.current_kib === 2097152 && o.memory.hugepages[0].size_kib === 1048576 && o.pinning.text === '2 pinned · CPUs 8-9' && Object.keys(o.vcpupins).join() === '0,1', o ? JSON.stringify([o.memory, o.pinning, o.vcpupins]) : (r2.stderr || '').slice(-300));
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------
if (process.env.SKIP_BROWSER_TESTS) { console.log('SKIP: SKIP_BROWSER_TESTS is set'); finish(); }
let pw; try { pw = req('playwright-core'); } catch { console.log('SKIP: playwright-core is not installed'); finish(); }
const OUT = process.env.DPDK_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'dpdk-tables-shots-'));
fs.mkdirSync(OUT, { recursive: true });
const html = {};
let tabs = null;
for (const kind of KINDS) {
  const htmlDir = path.join(work, 'html-' + kind);
  const ren = spawnSync(PYTHON, [path.join(REPO, 'tests', 'helpers', 'diagnostics-render.py'), '--out', htmlDir, '--fixture', dirs[kind], '--tabs', 'openstack_dpdk'], { encoding: 'utf8' });
  check(`the DPDK tab renders through Flask over the synthetic "${kind}" report`, ren.status === 0, (ren.stderr || '').slice(-400));
  if (ren.status !== 0) finish();
  html[kind] = fs.readFileSync(path.join(htmlDir, 'openstack_dpdk.html'), 'utf8');
  tabs = JSON.parse(fs.readFileSync(path.join(htmlDir, 'tabs.json'), 'utf8'));
}
const REPORTS = KINDS.map((kind, i) => ({ name: REPORT_NAME(kind), path: '/tmp/dpdk-tables/' + REPORT_NAME(kind), type: 'sosreport', modified: 1760000000 - i }));
const kindOf = (directory) => KINDS.find((k) => String(directory || '').endsWith(REPORT_NAME(k)));

const PORT = Number(process.env.SMOKE_PORT || 5363);
const vite = spawn(process.execPath, [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: REPO, stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
let ready = false;
for (let i = 0; i < 240 && !ready; i++) { try { ready = (await fetch(BASE + '/')).ok; } catch { await sleep(250); } }
if (!ready) { vite.kill(); console.log('SKIP: Vite did not start'); finish(); }
let browser;
// headless Chromium hides every scrollbar (--hide-scrollbars): the flag is dropped so a box's scrollbar takes its real
// room, and the overlay kind (macOS' default) is switched on: the bar the report could not see
try { browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-features=OverlayScrollbar'] }); } catch (e) { vite.kill(); console.log('SKIP: no Chromium for playwright-core: ' + e.message.slice(0, 100)); finish(); }
const stop = async () => { try { await browser.close(); } catch { /* gone */ } try { vite.kill('SIGTERM'); } catch { /* gone */ } };

async function open(theme) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(({ theme }) => {
    try {
      localStorage.setItem('whatsNewLastSeen', '99.0.0');
      localStorage.setItem('app-theme', JSON.stringify(theme));
      localStorage.setItem('diagnosticsReportsDirectory', '/tmp/dpdk-tables');
      localStorage.removeItem('diagnostics-page-session');
    } catch { /* storage off */ }
  }, { theme });
  await context.route('**/api/**', (r) => r.fulfill({ status: 404, json: { error: 'no backend in this test' } }));
  await context.route('http://localhost:8080/**', (r) => r.fulfill({ status: 404, json: { error: 'not faked' } }));
  await context.route('**/socket.io/**', (r) => r.abort());
  await context.route('**/api/settings', (r) => r.fulfill({ json: { values: {}, secrets: {}, revision: 1, revisions: {} } }));
  await context.route('**/api/version', (r) => r.fulfill({ json: { app: '3.3.3', protocol: 2 } }));
  await context.route('**/api/capabilities', (r) => r.fulfill({ json: { auth: { mode: 'app-token' }, capabilities: { settings: true } } }));
  await context.route('http://localhost:8080/health', (r) => r.fulfill({ json: { status: 'ok' } }));
  await context.route('http://localhost:8080/list_reports', (r) => r.fulfill({ json: { reports: REPORTS } }));
  await context.route('http://localhost:8080/get_tabs', (r) => { let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ } r.fulfill({ json: { tabs, report_type: 'sosreport', directory: body.directory } }); });
  await context.route('http://localhost:8080/get_tab_data', (r) => r.fulfill({ json: {} }));
  await context.route('http://localhost:8080/static/styles.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(REPO, 'backend', 'static', 'styles.css'), 'utf8') }));
  await context.route('http://localhost:8080/load_tab', (r) => {
    let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
    const key = body.sub_tab || body.tab;
    const kind = kindOf(body.directory);
    r.fulfill({ json: { html: key === 'openstack_dpdk' && kind ? html[kind] : `<div class="panel rounded-lg shadow-sm"><p>${key} (not part of this test)</p></div>` } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(String(e.message)); console.log('pageerror', String(e.message).slice(0, 160)); });
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /^Got it!$/ }); if (await b.count()) { await b.first().click().catch(() => {}); break; } await sleep(300); }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
  await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); }, theme);
  return { context, page, errors };
}
const clickButton = (page, label) => page.evaluate((label) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === label); if (!b) return false; b.click(); return true; }, label);
const clickSidebarSpan = (page, label) => page.evaluate((label) => { const s = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label); if (!s) return false; s.closest('div.cursor-pointer').click(); return true; }, label);
const expandGroup = (page, label) => page.evaluate((label) => {
  const span = Array.from(document.querySelectorAll('div.cursor-pointer span')).find((el) => el.textContent.trim() === label);
  const row = span && span.closest('div.cursor-pointer').parentElement;
  const btn = row && row.querySelector('button[title="Expand"]');
  if (btn) { btn.click(); return 'expanded'; }
  return row && row.querySelector('button[title="Collapse"]') ? 'already' : 'no chevron';
}, label);
async function diagnosticsFrame(page, marker) {
  for (let i = 0; i < 80; i++) {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      try { if (await f.evaluate((m) => !!document.querySelector(m), marker)) return f; } catch { /* navigating */ }
    }
    await sleep(250);
  }
  return null;
}
const TABLES = ['ovs-interface-table', 'pmd-stats-table', 'pmd-perf-table', 'instance-table'];
const MAX_COL = 460, MAX_PIN = 240;
// the tables that scroll sideways on purpose (one number per counter): the same list as the every-tab run's
const WIDE_OK = new Set(['ovs-interface-table', 'pmd-stats-table', 'pmd-perf-table']);
/** The layout of the four tables at the frame's current width. */
const probe = (frame) => frame.evaluate(({ TABLES }) => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const out = { width: document.documentElement.clientWidth, pageOver: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, tables: {} };
  for (const id of TABLES) {
    const table = document.getElementById(id); if (!table) { out.tables[id] = null; continue; }
    const wrap = table.closest('.ui-table-wrap');
    const cs = wrap ? getComputedStyle(wrap) : null;
    const borders = cs ? parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) : 0;
    const ths = Array.from(table.tHead.querySelectorAll('th'));
    const note = (cls) => { let n = wrap ? wrap.nextElementSibling : null; for (let i = 0; n && i < 2; i++, n = n.nextElementSibling) if (n.classList.contains(cls)) return n.textContent.replace(/\s+/g, ' ').trim(); return ''; };
    const panel = wrap ? wrap.closest('.panel') : null;
    out.tables[id] = {
      wrapped: !!wrap,
      over: wrap ? wrap.scrollWidth > wrap.clientWidth + 1 : null,
      scrollWidth: wrap ? wrap.scrollWidth : 0, clientWidth: wrap ? wrap.clientWidth : 0,
      overflowX: cs ? cs.overflowX : '',
      gutter: wrap ? Math.round(wrap.offsetHeight - wrap.clientHeight - borders) : 0,   // the room the box's own horizontal scrollbar takes
      insidePanel: wrap && panel ? wrap.getBoundingClientRect().right <= panel.getBoundingClientRect().right + 1 : true,
      clipped: (() => { for (let el = wrap ? wrap.parentElement : null; el && el.id !== 'diagnostics-content'; el = el.parentElement) { const c = getComputedStyle(el); if (/hidden|clip/.test(c.overflowX) && el.scrollWidth > el.clientWidth + 1) return el.className || el.tagName; } return ''; })(),
      wide: table.classList.contains('ui-wide'), fit: table.classList.contains('ui-fit'),
      cols: ths.filter(vis).map((th) => ({ name: th.textContent.replace(/\s+/g, ' ').trim(), w: Math.round(th.getBoundingClientRect().width), flex: th.classList.contains('ui-col-flex') })),
      empty: ths.filter((th) => th.classList.contains('ui-col-empty')).map((th) => th.textContent.replace(/\s+/g, ' ').trim()),
      emptyShown: Array.from(table.querySelectorAll('.ui-col-empty')).filter(vis).length,
      narrowed: ths.filter((th) => th.classList.contains('ui-col-hidden')).map((th) => th.textContent.replace(/\s+/g, ' ').trim()),
      emptyNote: note('ui-table-empty-note'), hiddenNote: note('ui-table-note'),
      rows: Array.from(table.tBodies[0].rows).filter((r) => !r.classList.contains('ui-xrow-panel') && vis(r)).length,
    };
  }
  return out;
}, { TABLES });
/** The Instances rows: the pinning cell, the memory cells, the row heights. */
const instanceRows = (frame) => frame.evaluate(() => {
  const table = document.getElementById('instance-table');
  const ths = Array.from(table.tHead.querySelectorAll('th')).map((th) => th.textContent.replace(/\s+/g, ' ').trim());
  const col = (name) => ths.indexOf(name);
  return Array.from(table.querySelectorAll('tbody > tr.ui-xrow')).map((r) => {
    const cell = (name) => r.cells[col(name)];
    const pin = cell('vCPU Pinning'), sum = pin.querySelector('.ui-cell-sum');
    const lh = parseFloat(getComputedStyle(pin).lineHeight) || 18;
    const rg = document.createRange(); rg.selectNodeContents(pin);
    const mem = cell('Memory Total'), cur = cell('Memory Current'), ram = cell('RAM'), huge = cell('Hugepages');
    return {
      name: cell('Name').textContent.replace(/\s+/g, ' ').trim(), height: Math.round(r.getBoundingClientRect().height),
      pin: pin.textContent.replace(/\s+/g, ' ').trim(), pinTitle: sum ? sum.getAttribute('title') : '', pinLines: Math.round(rg.getBoundingClientRect().height / lh), pinWidth: Math.round(pin.getBoundingClientRect().width), pinBadges: pin.querySelectorAll('.cpu-badge').length,
      mem: mem.textContent.trim(), memTitle: mem.getAttribute('title'), memSort: mem.getAttribute('data-sort'), memClass: mem.className,
      cur: cur.textContent.trim(), ram: ram.textContent.trim(), ramTitle: ram.getAttribute('title'),
      huge: huge.textContent.replace(/\s+/g, ' ').trim(), hugeTitle: (huge.querySelector('[data-kib]') || { getAttribute: () => '' }).getAttribute('title'),
      vcpus: cell('vCPUs').textContent.trim(), flavor: cell('Flavor').textContent.trim(),
    };
  });
});
const setFrameWidth = async (page, w) => { await page.evaluate((w) => { const f = document.querySelector('iframe[title="Diagnostics content"]'); if (f.dataset.w === undefined) f.dataset.w = f.style.width; f.style.width = w ? w + 'px' : f.dataset.w; }, w); await sleep(900); };
async function shot(page, name, frame = null, id = 'instance-table') {
  if (frame) { await frame.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'center' }), id).catch(() => {}); await sleep(300); }
  const file = path.join(OUT, name + '.png');
  await page.screenshot({ path: file, fullPage: false }); console.log(`  screenshot: ${file}`);
}
async function openReport(page, kind, tag) {
  const name = REPORT_NAME(kind);
  const opened = await page.waitForFunction((name) => { const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes(name)); if (!b) return false; b.click(); return true; }, name, { timeout: 20000 }).then(() => true).catch(() => false);
  check(`${tag}: the synthetic report is listed and opens`, opened);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('div.cursor-pointer span')).some((s) => s.textContent.trim() === 'OpenStack'), null, { timeout: 20000 }).catch(() => {});
  await expandGroup(page, 'OpenStack'); await sleep(400);
  check(`${tag}: the DPDK sub-tab opens`, await clickSidebarSpan(page, 'DPDK'));
  const frame = await diagnosticsFrame(page, '#instance-table');
  check(`${tag}: the DPDK page renders in the diagnostics frame`, !!frame);
  if (frame) { await sleep(1200); await frame.evaluate(() => document.getElementById('instance-table').scrollIntoView({ block: 'center' })).catch(() => {}); }
  return frame;
}
/** The checks every width shares: each table fits its box or shows a real scrollbar, no column past the cap. */
function layoutChecks(tag, p, { stacked = false } = {}) {
  const problems = [], wide = [];
  for (const id of TABLES) {
    const t = p.tables[id];
    if (!t) { problems.push(id + ': missing'); continue; }
    if (!t.wrapped) problems.push(id + ': not in the shared table box');
    if (!t.insidePanel) problems.push(id + ': its box runs past the card');
    if (t.clipped) problems.push(id + ': an ancestor clips it sideways (' + t.clipped + ')');
    if (t.over) {
      wide.push(id);
      if (!/^(auto|scroll)$/.test(t.overflowX)) problems.push(`${id}: wider than its box (${t.scrollWidth} > ${t.clientWidth}) with overflow-x ${t.overflowX}`);
      if (t.gutter < 6) problems.push(`${id}: wider than its box (${t.scrollWidth} > ${t.clientWidth}) and no visible scrollbar (a ${t.gutter} px gutter: an overlay bar)`);
    }
    if (!stacked) t.cols.forEach((c) => { if (!c.flex && c.w > MAX_COL) problems.push(`${id}: column "${c.name}" is ${c.w} px wide (cap ${MAX_COL})`); });
    if (t.emptyShown) problems.push(`${id}: ${t.emptyShown} cells of an empty column still take room`);
  }
  if (p.pageOver) problems.push('the page itself scrolls sideways');
  check(`${tag} at ${p.width}px: every DPDK table fits its box or shows a real scrollbar${stacked ? '' : `, no content column over ${MAX_COL} px`}, nothing past the card (${wide.length ? 'scrolling: ' + wide.join(', ') : 'all four fit'})`, problems.length === 0, problems.join(' | '));
  return wide;
}

try {
  for (const theme of ['dark', 'light']) {
    // ---- the 1.0 report: four instances, nova metadata without ports ----
    let tag = `${theme} / nova 1.0 report`;
    let { context, page, errors, frame } = await session(theme, 'train', tag);
    if (!frame) { await context.close(); continue; }
    for (const width of [1920, 1410, 1160]) {
      await page.setViewportSize({ width, height: 1000 }); await sleep(900);
      const p = await probe(frame);
      layoutChecks(tag, p);
      const it = p.tables['instance-table'];
      check(`${tag} at ${p.width}px: the Instances table fits its box without a sideways scroll`, !it.over && it.fit && !it.wide, JSON.stringify({ over: it.over, scrollWidth: it.scrollWidth, clientWidth: it.clientWidth, cols: it.cols }));
      check(`${tag} at ${p.width}px: the columns with no value in any row (Ports, IPs: a 1.0 report has no <nova:ports>) are out and the line under the table counts and names them`,
        it.empty.join() === 'Ports,IPs' && /^2 empty columns hidden \(no value in any row\): Ports, IPs\s*Show$/.test(it.emptyNote) && !it.cols.some((c) => c.name === 'Ports' || c.name === 'IPs'), JSON.stringify({ empty: it.empty, note: it.emptyNote }));
      check(`${tag} at ${p.width}px: the parsed columns are there or named as hidden at this width with their values in the row details (vCPUs, RAM, Disk, Created, User, Project, Root Image)`,
        ['vCPUs', 'RAM', 'Disk (GB)', 'Created', 'User', 'Project', 'Root Image'].every((n) => it.cols.some((c) => c.name === n) || (it.narrowed.includes(n) && it.hiddenNote.includes(n))) && it.cols.some((c) => c.name === 'vCPUs'), JSON.stringify({ cols: it.cols.map((c) => c.name), narrowed: it.narrowed, note: it.hiddenNote }));
      const rows = await instanceRows(frame);
      const pinCol = it.cols.find((c) => c.name === 'vCPU Pinning');
      check(`${tag} at ${p.width}px: vCPU Pinning is one line per instance (the count and the NUMA node), under ${MAX_PIN} px, no badge in the cell, the whole mapping in the tooltip`,
        rows.length === 4 && rows[0].pin === '16 pinned · NUMA 0' && rows[1].pin === '8 pinned · NUMA 0,1' && rows[2].pin === '4 pinned · NUMA 1' && rows[3].pin === '—'
        && rows.slice(0, 3).every((r) => r.pinLines === 1 && r.pinBadges === 0 && /^vCPU→host CPU: 0→/.test(r.pinTitle)) && /15→59$/.test(rows[0].pinTitle) && !!pinCol && pinCol.w <= MAX_PIN && rows.every((r) => r.height <= 60),
        JSON.stringify({ rows: rows.map((r) => [r.pin, r.pinLines, r.pinBadges, r.height]), pinCol, title: rows[0].pinTitle }));
      check(`${tag} at ${p.width}px: memory reads in the largest binary unit with the exact value in the tooltip and the real value for the sort (62.5 GiB / 65536000 KiB; 16 GiB; 4 GiB; 512 MiB; RAM from the flavor's MiB; hugepages 1 GiB / 2 MiB)`,
        rows[0].mem === '62.5 GiB' && rows[0].memTitle === '65536000 KiB' && rows[0].memSort === '65536000' && /\bui-num\b/.test(rows[0].memClass) && rows[1].mem === '16 GiB' && rows[2].mem === '4 GiB' && rows[3].mem === '512 MiB' && rows[3].memTitle === '524288 KiB'
        && rows[0].cur === '62.5 GiB' && rows[0].ram === '62.5 GiB' && rows[0].ramTitle === '64000 MiB' && rows[3].ram === '512 MiB' && rows[0].huge === '1 GiB / node 0' && rows[0].hugeTitle === '1048576 KiB' && rows[2].huge === '2 MiB / node 1' && rows[3].huge === '—'
        && rows[0].vcpus === '16' && rows[0].flavor === 'dpdk.xlarge', JSON.stringify(rows.map((r) => [r.mem, r.memTitle, r.memSort, r.cur, r.ram, r.ramTitle, r.huge, r.hugeTitle, r.vcpus, r.flavor])));
      if (width === 1410) await shot(page, `instances-nova10-1410-${theme}`, frame);
      if (width === 1920) await shot(page, `instances-nova10-1920-${theme}`, frame);
    }
    await page.setViewportSize({ width: 1360, height: 1000 }); await sleep(700);

    // the same formatter as the rest of the frame (the Processes table's cells): diagChart.fmt.bytes of the KiB value
    const same = await frame.evaluate(() => Array.from(document.querySelectorAll('#instance-table [data-kib]')).map((n) => [n.textContent.trim(), window.diagChart.fmt.bytes(Number(n.getAttribute('data-kib')) * 1024)]));
    check(`${tag}: every size on the page is the frame's own byte formatter's text for its KiB value (${same.length} cells)`, same.length >= 12 && same.every(([a, b]) => a === b), JSON.stringify(same.filter(([a, b]) => a !== b).slice(0, 4)));

    // the column sort: by the real value, not by the text ("512 MiB" is not more than "62.5 GiB")
    const sortBy = async (name) => { await frame.evaluate((name) => { Array.from(document.querySelectorAll('#instance-table thead th')).find((th) => th.textContent.trim() === name).click(); }, name); await sleep(250); return (await instanceRows(frame)); };
    const asc = (await sortBy('Memory Total')).map((r) => r.mem);
    const desc = (await sortBy('Memory Total')).map((r) => r.mem);
    const marker = await frame.evaluate(() => { const th = Array.from(document.querySelectorAll('#instance-table thead th')).find((t) => t.textContent.trim() === 'Memory Total'); return th.getAttribute('aria-sort'); });
    const panelsFollow = await frame.evaluate(() => Array.from(document.querySelectorAll('#instance-table > tbody > tr.ui-xrow')).every((r) => r.nextElementSibling && r.nextElementSibling.classList.contains('ui-xrow-panel')));
    check(`${tag}: Memory Total sorts by the real value, both ways, the marker on its header, every row's details still under it`, asc.join() === '512 MiB,4 GiB,16 GiB,62.5 GiB' && desc.join() === '62.5 GiB,16 GiB,4 GiB,512 MiB' && marker === 'descending' && panelsFollow, JSON.stringify({ asc, desc, marker, panelsFollow }));
    const byPins = (await sortBy('vCPU Pinning')).map((r) => r.pin);
    check(`${tag}: vCPU Pinning sorts by the number of pinned vCPUs`, byPins.join('|') === ['—', '4 pinned · NUMA 1', '8 pinned · NUMA 0,1', '16 pinned · NUMA 0'].join('|'), byPins.join('|'));
    await sortBy('Memory Total'); await sortBy('Memory Total');   // largest first again: the 16-vCPU instance on top

    // the row's details: the whole pin mapping as the page's CPU badges, the interfaces, the disks, inside the box
    const details = await frame.evaluate(async () => {
      const row = document.querySelector('#instance-table > tbody > tr.ui-xrow');
      row.querySelector('.ui-xrow-btn').click(); await new Promise((r) => setTimeout(r, 400));
      const panel = row.nextElementSibling, body = panel.querySelector('.ui-xrow-body');
      const wrap = document.getElementById('instance-table').closest('.ui-table-wrap');
      const badges = Array.from(panel.querySelectorAll('[data-pins] .cpu-badge'));
      const lines = new Set(badges.map((b) => Math.round(b.getBoundingClientRect().top))).size;
      const nested = Array.from(panel.querySelectorAll('.ui-table-wrap > table')).map((t) => ({ heads: Array.from(t.tHead.querySelectorAll('th')).map((h) => h.textContent.trim()).join(','), rows: t.tBodies[0].rows.length, over: t.parentElement.scrollWidth > t.parentElement.clientWidth + 1 }));
      const out = { open: !panel.hidden, expanded: row.getAttribute('aria-expanded'), badges: badges.length, first: badges[0] ? badges[0].textContent.replace(/\s+/g, '') : '', last: badges.length ? badges[badges.length - 1].textContent.replace(/\s+/g, '') : '', siblings: badges[0] ? badges[0].getAttribute('data-siblings') : '', lines,
        bodyInside: body.getBoundingClientRect().right <= wrap.getBoundingClientRect().right + 1, wrapOver: wrap.scrollWidth > wrap.clientWidth + 1, kv: Array.from(panel.querySelectorAll('.ui-xrow-body > .ui-kv:not(.ui-kv-hidden) dt')).map((d) => d.textContent.trim()), disks: Array.from(panel.querySelectorAll('[data-disks] .ui-kv > div')).map((d) => d.textContent.replace(/\s+/g, ' ').trim()), titles: Array.from(panel.querySelectorAll('.ui-kv-title')).map((d) => d.textContent.trim()), nested };
      row.querySelector('.ui-xrow-btn').click(); await new Promise((r) => setTimeout(r, 200));
      out.closed = panel.hidden;
      return out;
    });
    check(`${tag}: a row opens to the whole pinning (16 CPU badges vCPU→host CPU with their siblings, wrapping inside the box), the ids, the interfaces table and the disks; the table still fits`,
      details.open && details.expanded === 'true' && details.badges === 16 && details.first === '0→4' && details.last === '15→59' && details.siblings === '4,52' && details.bodyInside && !details.wrapOver && details.closed
      && ['Libvirt name', 'Definition', 'User ID', 'Project ID', 'Image ID'].every((k) => details.kv.includes(k)) && /^vCPU pinning: 16 pinned · NUMA 0 \(host CPUs 4-11,52-59\)/.test(details.titles[0]) && details.nested.length === 1 && details.nested[0].heads === 'Name,MAC,Queues,RX queue size,TX queue size' && details.nested[0].rows === 3 && details.nested.every((n) => !n.over) && details.disks.length === 2 && /^vda\/var\/lib\/nova\/instances\/.*\/disk$/.test(details.disks[0]),
      JSON.stringify(details));
    {
      await frame.evaluate(() => document.querySelector('#instance-table > tbody > tr.ui-xrow .ui-xrow-btn').click()); await sleep(500);
      await shot(page, `instances-details-1360-${theme}`, frame);
      await frame.evaluate(() => document.querySelector('#instance-table > tbody > tr.ui-xrow .ui-xrow-btn').click()); await sleep(300);
    }

    // Show brings the empty columns back, Hide takes them out again
    const toggle = async () => { await frame.evaluate(() => { const w = document.getElementById('instance-table').closest('.ui-table-wrap'); let n = w.nextElementSibling; while (n && !n.classList.contains('ui-table-empty-note')) n = n.nextElementSibling; n.querySelector('button').click(); }); await sleep(500); return (await probe(frame)).tables['instance-table']; };
    const shown = await toggle();
    const hiddenAgain = await toggle();
    check(`${tag}: Show brings the empty columns back (the line offers "Hide empty columns"), and hiding takes them out again`, shown.empty.length === 0 && shown.emptyNote === 'Hide empty columns' && (shown.cols.some((c) => c.name === 'IPs') || shown.narrowed.includes('IPs')) && (!shown.over || shown.gutter >= 6) && hiddenAgain.empty.join() === 'Ports,IPs' && /^2 empty columns hidden/.test(hiddenAgain.emptyNote), JSON.stringify({ shown: [shown.empty, shown.emptyNote, shown.cols.map((c) => c.name), shown.narrowed], again: [hiddenAgain.empty, hiddenAgain.emptyNote] }));

    // the search: an instance matches on its row or its details (an interface name), the others go with their details
    const search = async (q) => frame.evaluate(async (q) => { const i = document.getElementById('instance-search'); i.value = q; window.filterInstanceTable(); await new Promise((r) => setTimeout(r, 200)); return Array.from(document.querySelectorAll('#instance-table > tbody > tr.ui-xrow')).filter((r) => r.style.display !== 'none').map((r) => r.cells[1].textContent.trim()); }, q);
    const byName = await search('jump'), byIface = await search('vhu0002abcd'), all = await search('');
    check(`${tag}: the search narrows by a row's text and by its details (an interface name), and clears`, byName.join() === 'vnf-04-jump' && byIface.join() === 'vnf-02-fastpath' && all.length === 4, JSON.stringify({ byName, byIface, all }));

    // the opt-in: the nested tables and the page's other tables (no data-hide-empty) keep every column, dashes or not
    const optIn = await frame.evaluate(() => {
      const t = document.createElement('div');
      t.innerHTML = '<div class="ui-table-wrap"><table class="ui-table" id="optin-probe"><thead><tr><th>Name</th><th>Nothing</th></tr></thead><tbody><tr><td>a</td><td>—</td></tr><tr><td>b</td><td>—</td></tr></tbody></table></div>';
      document.getElementById('diagnostics-content').appendChild(t);
      window.diagTables.setup();
      const table = document.getElementById('optin-probe');
      const kept = !table.querySelector('.ui-col-empty') && !t.querySelector('.ui-table-empty-note') && table.tHead.querySelectorAll('th')[1].getBoundingClientRect().width > 0;
      table.setAttribute('data-hide-empty', ''); table.$fitSig = null; window.diagTables.fit(table);
      const hidden = table.tHead.querySelectorAll('th')[1].getBoundingClientRect().width === 0 && /^1 empty column hidden \(no value in any row\): Nothing/.test((t.querySelector('.ui-table-empty-note') || { textContent: '' }).textContent);
      t.remove();
      return { kept, hidden };
    });
    check(`${tag}: hiding empty columns is opt-in - a shared table without data-hide-empty keeps its all-dash column, with it the column goes and the line says "1 empty column hidden"`, optIn.kept && optIn.hidden, JSON.stringify(optIn));

    // ---- the narrow frame: stacked rows, the empty columns still out, nothing sideways ----
    await setFrameWidth(page, 420);
    {
      const p = await probe(frame);
      layoutChecks(tag, p, { stacked: true });
      const it = p.tables['instance-table'];
      const stackedRows = await frame.evaluate(() => { const r = document.querySelector('#instance-table > tbody > tr.ui-xrow'); const labels = Array.from(r.cells).filter((c) => c.getBoundingClientRect().height > 0).map((c) => c.getAttribute('data-label')); const pin = Array.from(r.cells).find((c) => c.getAttribute('data-label') === 'vCPU Pinning'); return { labels, pin: pin.textContent.replace(/\s+/g, ' ').trim(), right: Math.round(Math.max(...Array.from(r.cells).map((c) => c.getBoundingClientRect().right))), w: document.documentElement.clientWidth }; });
      check(`${tag} in a ${p.width}px frame: the rows stack, the empty columns stay out (their line under the table stays), the pinning is still the one-line summary, nothing runs past the frame`,
        p.width <= 430 && !it.over && it.empty.join() === 'Ports,IPs' && /^2 empty columns hidden/.test(it.emptyNote) && !stackedRows.labels.includes('Ports') && !stackedRows.labels.includes('IPs') && stackedRows.labels.includes('Memory Total') && stackedRows.pin === '16 pinned · NUMA 0' && stackedRows.right <= stackedRows.w + 1, JSON.stringify({ it: [it.over, it.empty, it.emptyNote], stackedRows }));
      const h = await frame.evaluate(() => document.body.scrollHeight);
      await page.setViewportSize({ width: 1360, height: Math.min(9000, h + 200) }); await sleep(500);
      const iframeEl = await page.$('iframe[title="Diagnostics content"]');
      const file = path.join(OUT, `dpdk-nova10-420-${theme}.png`);
      await iframeEl.screenshot({ path: file }); console.log(`  screenshot: ${file}`);
      await page.setViewportSize({ width: 1360, height: 1000 });
    }
    await setFrameWidth(page, 0);
    check(`${tag}: no script error on the page`, errors.length === 0, errors.join(' | '));
    await context.close();

    // ---- the report without nova metadata: ten columns with no value anywhere ----
    tag = `${theme} / report without nova metadata`;
    ({ context, page, errors, frame } = await session(theme, 'bare', tag));
    if (frame) {
      for (const width of [1920, 1410]) {
        await page.setViewportSize({ width, height: 1000 }); await sleep(900);
        const p = await probe(frame);
        layoutChecks(tag, p);
        const it = p.tables['instance-table'];
        const want = ['Flavor', 'vCPUs', 'RAM', 'Disk (GB)', 'Created', 'User', 'Project', 'Root Image', 'Ports', 'IPs'];
        check(`${tag} at ${p.width}px: the ten columns with no value in any row are out ("10 empty columns hidden: Flavor, vCPUs, RAM, ..."), the rest fit the box: Name, the memory, hugepages, pinning, interfaces, disks`,
          it.empty.join() === want.join() && it.emptyNote.startsWith('10 empty columns hidden (no value in any row): ' + want.join(', ')) && !it.over && it.cols.map((c) => c.name).filter(Boolean).join() === 'Name,Memory Total,Memory Current,Hugepages,vCPU Pinning,Interfaces,Disks' && it.narrowed.length === 0 && it.rows === 3,
          JSON.stringify({ empty: it.empty, note: it.emptyNote, cols: it.cols, narrowed: it.narrowed, over: it.over }));
        const rows = await instanceRows(frame);
        check(`${tag} at ${p.width}px: the pinning summaries (16 on node 0, 8 on node 0, 48 on node 1) on one line; 2 TiB of memory reads "2 TiB"`, rows.map((r) => r.pin).join('|') === '16 pinned · NUMA 0|8 pinned · NUMA 0|48 pinned · NUMA 1' && rows.every((r) => r.pinLines === 1 && r.height <= 60) && rows[2].mem === '2 TiB' && rows[2].memTitle === '2147483648 KiB', JSON.stringify(rows.map((r) => [r.pin, r.pinLines, r.height, r.mem, r.memTitle])));
        if (width === 1410) await shot(page, `instances-bare-1410-${theme}`, frame);
      }
      await page.setViewportSize({ width: 1920, height: 1000 }); await sleep(900);
      await sharedProbes(frame, tag);
    }
    check(`${tag}: no script error on the page`, errors.length === 0, errors.join(' | '));
    await context.close();

    // ---- the full report: twelve instances, every column with a value, long names ----
    tag = `${theme} / nova 1.1 report`;
    ({ context, page, errors, frame } = await session(theme, 'full', tag));
    if (frame) {
      for (const width of [1920, 1410, 1160]) {
        await page.setViewportSize({ width, height: 1000 }); await sleep(900);
        const p = await probe(frame);
        const wide = layoutChecks(tag, p);
        const it = p.tables['instance-table'];
        check(`${tag} at ${p.width}px: no column is empty, so none is taken out and no line is written; the Instances table fits (the low-priority columns go to the row details and are named), 12 rows`,
          it.empty.length === 0 && it.emptyNote === '' && !it.over && it.rows === 12 && (it.narrowed.length === 0 || /Hidden at this width: /.test(it.hiddenNote)) && !wide.includes('instance-table'), JSON.stringify({ empty: it.empty, note: it.emptyNote, over: it.over, rows: it.rows, narrowed: it.narrowed, hiddenNote: it.hiddenNote, cols: it.cols }));
        const rows = await instanceRows(frame);
        check(`${tag} at ${p.width}px: every pinning cell is one line under ${MAX_PIN} px`, rows.length === 12 && rows.every((r) => r.pinLines === 1 && r.pinWidth <= MAX_PIN && /^16 pinned · NUMA [01]$/.test(r.pin)), JSON.stringify(rows.slice(0, 3).map((r) => [r.pin, r.pinLines, r.pinWidth])));
        if (width === 1160) {
          // the columns hidden at this width show in the opened row, the ports table with the addresses too
          const d = await frame.evaluate(async () => { const row = document.querySelector('#instance-table > tbody > tr.ui-xrow'); row.querySelector('.ui-xrow-btn').click(); await new Promise((r) => setTimeout(r, 400)); const panel = row.nextElementSibling; const out = { hidden: Array.from(panel.querySelectorAll('.ui-kv-hidden dt')).map((x) => x.textContent.trim()), ports: Array.from(panel.querySelectorAll('[data-ports] .ui-kv > div')).map((x) => x.textContent.replace(/\s+/g, ' ').trim()) }; row.querySelector('.ui-xrow-btn').click(); return out; });
          check(`${tag} at ${p.width}px: an opened row lists the values of the columns hidden at this width and the ports with their addresses (documentation ranges)`, it.narrowed.every((n) => d.hidden.includes(n)) && d.ports.length === 3 && /^Port 100000000-0000-4000-8000-000000006010: \[fixed\] 192\.0\.2\.14, \[fixed\] 2001:db8::e$/.test(d.ports[0]), JSON.stringify({ narrowed: it.narrowed, d }));
          await shot(page, `instances-nova11-1160-${theme}`, frame);
        }
        if (width === 1920) await shot(page, `instances-nova11-1920-${theme}`, frame);
      }
      // the three counter tables in the narrowest row layout: wide on purpose (one number per counter), so their box must show its scrollbar
      const p = await probe(frame);
      const counters = ['ovs-interface-table', 'pmd-stats-table', 'pmd-perf-table'].map((id) => [id, p.tables[id]]);
      check(`${tag} at ${p.width}px: a counter table that is wider than its box scrolls inside it with a visible scrollbar (${counters.filter(([, t]) => t.over).map(([id]) => id).join(', ') || 'none is wider'}), and its all-dash column is out (MAC (ext) of the OVS interfaces)`,
        counters.every(([, t]) => !t.over || (t.gutter >= 6 && /^(auto|scroll)$/.test(t.overflowX))) && p.tables['ovs-interface-table'].empty.join() === 'MAC (ext)' && /^1 empty column hidden \(no value in any row\): MAC \(ext\)/.test(p.tables['ovs-interface-table'].emptyNote) && p.tables['ovs-interface-table'].cols.some((c) => c.name === 'NUMA') && p.tables['pmd-stats-table'].rows === 8 && p.tables['pmd-perf-table'].rows === 4 && p.tables['ovs-interface-table'].rows === 5,
        JSON.stringify(counters.map(([id, t]) => [id, t.over, t.gutter, t.overflowX, t.empty, t.rows])));
      await frame.evaluate(() => document.getElementById('pmd-stats-table').scrollIntoView({ block: 'center' })).catch(() => {}); await sleep(300);
      await shot(page, `pmd-stats-1160-${theme}`);
      for (const width of [1410, 1920]) { await page.setViewportSize({ width, height: 1000 }); await sleep(900); await sharedProbes(frame, tag); }
    }
    check(`${tag}: no script error on the page`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
} catch (e) {
  check('the live run completes', false, e && e.stack ? e.stack.slice(0, 600) : String(e));
} finally {
  await stop();
}
console.log(`\nScreenshots: ${OUT}`);
finish();

/** The shared component probes on the page as it stands (they sort and open rows: run them last in a session). */
async function sharedProbes(frame, tag) {
  const w = await frame.evaluate(() => document.documentElement.clientWidth);
  const tf = await tablesFit(frame), hc = await hiddenColumns(frame), hb = await headerButtons(frame), nt = await nestedTables(frame), pc = await panelClipping(frame), xr = await exerciseXrows(frame), so = await exerciseSort(frame);
  const problems = [].concat(tf.problems, tf.wide.filter((id) => !WIDE_OK.has(id)).map((id) => id + ' is a wide (scrolling) table'), hc.problems, hb.problems, nt.problems, pc.problems, xr.problems, so.problems);
  check(`${tag} at ${w}px: the shared component probes pass on the filled tables (${tf.tables} tables fit or are the allowed counter tables; hidden columns open from a row; one sort marker in step with the rows; nested tables and panels inside their box; rows open by click and keyboard; ${so.tried} sorts tried)`, problems.length === 0 && tf.tables >= 4 && !tf.wide.includes('instance-table'), problems.slice(0, 8).join(' | '));
}
/** A fresh app session on one synthetic report's DPDK tab. */
async function session(theme, kind, tag) {
  const { context, page, errors } = await open(theme);
  await clickButton(page, 'Tools'); await sleep(400);
  check(`${tag}: the Diagnostics page opens`, await clickButton(page, 'Diagnostics'));
  const frame = await openReport(page, kind, tag);
  return { context, page, errors, frame };
}
