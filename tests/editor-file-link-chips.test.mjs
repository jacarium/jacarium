#!/usr/bin/env node
/**
 * The links to files of Files in the editor ([[file:...]], src/utils/fileLinks.js; drawn by
 * src/components/features/documents/codemirror/docLinkChips.js next to the document links' chips; the
 * spell-check skip in spellcheckSkip.js), with the real modules bundled by esbuild into jsdom (no layout):
 *
 *   - a directive is drawn as a chip carrying the file's NAME (the folder is in its tooltip); with custom
 *     text the chip shows that text; an escaped path shows its real name; the text underneath stays the
 *     directive; a file that is not in the folder is a muted "File not found" chip, and so is a path that is
 *     not one of the folder ("..", absolute) - which the files' resolver is never asked about;
 *   - the chip sits next to a document chip from the ONE resolver (resolve.fileLinks), and is told apart by
 *     its class (the file glyph) and data-file-link-chip;
 *   - the caret inside the directive, or a selection reaching into it, shows the text; Backspace after the
 *     chip removes the whole directive, the arrows step over it;
 *   - a new resolver (the file gone, Files hidden, no resolver at all) redraws the chips with no document
 *     change: "File not found", then the muted name where Files is not available;
 *   - the directive inside a code fence gets no chip; skipRanges covers it.
 *
 * Synthetic names only. Run: node tests/editor-file-link-chips.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, isBuiltin } from 'node:module';
import { installEditorSurfaceInJsdom } from './helpers/editor-surface.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const req = createRequire(path.join(REPO, 'package.json'));
function resolvable(name) { try { req.resolve(name); return true; } catch { return false; } }
for (const dep of ['esbuild', 'yjs']) {
  if (!resolvable(dep)) { console.error(`Missing dependency "${dep}". Run: npm install`); process.exit(1); }
}
if (!resolvable('jsdom')) { console.log('SKIP: test-only dependency "jsdom" not installed (npm install --no-save jsdom fake-indexeddb)'); process.exit(0); }

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 300) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-file-link-chips-'));
const ENTRY = path.join(WORKDIR, 'entry.js');
fs.writeFileSync(ENTRY, `
export { CodeMirrorSurface } from '@worktree/src/components/features/documents/codemirror/CodeMirrorSurface.js';
export { skipRanges } from '@worktree/src/components/features/documents/codemirror/spellcheckSkip.js';
export { docLinkChipRanges } from '@worktree/src/components/features/documents/codemirror/docLinkChips.js';
export { markdownLanguage } from '@worktree/src/components/features/documents/codemirror/markdownLanguage.js';
export { createDocLinkResolver } from '@worktree/src/utils/docLinks.js';
export { createFileLinkResolver, fileLinkDirective } from '@worktree/src/utils/fileLinks.js';
export { EditorState } from '@codemirror/state';
export { deleteCharBackward, cursorCharLeft, cursorCharRight } from '@codemirror/commands';
`);
const { build } = await import(req.resolve('esbuild'));
const BUNDLE = path.join(WORKDIR, 'bundle.cjs');
await build({
  entryPoints: [ENTRY], bundle: true, outfile: BUNDLE, format: 'cjs', platform: 'node',
  loader: { '.js': 'js', '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"development"' },
  nodePaths: [path.join(REPO, 'node_modules')],
  plugins: [{ name: 'alias', setup(b) {
    b.onResolve({ filter: /^@worktree\// }, (args) => ({ path: path.join(REPO, args.path.replace(/^@worktree\//, '')) }));
    b.onResolve({ filter: /^[a-zA-Z][^:]*$|^@[a-zA-Z]/ }, (args) => { if (isBuiltin(args.path)) return { path: args.path, external: true }; try { return { path: req.resolve(args.path) }; } catch { return null; } });
  } }],
  logLevel: 'warning',
});

const { JSDOM } = await import(req.resolve('jsdom'));
const dom = new JSDOM('<!doctype html><html><body><div id="a"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const define = (name, value) => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'InputEvent', 'CustomEvent', 'MutationObserver', 'localStorage', 'sessionStorage', 'getComputedStyle']) define(name, window[name]);
define('requestAnimationFrame', (cb) => setTimeout(cb, 0));
define('cancelAnimationFrame', (id) => clearTimeout(id));
class FakeObserver { observe() {} unobserve() {} disconnect() {} }
define('ResizeObserver', FakeObserver); window.ResizeObserver = FakeObserver;
installEditorSurfaceInJsdom(window);
const mod = createRequire(import.meta.url)(BUNDLE);
const { CodeMirrorSurface, skipRanges, docLinkChipRanges, markdownLanguage, createDocLinkResolver, createFileLinkResolver, fileLinkDirective, EditorState, deleteCharBackward, cursorCharLeft, cursorCharRight } = mod;
const { document } = window;

const D = '11111111-2222-4333-8444-555555555555';
const ODD = 'Drafts/odd [1] 50% a|b.md';
const there = new Set(['Runbooks/Sample triage.md', 'README.md', ODD]);
const asked = [];
const resolverOf = (files) => { const r = createDocLinkResolver([{ id: 1, stableId: D, title: 'Sample note' }]); r.fileLinks = files; return r; };
const filesNow = () => createFileLinkResolver({ exists: (p) => { asked.push(p); return there.has(p); } });
const resolve = resolverOf(filesNow());
const DOC = `Intro [[file:Runbooks/Sample triage.md]] then [[file:README.md|read me]] and ${fileLinkDirective(ODD)} and [[doc:${D}]]\nGone [[file:Runbooks/Removed.md]] and [[file:../outside.md]] and [[file:/abs.md]]\n\n\`\`\`\n[[file:README.md]]\n\`\`\`\n`;

const host = document.getElementById('a');
const surface = new CodeMirrorSurface({ parent: host, doc: DOC, docLinkResolver: resolve, handlers: {} });
await sleep(50);
const fileChips = () => Array.from(surface.contentDOM.querySelectorAll('.cm-file-link-chip')).map((c) => ({ text: c.textContent, state: c.getAttribute('data-file-link-chip'), missing: c.classList.contains('cm-doc-link-chip-missing'), title: c.getAttribute('title'), shared: c.classList.contains('cm-doc-link-chip') }));
const chipCount = () => { let n = 0; docLinkChipRanges(surface.view.state, [{ from: 0, to: surface.view.state.doc.length }], surface.docLinkResolver).between(0, surface.view.state.doc.length, () => { n += 1; }); return n; };

console.log('\n--- the chips ---');
check('one chip per directive outside code: six file links and the document link (the fenced one gets none)', chipCount() === 7, chipCount());
let c = fileChips();
check('a file that is there: the file\'s NAME; custom text; an escaped path shows its real name', c.length === 6 && c[0].text === 'Sample triage.md' && c[1].text === 'read me' && c[2].text === 'odd [1] 50% a|b.md' && c.slice(0, 3).every((x) => x.state === 'found' && !x.missing), JSON.stringify(c));
check('the tooltip tells the whole path and the directive underneath', c[0].title === 'Link to the file "Runbooks/Sample triage.md" - [[file:Runbooks/Sample triage.md]]', c[0].title);
check('a file that is not in the folder: a muted "File not found" chip with the path', c[3].missing && c[3].state === 'missing' && c[3].text === 'File not found: Runbooks/Removed.md', JSON.stringify(c[3]));
check('a path outside the folder ("..", absolute): "File not found" too', c[4].missing && c[4].text === 'File not found: ../outside.md' && c[5].missing && c[5].text === 'File not found: /abs.md' && /Not a path inside the Files folder/.test(c[4].title), JSON.stringify(c.slice(4)));
check('...and the files\' resolver was never asked about it', asked.length > 0 && asked.every((p) => there.has(p) || p === 'Runbooks/Removed.md'), asked.join(','));
check('a file chip is the document chip\'s own class plus its own (the glyph); the document chip beside it is not a file chip', c.every((x) => x.shared) && surface.contentDOM.querySelectorAll('.cm-doc-link-chip:not(.cm-file-link-chip)').length === 1 && surface.contentDOM.querySelector('.cm-doc-link-chip:not(.cm-file-link-chip)').textContent === 'Sample note');
check('the text underneath is untouched: .value is the directive', surface.value === DOC);
check('the chips hold text only (nothing for a spell checker, no markup from a name)', Array.from(surface.contentDOM.querySelectorAll('.cm-file-link-chip')).every((el) => !el.querySelector('*')));

console.log('\n--- the caret and the selection ---');
const first = DOC.indexOf('[[file:');
const firstEnd = DOC.indexOf(']]', first) + 2;
surface.setSelectionRange(first + 9, first + 9);
await sleep(20);
check('the caret inside a directive: that one shows as text, the others stay chips', chipCount() === 6 && surface.contentDOM.textContent.includes('[[file:Runbooks/Sample triage.md]]'), chipCount());
surface.setSelectionRange(first - 2, first + 4);
await sleep(20);
check('a selection reaching into it: the same', chipCount() === 6);
surface.setSelectionRange(first, first);
await sleep(20);
cursorCharRight(surface.view);
check('ArrowRight from before the chip steps over it in one move', surface.selectionStart === firstEnd, surface.selectionStart);
cursorCharLeft(surface.view);
check('...and ArrowLeft steps back over it', surface.selectionStart === first, surface.selectionStart);
surface.setSelectionRange(firstEnd, firstEnd);
await sleep(20);
check('the caret right after the directive keeps the chip', chipCount() === 7);
deleteCharBackward(surface.view);
await sleep(20);
check('Backspace there removes the whole directive (an atomic range), nothing else', surface.value === DOC.replace('[[file:Runbooks/Sample triage.md]]', ''), JSON.stringify(surface.value.slice(0, 40)));
surface.view.dispatch({ changes: { from: first, to: first, insert: '[[file:Runbooks/Sample triage.md]]' } });
check('the document is as it was', surface.value === DOC);

console.log('\n--- the resolver ---');
surface.setSelectionRange(0, 0);
there.delete('README.md');
surface.setDocLinkResolver(resolverOf(filesNow()));
await sleep(20);
c = fileChips();
check('the file gone (a new resolver): its chip turns "File not found" with its label, the others stay, the document is unchanged', c[1].missing && c[1].text === 'File not found: read me' && !c[0].missing && surface.value === DOC, JSON.stringify(c.slice(0, 2)));
there.add('README.md');
surface.setDocLinkResolver(resolverOf(filesNow()));
await sleep(20);
check('...and back again', fileChips()[1].text === 'read me' && !fileChips()[1].missing);
surface.setDocLinkResolver(resolverOf(createFileLinkResolver({ exists: () => undefined })));
await sleep(20);
check('a file not looked at yet is drawn as a chip with its name, not as "not found"', fileChips()[3].text === 'Removed.md' && !fileChips()[3].missing);
surface.setDocLinkResolver(resolverOf(createFileLinkResolver({ available: false, reason: 'Files is not shown.' })));
await sleep(20);
c = fileChips();
check('Files not available: muted chips with the name and the reason as tooltip; a path outside the folder still says "File not found"', c[0].missing && c[0].state === 'unavailable' && c[0].text === 'Sample triage.md' && /^Files is not shown\. - \[\[file:/.test(c[0].title) && c[4].text === 'File not found: ../outside.md', JSON.stringify([c[0], c[4]]));
surface.setDocLinkResolver(createDocLinkResolver([]));
await sleep(20);
check('a documents-only resolver, and none at all: nothing is known of Files - muted names', fileChips().slice(0, 3).every((x) => x.state === 'unavailable') && (surface.setDocLinkResolver(null), true));
await sleep(20);
check('...no resolver', fileChips().slice(0, 3).every((x) => x.state === 'unavailable' && x.missing));
surface.setDocLinkResolver(resolve);
await sleep(20);
check('the resolver back: the names again', fileChips()[0].text === 'Sample triage.md' && !fileChips()[0].missing);

console.log('\n--- the spell-check skip ---');
const state = EditorState.create({ doc: `Prose [[file:Runbooks/Sample triage.md]] more ${fileLinkDirective(ODD, 'x')} [[toc]] end`, extensions: [markdownLanguage] });
const ranges = skipRanges(state, 0, state.doc.length);
const covered = (needle) => { const i = state.doc.toString().indexOf(needle); return ranges.some((r) => r.from <= i && r.to >= i + needle.length); };
check('skipRanges covers the directive, with spaces, an escaped path and custom text (and still [[toc]])', covered('[[file:Runbooks/Sample triage.md]]') && covered(fileLinkDirective(ODD, 'x')) && covered('[[toc]]'), JSON.stringify(ranges));
check('...and not the prose around them', !ranges.some((r) => r.from <= 0 && r.to >= 5) && !covered(' more '));

surface.destroy();
fs.rmSync(WORKDIR, { recursive: true, force: true });
console.log(`\n${failed === 0 ? 'All checks passed' : `${failed} check(s) failed`}`);
process.exit(failed ? 1 : 0);
