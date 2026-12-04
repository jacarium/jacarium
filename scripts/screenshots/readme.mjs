#!/usr/bin/env node
/**
 * The README's feature pictures (docs/screenshots/01-documents.webp ... phone-workflow.webp), retaken:
 * capture.mjs takes the PNGs of exactly those scenes into a temp directory (synthetic content, scratch backend,
 * see README.md next to this file for what it needs), and each becomes a WebP at the size the README uses -
 * 1600 px wide for the desktop shots, 786 px for the phone ones (cwebp -q 82, no metadata).
 *
 *   node scripts/screenshots/readme.mjs [--out <dir>] [--only a,b]      (default: docs/screenshots)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
// capture.mjs's shot id -> the file it writes (and the README shows)
const SHOTS = { documents: '01-documents', split: '02-documents-split', kanban: '04-kanban', tasks: '05-tasks', workflow: '06-workflow-builder', chat: '07-robin-chat', 'phone-documents': 'phone-documents', 'phone-kanban': 'phone-kanban', 'phone-tasks': 'phone-tasks', 'phone-workflow': 'phone-workflow' };
const OUT = path.resolve(opt('--out', path.join(REPO, 'docs', 'screenshots')));
const ids = opt('--only', '') ? opt('--only', '').split(',').map((s) => s.trim()) : Object.keys(SHOTS);
const unknown = ids.filter((id) => !SHOTS[id]);
if (unknown.length) { console.error(`unknown shot id: ${unknown.join(', ')} (known: ${Object.keys(SHOTS).join(', ')})`); process.exit(2); }
if (spawnSync('cwebp', ['-version'], { stdio: 'ignore' }).status !== 0) { console.error('cwebp is needed (brew install webp)'); process.exit(1); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jacarium-readme-shots-'));
try {
  const run = spawnSync(process.execPath, [path.join(HERE, 'capture.mjs'), '--out', work, '--contrast', 'none', '--only', ids.join(',')], { stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status || 1);
  fs.mkdirSync(OUT, { recursive: true });
  for (const id of ids) {
    const png = path.join(work, `${SHOTS[id]}.png`);
    if (!fs.existsSync(png)) { console.error(`capture.mjs wrote no ${SHOTS[id]}.png`); process.exitCode = 1; continue; }
    const webp = path.join(OUT, `${SHOTS[id]}.webp`);
    const made = spawnSync('cwebp', ['-quiet', '-q', '82', '-metadata', 'none', '-resize', id.startsWith('phone-') ? '786' : '1600', '0', png, '-o', webp], { stdio: 'inherit' });
    if (made.status !== 0) { process.exitCode = 1; continue; }
    console.log(`${path.relative(REPO, webp)}  ${(fs.statSync(webp).size / 1024).toFixed(0)} KB`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });   // this run's own temp directory
}
