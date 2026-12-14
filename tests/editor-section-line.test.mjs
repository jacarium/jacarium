#!/usr/bin/env node
/**
 * The editor's "current section" line, the parts that run without a browser
 * (src/components/features/documents/codemirror/sectionPath.js on a real CodeMirror state with the editor's
 * Markdown language; the live behaviour is in tests/editor-section-line-live.test.mjs):
 *
 *   1. the headings come from the syntax tree: ATX and Setext headings, top level only; `#` lines inside fenced
 *      code (backticks, tildes) and indented code are not headings; a front matter block is skipped (its last
 *      line would read as a Setext heading); a heading's text is plain (its marks and inline markup's marks
 *      left out);
 *   2. the chain of a position: the nearest heading at or before it and each nearer-to-the-top heading of a
 *      lower level; a sibling replaces a sibling, a higher level closes the lower ones;
 *   3. the list is built once per tree (the same tree answers the same object: a scroll frame does no scan);
 *   4. the setting (src/utils/editorSurface.js): on unless switched off, stored per device, announced by an
 *      event; and the wiring read from the sources.
 *
 * Run: node tests/editor-section-line.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(REPO, 'package.json'));
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 700) : ''}`); if (!ok) failed++; };

// the plugin's module and the editor's language, bundled for node (the sources import the Vite way)
const esbuild = req('esbuild');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'section-line-'));
process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
const cm = path.join(REPO, 'src/components/features/documents/codemirror');
const entry = path.join(dir, 'entry.mjs');
fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(cm, 'sectionPath.js'))};\nexport { markdownLanguage } from ${JSON.stringify(path.join(cm, 'markdownLanguage.js'))};\nexport { EditorState } from '@codemirror/state';\nexport { ensureSyntaxTree, syntaxTree } from '@codemirror/language';\nexport * as surface from ${JSON.stringify(path.join(REPO, 'src/utils/editorSurface.js'))};\nexport * as preview from ${JSON.stringify(path.join(REPO, 'src/components/features/documents/previewSection.js'))};\n`);
const out = path.join(dir, 'bundle.cjs');
await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent', nodePaths: [path.join(REPO, 'node_modules')], absWorkingDir: REPO });
const { headingIndex, headingChain, frontMatterEnd, markdownLanguage, EditorState, ensureSyntaxTree, SECTION_PATH_LARGE_CHARS, surface, preview } = req(out);

const stateOf = (text) => EditorState.create({ doc: text, extensions: [markdownLanguage] });
const headingsOf = (text) => { const state = stateOf(text); const tree = ensureSyntaxTree(state, state.doc.length, 5000); return { state, tree, ...headingIndex(state, tree) }; };
const brief = (list) => list.map((h) => `${h.level}:${h.text}`);
const chainAt = (text, marker) => { const { headings } = headingsOf(text); return brief(headingChain(headings, text.indexOf(marker))); };

// ---- 1. what is a heading
const DOC = [
  '# Title', '', 'Intro.', '',
  '## Steps', '', '```bash', '# a bash comment', '## another one', 'echo hi', '```', '',
  '~~~yaml', '# a yaml comment', 'key: value', '~~~', '',
  '    # indented code, not a heading', '',
  '> # a heading inside a quote', '',
  '- # a heading inside a list item', '',
  '### Run `kubectl` with **care** and a [link](https://docs.example.com/x "t") ###', '', 'RUNTEXT', '',
  'Setext one', '==========', '', 'S1TEXT', '',
  'Setext two', '----------', '', 'S2TEXT', '',
  '#NoSpace is not a heading', '', '####### seven is not a heading', '',
  '## ~~Old~~ name', '',
].join('\n');
let h = headingsOf(DOC);
check('ATX and Setext headings of the top level, in order, with their levels and plain text', JSON.stringify(brief(h.headings)) === JSON.stringify(['1:Title', '2:Steps', '3:Run kubectl with care and a link', '1:Setext one', '2:Setext two', '2:Old name']), JSON.stringify(brief(h.headings)));
check('"#" lines inside fenced code (``` and ~~~) and indented code are not headings', !h.headings.some((x) => /comment|another one|indented/.test(x.text)));
check('a heading inside a quote or a list item is part of that block, not a section', !h.headings.some((x) => /inside a/.test(x.text)));
check('"#NoSpace" and seven hashes are not headings', !h.headings.some((x) => /NoSpace|seven/.test(x.text)));
check('each heading carries where it starts', h.headings.every((x) => DOC.slice(x.from).startsWith(x.level && (DOC[x.from] === '#' ? '#'.repeat(x.level) + ' ' : 'Setext'))), JSON.stringify(h.headings.map((x) => DOC.slice(x.from, x.from + 12))));

// the front matter
const FM = ['---', 'title: A title', 'tags: demo', '---', '', 'Intro.', '', '# Real heading', '', 'BODY'].join('\n');
h = headingsOf(FM);
check('a front matter block is skipped: its last line is not a Setext heading', JSON.stringify(brief(h.headings)) === JSON.stringify(['1:Real heading']) && frontMatterEnd(h.state.doc) === FM.indexOf('---', 4) + 3, JSON.stringify(brief(h.headings)));
check('... closed by "..." too; and a "---" that is not on the first line is no front matter', frontMatterEnd(stateOf('---\na: b\n...\n\n# H').doc) > 0 && frontMatterEnd(stateOf('\n---\na: b\n---\n').doc) === 0 && frontMatterEnd(stateOf('# H\n\n---\n').doc) === 0);
check('an unclosed "---" on the first line is a rule, not a front matter: the headings after it count', JSON.stringify(brief(headingsOf('---\n\n# After the rule\n\ntext').headings)) === JSON.stringify(['1:After the rule']));
check('a document without headings has none', headingsOf('Only text.\n\n```sh\n# comment\n```\n').headings.length === 0);

// ---- 2. the chain
check('before the first heading: no chain', chainAt('Intro\n\n# A\n\ntext', 'Intro').length === 0);
check('under a first-level heading: that heading', JSON.stringify(chainAt(DOC, 'Intro.')) === JSON.stringify(['1:Title']));
check('inside the fenced block of a second-level section: the hierarchy, the code\'s "#" lines ignored', JSON.stringify(chainAt(DOC, 'echo hi')) === JSON.stringify(['1:Title', '2:Steps']), JSON.stringify(chainAt(DOC, 'echo hi')));
check('three levels', JSON.stringify(chainAt(DOC, 'RUNTEXT')) === JSON.stringify(['1:Title', '2:Steps', '3:Run kubectl with care and a link']));
check('a new first-level heading starts a new chain; its second level joins it', JSON.stringify(chainAt(DOC, 'S1TEXT')) === JSON.stringify(['1:Setext one']) && JSON.stringify(chainAt(DOC, 'S2TEXT')) === JSON.stringify(['1:Setext one', '2:Setext two']));
const SIB = '# A\n\n## B\n\n### C\n\nCTEXT\n\n### D\n\nDTEXT\n\n## E\n\nETEXT\n\n#### F\n\nFTEXT\n';
check('a sibling replaces a sibling; a higher level closes the lower ones; a skipped level still chains', JSON.stringify(chainAt(SIB, 'CTEXT')) === JSON.stringify(['1:A', '2:B', '3:C']) && JSON.stringify(chainAt(SIB, 'DTEXT')) === JSON.stringify(['1:A', '2:B', '3:D']) && JSON.stringify(chainAt(SIB, 'ETEXT')) === JSON.stringify(['1:A', '2:E']) && JSON.stringify(chainAt(SIB, 'FTEXT')) === JSON.stringify(['1:A', '2:E', '4:F']));
const sib = headingsOf(SIB);
const posB = SIB.indexOf('## B');
check('a heading starting exactly at the position: in the chain when inclusive, left out when not', JSON.stringify(brief(headingChain(sib.headings, posB, true))) === JSON.stringify(['1:A', '2:B']) && JSON.stringify(brief(headingChain(sib.headings, posB, false))) === JSON.stringify(['1:A']));
check('a document that starts at a lower level chains from there', JSON.stringify(chainAt('## Only second\n\n### Third\n\nTEXT', 'TEXT')) === JSON.stringify(['2:Only second', '3:Third']));

// ---- 3. once per tree
const big = Array.from({ length: 4000 }, (_, i) => (i % 40 === 0 ? `## Section ${i / 40}` : `Line ${i} of text.`)).join('\n\n');
const b = headingsOf(big);
check('the list of a tree is built once: asking again answers the same object', headingIndex(b.state, b.tree) === headingIndex(b.state, b.tree) && b.headings.length === 100 && b.upto === b.tree.length);
let steps = 0;
const many = Array.from({ length: 20000 }, (_, i) => ({ from: i * 10, level: (i % 3) + 1, text: `h${i}` }));
const probe = new Proxy(many, { get(target, key) { if (typeof key === 'string' && /^\d+$/.test(key)) steps += 1; return target[key]; } });
const chain = headingChain(probe, 150000);
check(`the chain of a position among 20,000 headings reads a handful of them (${steps}), not the list`, chain.length >= 1 && steps < 80, String(steps));
check('a big document is followed after a pause, not per keystroke', SECTION_PATH_LARGE_CHARS >= 100000);

// ---- 4. the setting and the wiring
{
  const store = new Map();
  const events = [];
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); } };
  globalThis.window = { dispatchEvent: (e) => { events.push(e.type); return true; } };
  globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
  check('the setting is on when nothing is stored (on for everyone after the upgrade)', surface.isSectionLineEnabled() === true && surface.SECTION_LINE_SETTING === 'documentsSectionLine');
  surface.setSectionLineEnabled(false);
  check('switched off: stored as "false" on this device and announced', surface.isSectionLineEnabled() === false && store.get('documentsSectionLine') === 'false' && events.join() === surface.SECTION_LINE_CHANGED_EVENT);
  surface.setSectionLineEnabled(true);
  check('switched on again: stored and announced', surface.isSectionLineEnabled() === true && store.get('documentsSectionLine') === 'true' && events.length === 2);
  check('it does not touch the spelling setting next to it', surface.isSpellcheckEnabled() === true && !store.has('documentsSpellcheck'));
}
const settings = read('src/components/common/modals/settings/EditorSettings.jsx');
check('Settings > Editor: the shared Toggle, labelled "Show current section", with its description', /<Toggle label="Show current section" checked=\{sectionLine\} onChange=\{changeSectionLine\} testId="editor-section-line-toggle"\s+hint="Show the heading path of the section you are in above the text\./.test(settings) && /import \{ Button, ButtonRow, Checkbox, Field, Note, Section, Toggle \} from '\.\/ui';/.test(settings));
const editor = read('src/components/features/documents/DocumentEditor.jsx');
check('the editor follows the setting live, and shows the line neither in the phone layout nor in zen mode', /window\.addEventListener\(SECTION_LINE_CHANGED_EVENT, onSectionLine\)/.test(editor) && /const showSectionLine = sectionLineOn && !isMobile && !zenMode && !codeMode;/.test(editor));
check('the line is rendered inside the editor\'s own box, right before the CodeMirror surface (under the toolbar and the notices)', /\{showSectionLine && <SectionLine chain=\{section\.chain\} inset=\{section\.inset\} onGo=\{goToHeading\} \/>\}\s*<CodeMirrorEditor/.test(editor) && editor.indexOf('testId="document-sync-banner"') < editor.indexOf('<SectionLine chain') && editor.indexOf('data-testid="editor-toolbar"') < editor.indexOf('<SectionLine chain'));
const lineSrc = read('src/components/features/documents/SectionLine.jsx');
check('SectionLine: a nav named "Current section", aria-live off, buttons with labels and tooltips, a fixed height in rem, theme tokens only', /aria-label="Current section"/.test(lineSrc) && /aria-live="off"/.test(lineSrc) && /aria-label=\{`Go to heading: \$\{heading\.text\}`\}/.test(lineSrc) && /title=\{heading\.text\}/.test(lineSrc) && /height: `\$\{SECTION_LINE_REM\}rem`/.test(lineSrc) && /bg-os-card border-b border-os-border text-xs text-os-text-secondary/.test(lineSrc) && !/#[0-9a-fA-F]{3,6}\b|rgb\(/.test(lineSrc));
const plugin = read('src/components/features/documents/codemirror/sectionPath.js');
check('the plugin measures on scroll and on a change of the text or the tree only - never on every view update - and not at all for a document too tall for CodeMirror (the huge-document scroll fault)', /if \(!\(update\.docChanged \|\| treeChanged\(update\)\)\) return;/.test(plugin) && !/geometryChanged|viewportChanged \|\|/.test(plugin.replace(/\/\/.*$/gm, '')) && /enabled: \(\) => this\._sectionLineOn && !this\._hugeDocument && !this\._code,/.test(read('src/components/features/documents/codemirror/CodeMirrorSurface.js')));
check('the plugin reads headings from the syntax tree (no pattern over the text for them) and measures through CodeMirror', /tree\.topNode\.firstChild/.test(plugin) && /view\.requestMeasure\(this\.measure\)/.test(plugin) && !/\/\^#/.test(plugin) && !/doc\.toString\(\)|sliceDoc\(0/.test(plugin));

// ---- the preview's line (previewSection.js): the editor's headings, and the chain of the place a preview is scrolled to
{
  const FRONT = ['---', 'title: Front matter title', '---', '', 'Intro.', '', DOC].join('\n');
  for (const [name, text] of [['the document', DOC], ['a document with a front matter block', FRONT]]) {
    const fromEditor = headingsOf(text).headings.map((h) => [h.from, h.level, h.text]);
    const fromPreview = preview.previewHeadings(text).headings.map((h) => [h.from, h.level, h.text]);
    check(`preview: ${name} has the editor's headings - the same parser, the same texts, the same places (${fromPreview.length})`, fromPreview.length > 4 && JSON.stringify(fromPreview) === JSON.stringify(fromEditor), JSON.stringify({ fromPreview, fromEditor }));
  }
  check('preview: Windows line ends give the same headings', JSON.stringify(brief(preview.previewHeadings(DOC.replace(/\n/g, '\r\n')).headings)) === JSON.stringify(brief(headingsOf(DOC).headings)));
  {
    // a long text is read in stretches: the same headings, handed over later, and it can be stopped
    const long = Array.from({ length: 400 }, (_, i) => `## Topic ${i + 1}\n\n${'alpha bravo charlie delta echo. '.repeat(40)}\n\n\`\`\`bash\n# not a heading ${i}\n\`\`\`\n`).join('\n');
    let handed = null;
    let stretches = 0;
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => { stretches += 1; return realTimeout(fn, ms); };
    try {
      preview.previewHeadingsLater(long, (index) => { handed = index; }, 1);
      const nothingYet = handed === null;
      for (let i = 0; i < 4000 && handed === null; i++) await new Promise((r) => realTimeout(r, 1));
      const whole = preview.previewHeadings(long).headings;
      check(`preview: a long text (${long.length} characters) is read in stretches (${stretches}), not in one go, and gives the same headings (${whole.length})`, nothingYet && stretches > 2 && !!handed && whole.length === 400 && JSON.stringify(handed.headings) === JSON.stringify(whole) && handed.doc.lines === long.split('\n').length, JSON.stringify({ nothingYet, stretches, got: handed && handed.headings.length }));
      let late = false;
      const stop = preview.previewHeadingsLater(long, () => { late = true; }, 1);
      stop();
      await new Promise((r) => realTimeout(r, 300));
      check('preview: ... and a reading that was stopped hands nothing over', late === false);
    } finally { globalThis.setTimeout = realTimeout; }
  }
  check('preview: no text, no headings', preview.previewHeadings('').headings.length === 0 && preview.previewHeadings(null).headings.length === 0);

  // a preview without a browser: every top-level block of the text is a box 40 px high under 16 px of padding,
  // carrying its source line as the real preview's blocks do (data-source-line)
  const lines = DOC.split('\n');
  const starts = [];
  for (let i = 0, fence = null; i < lines.length; i++) {
    const text = lines[i];
    const mark = /^(```|~~~)/.exec(text);
    if (fence) { if (mark && mark[1] === fence) fence = null; continue; }
    if (mark) { fence = mark[1]; starts.push(i + 1); continue; }
    if (text.trim() === '' || /^(=+|-+)$/.test(text)) continue;
    if (i === 0 || lines[i - 1].trim() === '') starts.push(i + 1);
  }
  const BLOCK = 40; const PAD = 16; const BAR = 28;
  const container = { scrollTop: 0, clientHeight: 200, scrollHeight: PAD + starts.length * BLOCK + PAD };
  const blocks = starts.map((line, i) => ({
    getAttribute: () => String(line), hasAttribute: () => true,
    getBoundingClientRect: () => ({ top: PAD + i * BLOCK - container.scrollTop, bottom: PAD + (i + 1) * BLOCK - container.scrollTop }),
  }));
  Object.assign(container, { children: blocks, querySelector: () => blocks[0], querySelectorAll: () => blocks, getBoundingClientRect: () => ({ top: 0 }) });
  const index = preview.previewHeadings(DOC);
  const blockOf = (marker) => { const line = DOC.slice(0, DOC.indexOf(marker)).split('\n').length; let at = 0; for (let i = 0; i < starts.length; i++) if (starts[i] <= line) at = i; return at; };
  // scrolled so that the block holding `marker` is `into` px under the section line
  const chainFor = (marker, into = 10) => { container.scrollTop = Math.max(0, PAD + blockOf(marker) * BLOCK - BAR + into); return brief(preview.previewSectionChain(container, index, BAR, lines.length)); };
  container.scrollTop = 0;
  check('preview: at the top nothing is shown - the title is right there', preview.previewSectionChain(container, index, BAR, lines.length).length === 0);
  container.scrollTop = PAD - 2;
  check('preview: ... nor while only the preview\'s padding has scrolled out', preview.previewSectionChain(container, index, BAR, lines.length).length === 0);
  for (const marker of ['Intro.', 'echo hi', 'key: value', 'RUNTEXT', 'S1TEXT', 'S2TEXT']) {
    const got = chainFor(marker);
    const want = chainAt(DOC, marker);
    check(`preview: scrolled to "${marker}" the chain is the editor's for that place (${want.join(' > ')})`, want.length > 0 && JSON.stringify(got) === JSON.stringify(want), JSON.stringify({ got, want }));
  }
  check('preview: a heading that is the first block under the line is not yet in the chain', JSON.stringify(chainFor('## Steps', 0)) === JSON.stringify(['1:Title']), JSON.stringify(chainFor('## Steps', 0)));
  check('preview: ... and joins it once it has started to slide under the line', JSON.stringify(chainFor('## Steps', 3)) === JSON.stringify(['1:Title', '2:Steps']), JSON.stringify(chainFor('## Steps', 3)));
  const steps = index.headings.find((h) => h.text === 'Steps');
  check('preview: a heading\'s source line, and the offset that puts its block right under the line', preview.previewHeadingLine(index, steps) === 5 && preview.previewOffsetForHeading(container, index, steps, BAR, lines.length) === PAD + blockOf('## Steps') * BLOCK - BAR, JSON.stringify([preview.previewHeadingLine(index, steps), preview.previewOffsetForHeading(container, index, steps, BAR, lines.length)]));
  container.scrollTop = preview.previewOffsetForHeading(container, index, steps, BAR, lines.length);
  check('preview: ... where the line shows its parent, as after a click in the editor\'s', JSON.stringify(brief(preview.previewSectionChain(container, index, BAR, lines.length))) === JSON.stringify(['1:Title']));
  check('preview: a preview with no blocks, or a text with no headings, has no chain', preview.previewSectionChain({ ...container, querySelector: () => null, querySelectorAll: () => [] }, index, BAR).length === 0 && preview.previewSectionChain(container, preview.previewHeadings('plain\n\ntext'), BAR).length === 0 && preview.previewSectionChain(null, index, BAR).length === 0);

  const hook = read('src/components/features/documents/usePreviewSection.js');
  const previewSrc = read('src/components/features/documents/previewSection.js');
  check('the preview has the SAME line: the shared SectionLine, by the same setting and layouts as the editor\'s, not for a preview still rendering or in large document mode', /const showPreviewSection = showSectionLine && isPreviewActive && !previewPending && !previewSize\.huge;/.test(editor) && /\{showPreviewSection && <SectionLine view="preview" chain=\{previewSection\.chain\} inset=\{previewSection\.inset\} onGo=\{goToPreviewHeading\} \/>\}\s*<div\s+key="markdown-preview"\s+ref=\{previewRef\}/.test(editor) && (editor.match(/<SectionLine /g) || []).length === 2);
  check('... laid over the preview in a box of its own, so the preview keeps its place and size', /<div key="markdown-preview-box" className="relative h-full overflow-hidden">/.test(editor));
  check('SectionLine says which view it lies over (data-view) and has no styling of its own per view', /data-view=\{view\}/.test(lineSrc) && !/view === /.test(lineSrc));
  check('the preview\'s headings come from the editor\'s parser and its reading of the tree, its place from the preview\'s source lines - no pattern over the text, no second heading list', /markdownLanguage\.parser\.parse\(clean\)/.test(previewSrc) && /headingIndex\(\{ doc \}/.test(previewSrc) && /headingChain\(index\.headings/.test(previewSrc) && /previewLineAtOffset\(container, y - 1, totalLines\)/.test(previewSrc) && !/\/\^#/.test(previewSrc) && !/querySelectorAll\('h1/.test(previewSrc));
  check('the hook reads the headings once per text (a big one in stretches, and after the pause of Settings > Performance while typed in), measures on scroll in a frame, and does nothing while switched off', /indexRef\.current\.text === source/.test(hook) && /if \(source\.length <= tuned\.sectionLineLargeChars\) \{ take\(previewHeadings\(source\)\); return undefined; \}/.test(hook) && /previewHeadingsLater\(source, take\)/.test(hook) && /indexRef\.current === null \? 0 : tuned\.sectionLineDelayMs/.test(hook) && /container\.addEventListener\('scroll', measure, \{ passive: true \}\)/.test(hook) && /requestAnimationFrame/.test(hook) && /if \(!enabled\) \{ indexRef\.current = null; return undefined; \}/.test(hook) && /const container = enabled \? containerRef\.current : null;/.test(hook));
  check('a click in the preview\'s line scrolls the preview (a long one: its page filled first) and stops the side preview following its editor', /fillVirtualLine\(container, line\)/.test(hook) && /settleScroll\(container/.test(hook) && /if \(onGo\) onGo\(\);/.test(hook) && /const stopFollowingEditor = useCallback\(\(\) => \{ sideScrollRef\.current = null; \}, \[\]\);/.test(editor) && /onGo: stopFollowingEditor/.test(editor));
}

console.log(`\n${failed ? failed + ' check(s) failed' : 'All checks passed'}`);
process.exit(failed ? 1 : 0);
