/**
 * A realistic long document for the preview's performance tests (tests/preview-live-perf.test.mjs,
 * tests/preview-scroll-sync-live.test.mjs): about 2,000 lines of the mix a runbook has - headings on three
 * levels, paragraphs with inline code, emphasis and links, bullet, numbered and task lists, fenced code in the
 * highlighted languages (bash, python, yaml, json), tables, callouts, a quote, and two mermaid diagrams.
 * Deterministic (no randomness, no dates) and synthetic: example hosts and documentation address ranges only.
 */
const WORDS = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu'.split(' ');
const words = (seed, n) => Array.from({ length: n }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(' ');

const CODE = {
  bash: (s) => ['```bash', `# deploy step ${s}`, 'set -euo pipefail', `kubectl -n app-${s} rollout status deploy/api --timeout=120s`, `for pod in $(kubectl -n app-${s} get pods -o name); do`, '  kubectl logs "$pod" --tail=20 | grep -i error || true', 'done', `curl -fsS https://api-${s}.example.com/healthz`, '```'],
  python: (s) => ['```python', 'import json', '', '', `def summarise_${s}(rows):`, '    """Return the totals per service."""', '    totals = {}', '    for row in rows:', '        totals[row["service"]] = totals.get(row["service"], 0) + row["count"]', '    return json.dumps(totals, indent=2)', '```'],
  yaml: (s) => ['```yaml', 'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', `  name: api-${s}`, '  labels:', '    tier: backend', 'spec:', `  replicas: ${(s % 4) + 1}`, '  template:', '    spec:', '      containers:', `        - image: registry.example.com/api:${s}.0.0`, '```'],
  json: (s) => ['```json', '{', `  "service": "api-${s}",`, '  "address": "192.0.2.10",', `  "port": ${8000 + s},`, '  "tags": ["blue", "canary"],', '  "healthy": true', '}', '```'],
};
const LANGS = ['bash', 'python', 'yaml', 'json'];

function section(s) {
  const out = [];
  out.push(`## Section ${s}: ${words(s, 4)}`, '');
  out.push(`This section covers ${words(s + 1, 14)}. Run \`kubectl get pods -n app-${s}\` first, then read the [upstream notes](https://docs.example.com/section/${s}) and keep **${words(s + 2, 3)}** in mind while *${words(s + 3, 4)}*.`, '');
  out.push(`${words(s + 4, 22)}; see also \`config/app-${s}.yaml\` and <https://status.example.com/${s}>.`, '');
  out.push(`### Checklist ${s}`, '');
  for (let i = 1; i <= 5; i++) out.push(`- ${words(s + i, 7)} with \`step-${s}-${i}\``);
  out.push('');
  for (let i = 1; i <= 4; i++) out.push(`${i}. ${words(s + 10 + i, 9)}`);
  out.push('');
  out.push(`- [ ] ${words(s + 20, 5)}`, `- [x] ${words(s + 21, 5)}`, '');
  out.push(...CODE[LANGS[s % LANGS.length]](s), '');
  if (s % 3 === 0) {
    out.push('| Service | Region | Replicas | Notes |', '|---|---|---:|---|');
    for (let i = 1; i <= 5; i++) out.push(`| api-${s}-${i} | region-${(s + i) % 5} | ${i + 1} | ${words(s + i, 4)} |`);
    out.push('');
  }
  if (s % 5 === 0) out.push('> [!NOTE]', `> ${words(s + 30, 12)}.`, '');
  if (s % 7 === 0) out.push(`> ${words(s + 40, 16)}`, `> ${words(s + 41, 10)}`, '');
  out.push(`### Details ${s}`, '');
  for (let i = 1; i <= 3; i++) out.push(`${words(s + 50 + i, 26)}. EDITMARK-${s}-${i} ${words(s + 60 + i, 12)}.`, '');
  return out;
}

const MERMAID_ONE = ['```mermaid', 'graph TD', '  Start[Request] --> Gate{Authorised?}', '  Gate -- yes --> Api[API]', '  Gate -- no --> Deny[Denied]', '  Api --> Store[(Store)]', '```'];
const MERMAID_TWO = ['```mermaid', 'sequenceDiagram', '  participant C as Client', '  participant A as API', '  C->>A: request', '  A-->>C: response', '```'];

/**
 * The document's text and what the tests need to know about it.
 * `directives`: the variant with the wrapping directives, as the editor inserts them (each marker on its own
 * line): a [[centerpage]] cover, a [[header]] and a [[footer]], and a [[toc]] listing every section.
 * `rawTable`: one raw HTML table - what still makes a document render whole.
 */
export function previewPerfFixture({ sections = 40, directives = false, rawTable = false } = {}) {
  const lines = [];
  if (directives) {
    lines.push('[[centerpage]]', '# Operations runbook', '', 'COVERMARK the cover line.', '[[/centerpage]]', '', '[[header]]', 'HEADERMARK Operations runbook', '[[/header]]', '', '[[footer]]', 'FOOTERMARK internal use', '[[/footer]]', '');
    lines.push('# Table of Contents', '', '[[toc]]');
    for (let s = 1; s <= sections; s++) lines.push(`- [Section ${s}](#section-${s}-${words(s, 4).replace(/ /g, '-')})`, `  - [Checklist ${s}](#checklist-${s})`, `  - [Details ${s}](#details-${s})`);
    lines.push('[[/toc]]', '');
  }
  lines.push(...(directives ? ['# Runbook'] : ['# Operations runbook']), '', `${words(1, 30)}.`, '');
  if (rawTable) lines.push('<table><tr><td>raw</td><td>table</td></tr></table>', '');
  for (let s = 1; s <= sections; s++) {
    lines.push(...section(s));
    if (s === 8) lines.push('### Request flow', '', ...MERMAID_ONE, '');
    if (s === 24) lines.push('### Call sequence', '', ...MERMAID_TWO, '');
  }
  // one long block for the scroll-sync test: a single fenced block far taller than the view
  lines.push('## Long listing', '', '```bash', ...Array.from({ length: 220 }, (_, i) => `echo "LONGBLOCK line ${i + 1}: ${words(i, 6)}"`), '```', '', `${words(99, 20)}. ENDMARK`, '');
  const text = lines.join('\n');
  return { text, lines: lines.length, chars: text.length, sections };
}
