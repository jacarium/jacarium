#!/usr/bin/env python3
"""
Hugepages in the sosreport Memory Accounting page (Control Groups > Memory
Accounting, the Total Memory Usage chart): the parser.

THE CHANGE: the chart gained "Hugepages Reserved" (the whole pool) and
"Hugepages Used" (the part of the pool that is not free) beside Total / Used /
Free. The figures come from parsers.sosreport._common.parse_hugepages, which
reads every page size:

  sysfs    sys/kernel/mm/hugepages/hugepages-<size>kB/{nr_hugepages,free_hugepages}
  numa     sys/devices/system/node/node*/hugepages/... (the same per node, summed)
  meminfo  proc/meminfo: HugePages_Total / HugePages_Free x Hugepagesize, the
           default size only; a larger Hugetlb line marks the result partial

Synthetic reports, one per case:

 1. default 2 MiB pages from proc/meminfo alone;
 2. 1 GiB pages from sysfs (the default size's pool empty);
 3. mixed sizes (1 GiB + 2 MiB) from sysfs, summed per size, while meminfo
    describes the 2 MiB pool only;
 4. no hugepages: no counters at all, HugePages_Total 0, every sysfs pool 0;
 5. the per-node counters when the global directory is missing;
 6. meminfo alone with other sizes behind Hugetlb: the total includes them,
    the result is partial (their use is not known);
 7. odd content: a counter that is not a number, a free count above the total;
 8. the page's data: cgroups_memory.parse() carries free_memory.hugepages only
    when the report has hugepages, and the rendered page holds the note's
    place only then (tests/sos-hugepages-memory-frame.test.mjs draws it).

Everything is made up: no real host, address or capture. Needs the backend
venv (Flask) for case 8; run-all.sh picks it up as a .test.py.
"""
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
BACKEND = os.path.join(REPO, "backend")
sys.path.insert(0, BACKEND)

from flask import Flask  # noqa: E402

import log_viewer as lv  # noqa: E402
from parsers.sosreport import _common, cgroups_memory  # noqa: E402

WORK = tempfile.mkdtemp(prefix="sos-hugepages-")
results = []
GIB = 1048576   # one GiB in KiB
MIB = 1024      # one MiB in KiB


def check(label, ok, detail=""):
    results.append((label, bool(ok)))
    print(("  ok    " if ok else "  FAIL  ") + label + (f": {detail}" if detail and not ok else ""))


