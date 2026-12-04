// The synthetic "Demo Project" folder and the Document of the Files / Run panel
// screenshots (files-run.mjs). Everything is invented: *.example.test hosts,
// made-up pools and numbers. Keep it generic, like content.mjs.

const FENCE = '```';

export const FOLDER_NAME = 'Demo Project';

/** The text files of the folder, by path. */
export const FILES = {
  'README.md': `# Demo Project

Capacity notes for the platform's node pools: the numbers in \`data/\`, the
report script in \`scripts/\`, the written report in \`docs/\`.

- \`scripts/capacity_report.py\` prints the pools with their memory use
- \`scripts/check_endpoints.sh\` lists the endpoints the checks call
- \`docs/pool-review.md\` is the review of the node pool sizes
`,
  '.gitignore': `__pycache__/
*.pyc
.venv/
`,
  'config/app.yaml': `# what the capacity report reads
report:
  warn_at_percent: 80
  pools:
    - node-pool-a
    - node-pool-b
    - node-pool-gpu
endpoints:
  storefront: https://shop.example.test/healthz
  api: https://api.example.test/healthz
`,
  'data/nodes.csv': `node,pool,memory_gib,memory_used_gib,pods
node-a-01.example.test,node-pool-a,64,41,38
node-a-02.example.test,node-pool-a,64,55,52
node-a-03.example.test,node-pool-a,64,47,44
node-b-01.example.test,node-pool-b,128,71,61
node-b-02.example.test,node-pool-b,128,118,97
node-gpu-01.example.test,node-pool-gpu,256,96,12
`,
  'docs/pool-review.md': `# Node pool review

The node pool sizes after the October upgrade. The numbers come from
\`data/nodes.csv\`; run the block to count them again.

${FENCE}bash
# nodes per node pool
cut -d, -f2 data/nodes.csv | tail -n +2 | sort | uniq -c
${FENCE}

## Findings

- **node-pool-b** is the one to watch: one node is above 90 % memory
- node-pool-gpu has room for the next two quarters
`,
  'scripts/capacity_report.py': `"""Memory use per node pool, from data/nodes.csv."""
import csv
from collections import defaultdict
from pathlib import Path

WARN_AT = 80  # percent
NODES = Path(__file__).resolve().parent.parent / "data" / "nodes.csv"


def load(path):
    with open(path, newline="") as handle:
        return list(csv.DictReader(handle))


def by_pool(nodes):
    pools = defaultdict(lambda: {"nodes": 0, "total": 0, "used": 0})
    for node in nodes:
        pool = pools[node["pool"]]
        pool["nodes"] += 1
        pool["total"] += int(node["memory_gib"])
        pool["used"] += int(node["memory_used_gib"])
    return pools


def main():
    nodes = load(NODES)
    print(f"{'node pool':<16}{'nodes':>6}{'memory':>10}{'used':>8}")
    for name, pool in sorted(by_pool(nodes).items()):
        percent = 100 * pool["used"] / pool["total"]
        flag = "  <- above the warning line" if percent >= WARN_AT else ""
        print(f"{name:<16}{pool['nodes']:>6}{pool['total']:>6} GiB{percent:>7.0f}%{flag}")
    busiest = max(nodes, key=lambda n: int(n["memory_used_gib"]) / int(n["memory_gib"]))
    print(f"\\nBusiest node: {busiest['node']} ({busiest['pods']} pods)")


if __name__ == "__main__":
    main()
`,
  'scripts/check_endpoints.sh': `#!/bin/sh
# the endpoints the synthetic checks call (nothing is contacted here)
grep -E 'https://' config/app.yaml | sed 's/^ *//'
`,
};

/** The pages of docs/capacity-report.pdf (drawn with pdf-lib by files-run.mjs). */
export const PDF = {
  path: 'docs/capacity-report.pdf',
  title: 'Capacity report',
  subtitle: 'Platform node pools - October 2026',
  pages: [
    {
      heading: '1. Summary',
      lines: [
        'Three node pools carry the platform. After the upgrade to Kubernetes 1.34',
        'all of them have headroom, but node-pool-b is close to its warning line.',
        '',
        'This report lists the memory in use per pool and the recommendation',
        'for the next quarter. All figures are from the weekly capacity export.',
      ],
      table: [
        ['Node pool', 'Nodes', 'Memory', 'In use'],
        ['node-pool-a', '3', '192 GiB', '74 %'],
        ['node-pool-b', '2', '256 GiB', '74 %'],
        ['node-pool-gpu', '1', '256 GiB', '38 %'],
      ],
    },
    {
      heading: '2. Recommendation',
      lines: [
        'Add one node to node-pool-b before the November load test.',
        'Keep node-pool-a as it is; review node-pool-gpu in January.',
        '',
        'The alert on memory above 80 % stays; the busiest node is drained',
        'and rebalanced during the next maintenance window.',
      ],
    },
    {
      heading: '3. Method',
      lines: [
        'Memory in use is the working set of all pods on a node, averaged over',
        'seven days, divided by the node\'s allocatable memory.',
      ],
    },
  ],
};

/** The Document (in the local database, not a file) whose code block is run. */
export const RUN_DOCUMENT = {
  title: 'Capacity check',
  category: 'Runbooks',
  content: `# Capacity check

Run this before the weekly platform sync. It reads the capacity export in the
Files folder and prints every node above the warning line.

${FENCE}bash
# nodes above 80 % memory
awk -F, 'NR > 1 && 100 * $4 / $3 >= 80 { printf "%-26s %3.0f %%\\n", $1, 100 * $4 / $3 }' data/nodes.csv
${FENCE}

If a node is listed, open a card on the roadmap board and link the node pool
review.

${FENCE}python
import csv
rows = list(csv.DictReader(open("data/nodes.csv")))
print(len(rows), "nodes,", sum(int(r["pods"]) for r in rows), "pods")
${FENCE}
`,
};

/** What Find in Files is asked for: it is in Documents and in the folder's files. */
export const FIND_QUERY = 'node pool';

/** What is typed in the terminal. */
export const TERMINAL_LINES = ['ls', 'sh scripts/check_endpoints.sh', 'python3 scripts/capacity_report.py'];
