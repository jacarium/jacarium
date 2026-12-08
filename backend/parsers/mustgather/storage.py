"""The Storage group page of a must-gather: its Findings are the sum of its sub-tabs' (worst first, each linked to
the tab it came from), so the group reads as one overview. The cluster-scoped storage kinds live here
(PersistentVolume, StorageClass); a namespace's claims are a workload's (Workloads > PersistentVolumeClaim)."""
from parsers.findings import finding, sort_findings
from parsers.mustgather import persistentvolume, storageclass  # noqa: F401 - looked up by name

SUBS = ('persistentvolume', 'storageclass')


def parse(directory):
    out = []
    for sub in SUBS:
        mod = globals()[sub]
        try:
            items = mod.findings(directory)
        except Exception as e:  # noqa: BLE001 - a readable reason, never the raw exception
            from parsers.mustgather._common import reason_of
            items = [finding('warn', f"{sub} could not be read", reason_of(e))]
        for f in items:
            f = dict(f)
            if f.get('severity') in ('bad', 'warn') and not f.get('link'):
                f['link'] = {'tab': 'storage', 'sub_tab': sub, 'query': ''}
            f['title'] = f"{sub}: {f['title']}"
            out.append(f)
    return {'findings': sort_findings(out)}