def report(name, files):
    root = os.path.join(WORK, name)
    os.makedirs(os.path.join(root, "sos_commands"), exist_ok=True)
    for rel, body in files.items():
        p = os.path.join(root, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(body)
    return root


def meminfo(total=0, free=0, size=2048, hugetlb=None, rsvd=0):
    """proc/meminfo of a 64 GiB host with the given default-size pool."""
    text = ("MemTotal:       67108864 kB\nMemFree:         8388608 kB\nMemAvailable:   12582912 kB\n"
            "Buffers:          102400 kB\nCached:          4194304 kB\nAnonHugePages:   1048576 kB\n"
            f"HugePages_Total:   {total}\nHugePages_Free:    {free}\nHugePages_Rsvd:    {rsvd}\nHugePages_Surp:        0\n"
            f"Hugepagesize:    {size} kB\n")
    if hugetlb is not None:
        text += f"Hugetlb:        {hugetlb} kB\n"
    return text + "DirectMap4k:      524288 kB\n"


def pool(size_kib, total, free, base="sys/kernel/mm/hugepages"):
    d = f"{base}/hugepages-{size_kib}kB"
    return {f"{d}/nr_hugepages": f"{total}\n", f"{d}/free_hugepages": f"{free}\n", f"{d}/resv_hugepages": "0\n", f"{d}/surplus_hugepages": "0\n"}


def sizes(h):
    return [(s["size_kib"], s["pages"], s["used_pages"]) for s in h["sizes"]]


def main():
    hp = _common.parse_hugepages

    # 1. default 2 MiB pages, meminfo alone ---------------------------------------
    h = hp(report("default-2m", {"proc/meminfo": meminfo(total=4096, free=1024)}))
    check("2 MiB (meminfo): reserved = HugePages_Total x Hugepagesize (8 GiB), used = (Total - Free) x size (6 GiB)",
          h and h["total_kib"] == 8 * GIB and h["used_kib"] == 6 * GIB and h["free_kib"] == 2 * GIB, repr(h))
    check("2 MiB (meminfo): one pool of 4096 pages, 3072 used, read from meminfo, not partial",
          h and sizes(h) == [(2048, 4096, 3072)] and h["source"] == "meminfo" and h["partial"] is False and h["other_sizes_kib"] == 0, repr(h))

    # 2. 1 GiB pages from sysfs -----------------------------------------------------
    files = {"proc/meminfo": meminfo(total=0, free=0)}
    files.update(pool(1048576, 16, 4))
    files.update(pool(2048, 0, 0))
    h = hp(report("gib-pages", files))
    check("1 GiB (sysfs): 16 pages = 16 GiB reserved, 12 GiB used, although meminfo's default pool is empty",
          h and h["total_kib"] == 16 * GIB and h["used_kib"] == 12 * GIB and h["source"] == "sysfs", repr(h))
    check("1 GiB (sysfs): the empty 2 MiB pool is not listed", h and sizes(h) == [(1048576, 16, 12)], repr(h))

    # 3. mixed sizes ------------------------------------------------------------------
    files = {"proc/meminfo": meminfo(total=1024, free=1024, hugetlb=34 * GIB)}   # meminfo: the 2 MiB pool only
    files.update(pool(1048576, 32, 8))
    files.update(pool(2048, 1024, 1024))
    h = hp(report("mixed", files))
    check("mixed: every size is summed (32 x 1 GiB + 1024 x 2 MiB = 34 GiB reserved)", h and h["total_kib"] == 32 * GIB + 1024 * 2 * MIB == 34 * GIB, repr(h))
    check("mixed: used is summed per size with its own page size (24 x 1 GiB + 0 x 2 MiB = 24 GiB), not pages x the default size",
          h and h["used_kib"] == 24 * GIB and h["free_kib"] == 10 * GIB, repr(h))
    check("mixed: the pools are listed largest page first, each with its own counts, and nothing is partial",
          h and sizes(h) == [(1048576, 32, 24), (2048, 1024, 0)] and h["partial"] is False, repr(h))
    check("mixed: total = used + free", h and h["total_kib"] == h["used_kib"] + h["free_kib"])

    # 4. no hugepages -----------------------------------------------------------------
    check("none: a report without meminfo or sysfs counters has no hugepages (None)", hp(report("none-bare", {"uptime": " 09:31:55 up 3 days\n"})) is None)
    check("none: HugePages_Total 0 in meminfo is no hugepages", hp(report("none-meminfo", {"proc/meminfo": meminfo(total=0, free=0, hugetlb=0)})) is None)
    files = {"proc/meminfo": meminfo(total=0, free=0)}
    files.update(pool(1048576, 0, 0))
    files.update(pool(2048, 0, 0))
    check("none: sysfs pools that are all 0 are no hugepages", hp(report("none-sysfs", files)) is None)
    check("none: a meminfo without the HugePages lines (a kernel without hugetlbfs) is no hugepages",
          hp(report("none-nolines", {"proc/meminfo": "MemTotal:       67108864 kB\nMemFree:         8388608 kB\n"})) is None)

    # 5. per NUMA node ----------------------------------------------------------------
    files = {"proc/meminfo": meminfo(total=0, free=0)}
    files.update(pool(1048576, 8, 2, base="sys/devices/system/node/node0/hugepages"))
    files.update(pool(1048576, 8, 6, base="sys/devices/system/node/node1/hugepages"))
    files.update(pool(2048, 512, 512, base="sys/devices/system/node/node1/hugepages"))
    h = hp(report("numa", files))
    check("numa: without the global directory the nodes' counters are summed per size (16 x 1 GiB, 8 used; 512 x 2 MiB idle)",
          h and h["source"] == "numa" and sizes(h) == [(1048576, 16, 8), (2048, 512, 0)] and h["total_kib"] == 17 * GIB and h["used_kib"] == 8 * GIB, repr(h))
    files.update(pool(1048576, 16, 8))
    files.update(pool(2048, 512, 512))
    h = hp(report("numa-and-global", files))
    check("numa: with the global directory present the nodes are not counted a second time", h and h["source"] == "sysfs" and h["total_kib"] == 17 * GIB and h["used_kib"] == 8 * GIB, repr(h))

    # 6. meminfo alone, other sizes behind Hugetlb ------------------------------------
    h = hp(report("meminfo-hugetlb", {"proc/meminfo": meminfo(total=1024, free=256, hugetlb=18 * GIB)}))
    check("meminfo + Hugetlb: the total is the kernel's Hugetlb (18 GiB), 16 GiB of it in sizes without counters, flagged partial",
          h and h["total_kib"] == 18 * GIB and h["other_sizes_kib"] == 16 * GIB and h["partial"] is True, repr(h))
    check("meminfo + Hugetlb: used is what is known, the default pool's (768 x 2 MiB = 1.5 GiB)", h and h["used_kib"] == 768 * 2 * MIB, repr(h))
    h = hp(report("meminfo-hugetlb-same", {"proc/meminfo": meminfo(total=1024, free=256, hugetlb=2 * GIB)}))
    check("meminfo + Hugetlb: a Hugetlb equal to the default pool is not partial", h and h["partial"] is False and h["total_kib"] == 2 * GIB, repr(h))
    h = hp(report("meminfo-only-other", {"proc/meminfo": meminfo(total=0, free=0, hugetlb=4 * GIB)}))
    check("meminfo + Hugetlb: an empty default pool with 4 GiB in other sizes is still hugepages (reserved 4 GiB, used unknown = 0, partial)",
          h and h["total_kib"] == 4 * GIB and h["used_kib"] == 0 and h["sizes"] == [] and h["partial"] is True, repr(h))

    # 7. odd content -------------------------------------------------------------------
    files = pool(2048, 100, 500)   # more free than there are pages
    files["sys/kernel/mm/hugepages/hugepages-1048576kB/nr_hugepages"] = "not a number\n"
    files["sys/kernel/mm/hugepages/hugepages-1048576kB/free_hugepages"] = "3\n"
    files["sys/kernel/mm/hugepages/README"] = "ignored\n"
    h = hp(report("odd", files))
    check("odd: a free count above the total reads as nothing used, a counter that is not a number drops that size, other entries are ignored",
          h and sizes(h) == [(2048, 100, 0)] and h["used_kib"] == 0 and h["total_kib"] == 100 * 2 * MIB, repr(h))
    files = {"sys/kernel/mm/hugepages/hugepages-2048kB/nr_hugepages": "64\n"}
    h = hp(report("no-free-file", files))
    check("odd: a pool without free_hugepages counts as fully used rather than vanishing", h and sizes(h) == [(2048, 64, 64)], repr(h))

    # 8. the page ----------------------------------------------------------------------
    free_m = ("               total        used        free      shared  buff/cache   available\n"
              "Mem:           65536       40960        8192         512       16384       20480\n"
              "Swap:              0           0           0\n")
    base = {
        "sys/fs/cgroup/memory/memory.usage_in_bytes": "0\n",
        "sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712\n",
        "sys/fs/cgroup/memory/system.slice/memory.usage_in_bytes": "1000\n",
        "sys/fs/cgroup/memory/system.slice/memory.limit_in_bytes": "2000\n",
        "sos_commands/memory/free_-m": free_m,
        "sos_commands/process/ps_auxwwwm": "USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND\nroot 1 0.0 0.1 1 1 ? Ss Oct12 1:23 /usr/lib/systemd/systemd\n",
    }
    with_hp = dict(base, **{"proc/meminfo": meminfo(total=1024, free=1024)})
    with_hp.update(pool(1048576, 32, 8))
    with_hp.update(pool(2048, 1024, 1024))
    root_hp = report("page-hugepages", with_hp)
    root_none = report("page-none", dict(base, **{"proc/meminfo": meminfo(total=0, free=0)}))
    d = cgroups_memory.parse(root_hp)
    fm = d["free_memory"]
    check("page data: free_memory carries the pools beside free's own figures (total 65536 MiB, used 40960 MiB, hugepages 34 GiB reserved / 24 GiB used)",
          fm["total"] == 65536 and fm["used"] == 40960 and fm["hugepages"]["total_kib"] == 34 * GIB and fm["hugepages"]["used_kib"] == 24 * GIB, repr(fm))
    check("page data: the pool fits inside free's Used (the chart draws it as a part of Used)", fm["hugepages"]["total_kib"] <= fm["used"] * 1024)
    check("page data: the datasets are untouched (no new top-level key for the File select)", sorted(d) == ["free_memory", "ps_auxwwwm"], sorted(d))
    dn = cgroups_memory.parse(root_none)
    check("page data: a report without hugepages has no hugepages key at all (no zero bars)", "hugepages" not in dn["free_memory"] and dn["free_memory"]["total"] == 65536, repr(dn["free_memory"]))

    app = Flask(__name__, template_folder=os.path.join(BACKEND, "templates"))
    app.register_blueprint(lv.log_viewer)
    app.secret_key = "sos-hugepages-test"
    c = app.test_client()

    def render(directory):
        r = c.post("/load_tab", json={"directory": directory, "report_type": "sosreport", "tab": "cgroups", "sub_tab": "cgroups_memory"})
        return r.status_code, (r.get_json() or {}).get("html", "")

    status, html = render(root_hp)
    check("page: with hugepages the card holds the note's place under the chart (the shared muted line, no colour or legend markup of its own)",
          status == 200 and '<p class="ui-muted mt-2" id="memoryHugepagesNote"></p>' in html and "ui-legend" not in html and "--swatch" not in html, str(status))
    check("page: the embedded data carries the pools for the chart", '"hugepages"' in html and '"total_kib": 35651584' in html.replace('"total_kib":35651584', '"total_kib": 35651584'), "")
    status, html = render(root_none)
    check("page: without hugepages there is no note and no pool in the data (the series are only added from the data)",
          status == 200 and 'id="totalMemoryUsageChart"' in html and 'id="memoryHugepages' not in html and '"hugepages"' not in html, str(status))

    template = open(os.path.join(BACKEND, "templates", "tabs", "sosreport_cgroups_memory.html"), encoding="utf-8").read()
    check("template: the hugepage series take palette roles through the shared chart helper and the shared byte formatter, only when the data has hugepages; no colour of the page's own",
          "role: 'cat3'" in template and "role: 'cat7'" in template and "window.diagChart.make(" in template and "memFmt.bytes(" in template and "window.diagChart.fmt" in template
          and "if (memHugepages) {" in template and "rgba(" not in template and "backgroundColor" not in template and "#facc15" not in template)

    shutil.rmtree(WORK, ignore_errors=True)
    failed = [label for label, ok in results if not ok]
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
