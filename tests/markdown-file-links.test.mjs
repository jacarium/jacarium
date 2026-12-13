#!/usr/bin/env node
/**
 * Links to a file of Files - the [[file:...]] directive (src/utils/fileLinks.js,
 * rendered by src/utils/interactiveMarkdown.js next to [[doc:...]], the PDF
 * flattening in src/utils/pdfExportNative.js, the /file slash entry in
 * src/utils/slashCommands.js, the live "found / not found" store in
 * src/utils/fileLinkStore.js).
 *
 *   [[file:Folder/Name.md]]   [[file:Folder/Name.md|custom text]]
 *
 * The real pipeline in jsdom (marked + the renderer + DOMPurify):
 *   1. parse / serialize: the path is written as it is, spaces included; the
 *      characters that would break the directive (% [ ] | ` and line breaks,
 *      a space at either end) are percent-encoded and come back exactly;
 *   2. paths that are not plain paths below the folder ("..", absolute, a
 *      drive letter, a backslash, an empty segment) are never a path: no
 *      link, never handed to the resolver's `exists`;
 *   3. the preview: a file that is there is a link with data-file-link (the
 *      path), href "#", the file's name or the custom text; a missing file
 *      is a muted "File not found"; Files not being here says so; hostile
 *      names and texts end up as text; code is left as written; a document
 *      link and a file link render side by side from the one resolver;
 *   4. the picker's helpers: fileLinkContextAt ("[[file:" being typed) and
 *      searchFilePaths (the ranking the hosts share);
 *   5. the PDF: a link is flattened to the file's name;
 *   6. the /file slash entry, and /link + /file being offered in a file of
 *      Files (the library's features);
 *   7. the live store over a stand-in bridge (no disk): a link is "there"
 *      until the host says otherwise, one `exists` call for a page of links,
 *      a new resolver only when an answer changes what was drawn, a re-check
 *      after the app's own change, "unavailable" where Files is not shown,
 *      and a traversal path never reaches the bridge.
 *
 * Synthetic names only. Run: node tests/markdown-file-links.test.mjs
 * Preconditions: npm install; npm install --no-save jsdom fake-indexeddb
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupDocumentsEnv, makeChecker, REPO, sleep } from './helpers/jsdom-documents-env.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { check, summary } = makeChecker();
const { mod, window } = await setupDocumentsEnv('markdown-file-links', { entry: path.join(here, 'helpers', 'markdown-file-links-entry.mjs') });
const {
  processInteractiveMarkdown, createDocLinkResolver, createFileLinkResolver, NAME_ONLY_FILE_LINKS, findFileLinks, fileLinkDirective, fileLinkPath, isSafeFilePath,
  encodeFileLinkPath, decodeFileLinkPath, fileLinkContextAt, searchFilePaths, flattenDocLinksForPdf, BLOCK_COMMANDS, BUILTIN_COMMANDS, matchesSlashQuery, isInsideCode, slashQueryAt,
  getFileLinkResolver, subscribeFileLinks, fileLinksUnavailableReason, resetFileLinkStoreForTests, FILES_NOT_SHOWN, noteFileLinkMissing,
  findFsFiles, fsPathsExist, refreshFsState, resetFsLibraryForTests, deleteFsDocument, LIBRARIES, supports,
} = mod;
const { document } = window;
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

const DOC = '11111111-2222-4333-8444-555555555555';
const FILES = ['Runbooks/Sample triage.md', 'Runbooks/Sample rotation.md', 'Drafts/Sample idea.md', 'Drafts/odd [1] 50% a|b `c`.md', 'README.md', 'Scripts/sample.py'];
const there = new Set(FILES);
const asked = [];
const fileLinks = createFileLinkResolver({ exists: (p) => { asked.push(p); return there.has(p); } });
const resolverWith = (files) => { const r = createDocLinkResolver([{ id: 1, stableId: DOC, title: 'Sample note', category: 'General' }]); r.fileLinks = files; return r; };
const resolve = resolverWith(fileLinks);
const render = (md, r = resolve) => { const div = document.createElement('div'); div.innerHTML = processInteractiveMarkdown(md, { resolveDocLink: r }); return div; };
const links = (root) => Array.from(root.querySelectorAll('a[data-file-link]'));
const missing = (root) => Array.from(root.querySelectorAll('[data-file-link-missing]'));

console.log('\n--- 1. parse / serialize ---');
check('a plain path is written as it is, spaces included', fileLinkDirective('Runbooks/Sample triage.md') === '[[file:Runbooks/Sample triage.md]]');
check('...with custom text after a "|"', fileLinkDirective('README.md', ' read me ') === '[[file:README.md|read me]]');
const ODD = 'Drafts/odd [1] 50% a|b `c`.md';
check('the characters that would break the directive are percent-encoded: % [ ] | `', encodeFileLinkPath(ODD) === 'Drafts/odd %5B1%5D 50%25 a%7Cb %60c%60.md', encodeFileLinkPath(ODD));
const roundTrip = (p) => { const found = findFileLinks(`before ${fileLinkDirective(p)} after`); return found.length === 1 && found[0].path === p; };
check('...and every such path comes back exactly through the directive (round trip)', [ODD, 'a ]] b.md', 'x|y/z|w.txt', ' lead and trail ', '100%.md', '%41.md', 'tab\there.md', 'line\nbreak.md', 'ünïcode/naïve café.md', 'a/b/c/d e f.tar.gz', '[[file:nested]].md'].every(roundTrip),
  ['a ]] b.md', ' lead and trail ', '%41.md', 'line\nbreak.md'].map((p) => `${JSON.stringify(p)}=>${fileLinkDirective(p)}`).join(' '));
check('the encoded directive is one line with a single "]]" - its own end', (() => { const d = fileLinkDirective('a ]] b\n[[c|d.md'); return !d.includes('\n') && d.indexOf(']]') === d.length - 2 && !d.slice(7, -2).includes('|') && !d.slice(2, -2).includes('[['); })(), fileLinkDirective('a ]] b\n[[c|d.md'));
check('a path typed by hand needs no escaping: spaces, dots, dashes, non-ASCII', fileLinkPath('Runbooks/Sample triage.md') === 'Runbooks/Sample triage.md' && fileLinkPath('  Drafts/naïve café.md ') === 'Drafts/naïve café.md');
check('decoding turns back ASCII %XX only and leaves a stray "%" alone', decodeFileLinkPath('100% done.md') === '100% done.md' && decodeFileLinkPath('a%20b%5D.md') === 'a b].md' && decodeFileLinkPath('%E2%82%AC.md') === '%E2%82%AC.md' && decodeFileLinkPath('50%zz') === '50%zz');
const found = findFileLinks('x [[file:README.md]] y [[file:Runbooks/Sample triage.md|triage]] z [[file:../up.md]]');
check('findFileLinks: positions, refs, paths, labels', found.length === 3 && found[0].from === 2 && found[0].to === 2 + '[[file:README.md]]'.length && found[0].path === 'README.md' && found[1].label === 'triage' && found[1].path === 'Runbooks/Sample triage.md' && found[2].path === null, JSON.stringify(found));
check('a directive spanning lines is no directive', findFileLinks('[[file:README\n.md]]').length === 0);

console.log('\n--- 2. nothing outside the folder ---');
const ESCAPES = ['../secret.md', '..', 'a/../../b.md', 'a/./b.md', './a.md', '/etc/hosts', '//server/share/x', 'C:/Windows/x.ini', 'c:x.md', 'a\\b.md', '..\\up.md', 'a//b.md', 'a/b/', '', 'a/\0b', '%2E%2E/secret.md', '%2e%2e/%2e%2e/x', '..%2Fsecret.md', '%2Fetc/hosts', '%5C..%5Cup.md', `${'x'.repeat(1025)}.md`, `a/${'n'.repeat(256)}`];
check('isSafeFilePath / fileLinkPath refuse "..", ".", absolute paths, drive letters, backslashes, empty segments, NUL, over-long paths - also percent-encoded', ESCAPES.every((p) => fileLinkPath(p) === null), ESCAPES.filter((p) => fileLinkPath(p) !== null).join(' , '));
check('...and take ordinary names that merely look unusual', ['..a.md', 'a..b/c.md', '.env.example', 'a/.hidden/b', '...', 'c/d:e.md', 'x'.repeat(255)].every((p) => isSafeFilePath(p)));
asked.length = 0;
let root = render(ESCAPES.filter((p) => p && !p.includes('\0') && p.length < 300).map((p) => `[[file:${p}]]`).join(' and '));
check('a link with such a path renders no link at all, only "File not found" text', links(root).length === 0 && root.querySelectorAll('a').length === 0 && missing(root).length >= 12 && missing(root).every((s) => /File not found:/.test(s.textContent)), root.innerHTML.slice(0, 300));
check('...and the path is never handed to the files\' resolver (the host is never asked about it)', asked.length === 0, asked.join(','));
check('the resolver says "invalid" for it and never calls exists', fileLinks('../x.md').status === 'invalid' && fileLinks('/abs.md').status === 'invalid' && asked.length === 0);

console.log('\n--- 3. the preview ---');
root = render('See [[file:Runbooks/Sample triage.md]] first.');
let a = links(root)[0];
check('a file that is there renders one link with the file\'s NAME as its text', links(root).length === 1 && a.textContent === 'Sample triage.md', root.innerHTML);
check('...carrying data-file-link (the path), href "#", a title, the doc-link and file-link classes', a.getAttribute('data-file-link') === 'Runbooks/Sample triage.md' && a.getAttribute('href') === '#' && /Open Runbooks\/Sample triage\.md in Files/.test(a.getAttribute('title')) && a.classList.contains('doc-link') && a.classList.contains('file-link'), a.outerHTML);
check('...and no other attribute (no inline handler, no target, no real URL)', Array.from(a.attributes).map((x) => x.name).sort().join(',') === 'class,data-file-link,href,title', Array.from(a.attributes).map((x) => x.name).join(','));
check('the surrounding prose is kept, in one paragraph', /^See .* first\.$/.test(root.querySelector('p').textContent));
check('custom text replaces the name', links(render('[[file:README.md|the read me]]'))[0]?.textContent === 'the read me');
root = render(`Odd: ${fileLinkDirective(ODD)}.`);
check('the escaped path arrives decoded in data-file-link, the name as text', links(root)[0]?.getAttribute('data-file-link') === ODD && links(root)[0].textContent === 'odd [1] 50% a|b `c`.md', root.innerHTML);
there.add('pkg/__init__.py'); there.add('*draft* ~~old~~ $x$.md');
root = render('[[file:pkg/__init__.py]] and [[file:*draft* ~~old~~ $x$.md]] and [[file:README.md|**not bold**]]');
check('a name is shown as it is, never read as Markdown: "__init__.py" is not bold, "*draft*" not italic', !root.querySelector('a strong, a em, a del, a code') && links(root).map((l) => l.textContent).join('|') === '__init__.py|*draft* ~~old~~ $x$.md|**not bold**', root.innerHTML);
root = render('Gone: [[file:Runbooks/Removed.md]] and [[file:Runbooks/Removed.md|my label]].');
check('a file that is not in the folder: a muted "File not found" with the path (or the label), no link', links(root).length === 0 && missing(root).length === 2 && missing(root)[0].textContent === 'File not found: Runbooks/Removed.md' && missing(root)[1].textContent === 'File not found: my label', root.innerHTML);
check('...the span is inert: no href, role note, a title, the document link\'s "missing" class', missing(root).every((s) => s.tagName === 'SPAN' && !s.hasAttribute('href') && s.getAttribute('role') === 'note' && /not found/i.test(s.getAttribute('title')) && s.classList.contains('doc-link-missing')));
const nowhere = resolverWith(createFileLinkResolver({ available: false, reason: 'Files is available in the desktop app.' }));
root = render('[[file:README.md]]', nowhere);
check('where Files is not available the link is a muted span that says so, with the reason as its title', links(root).length === 0 && root.querySelector('[data-file-link-unavailable]')?.textContent === 'File (Files is not available here): README.md' && root.querySelector('[data-file-link-unavailable]').getAttribute('title') === 'Files is available in the desktop app.', root.innerHTML);
root = render('[[file:README.md]]', null);
check('without a resolver nothing is known of Files: the same "not available" text, no link', links(root).length === 0 && !!root.querySelector('[data-file-link-unavailable]'));
root = render('[[file:README.md]]', createDocLinkResolver([]));
check('...and with a documents-only resolver too', links(root).length === 0 && !!root.querySelector('[data-file-link-unavailable]'));
root = render(`A [[doc:${DOC}]] and a [[file:README.md]] and [[doc:nope]] and [[file:nope.md]].`);
check('a document link and a file link render side by side from the one resolver, each with its own not-found text', root.querySelector('a[data-doc-link]')?.textContent === 'Sample note' && links(root)[0]?.textContent === 'README.md' && /Document not found: nope/.test(root.textContent) && /File not found: nope\.md/.test(root.textContent), root.innerHTML);
there.add('<img src=x onerror=alert(1)>.md');
root = render('[[file:<img src=x onerror=alert(1)>.md]] [[file:README.md|"><img src=x onerror=alert(2)><script>alert(3)</script>]] [[file:javascript:alert(4)]]');
check('a hostile NAME, a hostile custom text and a hostile ref end up as text: no img, no script, no javascript: href', !root.querySelector('img') && !root.querySelector('script') && !root.querySelector('[onerror]') && !root.innerHTML.includes('href="javascript') && links(root)[0].textContent === '<img src=x onerror=alert(1)>.md' && links(root)[1].textContent.includes('<img src=x onerror=alert(2)>'), root.innerHTML);
there.delete('<img src=x onerror=alert(1)>.md');
root = render('```\n[[file:README.md]]\n```\n\nand `[[file:README.md]]` inline, then [[file:README.md]]');
check('inside a fence and inline code the directive is printed as written; after them it is a link', links(root).length === 1 && root.querySelector('pre code').textContent.includes('[[file:README.md]]') && root.querySelector('p code').textContent === '[[file:README.md]]', root.innerHTML);
root = render('- item [[file:README.md]] and [[file:Scripts/sample.py]]\n\n## Heading [[file:README.md|see]]');
check('several links in a list item and one in a heading render in place', root.querySelectorAll('li a[data-file-link]').length === 2 && root.querySelector('h2 a[data-file-link]')?.textContent === 'see', root.innerHTML);
check('a file not looked at yet is drawn as a link (pending), not as "not found"', (() => { const r = createFileLinkResolver({ exists: () => undefined })('README.md'); return r.status === 'found' && r.pending === true; })());

console.log('\n--- 4. the picker\'s helpers ---');
let ctx = fileLinkContextAt('See [[file:Samp', 15, { isInsideCode });
check('fileLinkContextAt: typing after "[[file:" - the query so far, start at "[[", end at the caret', ctx && ctx.start === 4 && ctx.end === 15 && ctx.query === 'Samp' && ctx.closed === false, JSON.stringify(ctx));
ctx = fileLinkContextAt('[[file:Runbooks/Sample tri', 26, { isInsideCode });
check('...a query with a folder and a space', ctx && ctx.query === 'Runbooks/Sample tri', JSON.stringify(ctx));
check('...nothing inside a closed directive, after a "|", before "[[file:", on another line, without it', fileLinkContextAt('[[file:README.md]]', 10, { isInsideCode }) === null && fileLinkContextAt('[[file:README.md|te', 19, { isInsideCode }) === null && fileLinkContextAt('[[file:x', 1, { isInsideCode }) === null && fileLinkContextAt('[[file:x\nabc', 10, { isInsideCode }) === null && fileLinkContextAt('plain', 3, { isInsideCode }) === null);
check('...nothing inside a code fence or inline code', fileLinkContextAt('```\n[[file:Run', 14, { isInsideCode }) === null && fileLinkContextAt('a `[[file:Run', 13, { isInsideCode }) === null);
check('...and "[[doc:" is not "[[file:"', fileLinkContextAt('[[doc:Run', 9, { isInsideCode }) === null);
let hits = searchFilePaths(FILES, 'sample');
check('searchFilePaths: case-insensitive; a name that starts with the query first, each with its name and folder', hits.length === 4 && hits.every((h) => h.name.toLowerCase().startsWith('sample')) && hits[0].folder === 'Runbooks' && hits[0].name === 'Sample triage.md', JSON.stringify(hits));
hits = searchFilePaths(FILES, 'runbooks');
check('...a match in the folder alone counts (after any name match)', hits.length === 2 && hits.every((h) => h.folder === 'Runbooks'));
hits = searchFilePaths(['notes/run.md', 'Run.md', 'a/prerun.md', 'run/other.md'], 'run');
check('...ranking: name starts with it, name contains it, folder only', hits.map((h) => h.path).join(',') === 'notes/run.md,Run.md,a/prerun.md,run/other.md', hits.map((h) => h.path).join(','));
check('...every word must match; the file being edited is left out; the limit holds; an empty query lists the first files', searchFilePaths(FILES, 'drafts idea').length === 1 && searchFilePaths(FILES, 'sample', { exclude: 'Scripts/sample.py' }).length === 3 && searchFilePaths(FILES, '', { limit: 2 }).length === 2 && searchFilePaths(FILES, 'zzz').length === 0);

console.log('\n--- 5. the PDF ---');
const pdfResolver = resolverWith(NAME_ONLY_FILE_LINKS);
root = render(`See [[file:Runbooks/Sample triage.md]], [[file:Runbooks/Removed.md|the old one]], [[doc:${DOC}]] and [[file:../x.md]].`, pdfResolver);
const flattened = flattenDocLinksForPdf(root);
check('the export\'s resolver does not look into Files: every valid link is its file\'s name (or its text)', flattened === 3 && root.querySelectorAll('a').length === 0 && Array.from(root.querySelectorAll('span.doc-link-pdf')).map((s) => s.textContent).join('|') === 'Sample triage.md|the old one|Sample note', root.innerHTML);
check('...no link is left in the PDF, and the text reads as prose', /^See Sample triage\.md, the old one, Sample note and File not found: \.\.\/x\.md\.$/.test(root.textContent.trim()), root.textContent);
check('useImportExport hands the name-only resolver to the exporter', /resolveDocLink\.fileLinks = \(await import\('\.\.\/utils\/fileLinks'\)\)\.NAME_ONLY_FILE_LINKS/.test(read('src/hooks/useImportExport.js')));

console.log('\n--- 6. the commands ---');
const fileCmd = BLOCK_COMMANDS.find((c) => c.id === 'block-filelink');
check('the /file slash entry: action filelink, built in, matched by "file", next to /link', fileCmd && fileCmd.name === '/file' && fileCmd.label === 'Link to file' && fileCmd.action === 'filelink' && fileCmd.builtin && matchesSlashQuery(fileCmd, 'file') && matchesSlashQuery(fileCmd, 'fil') && BUILTIN_COMMANDS.includes(fileCmd) && BLOCK_COMMANDS.indexOf(fileCmd) === BLOCK_COMMANDS.findIndex((c) => c.id === 'block-doclink') + 1);
check('"/file" opens the slash popup where a command can be typed, not in a path or in code', slashQueryAt('text /file') === 'file' && slashQueryAt('see /usr/file') === null && slashQueryAt('`/file') === null);
const editor = read('src/components/features/documents/DocumentEditor.jsx');
check('DocumentEditor maps filelink to the prompt, offers Insert > Link to file, opens a clicked link through onOpenDocumentById with the fs id', /filelink: insertFileLinkPrompt/.test(editor) && /label: 'Link to file', onSelect: insertFileLinkPrompt/.test(editor) && /closest\('a\[data-file-link\]'\)/.test(editor) && /isSafeFilePath\(path\) && onOpenDocumentById\) onOpenDocumentById\(fsIdOf\(path\)\)/.test(editor));
check('...and both link entries are in the Insert menu of a document AND of a file of Files (no Files-only gate on Link to document)', /tocItem, docLinkItem, \.\.\.\(filesOpen \? \[fileLinkItem\] : \[\]\),/.test(editor) && !/isFile \? \[\] : \[docLinkItem\]/.test(editor));
const page = read('src/components/DocumentsPage.jsx');
check('DocumentsPage offers /link and /file in a file of Files (only the task command is left out there)', /fileSlashTemplates = useMemo\(\(\) => slashTemplates\.filter\(\(t\) => t\.action !== 'task'\), \[slashTemplates\]\)/.test(page) && !/block-doclink/.test(page));
check('the library says a file can hold links', LIBRARIES.fs.features.docLinks === true && supports('fs:README.md', 'docLinks') && supports(1, 'docLinks'));
const skip = read('src/components/features/documents/codemirror/spellcheckSkip.js');
check('the spell-check skip list covers both directives', /\(\?:doc\|file\):/.test(skip));

console.log('\n--- 7. the live store (a stand-in bridge, no disk) ---');
const disk = new Set(['README.md', 'Runbooks/Sample triage.md']);
const calls = { exists: [], find: [] };
const fsState = { root: '~/Sample/Library', name: 'Library', visible: true, watch: true, missing: false };
let stateListener = null;
const bridge = {
  state: async () => ({ ok: true, state: { ...fsState } }),
  list: async () => ({ ok: true, folders: [], files: [], next: null }),
  read: async () => ({ ok: false, code: 'not-found' }), write: async () => ({ ok: false }),
  trash: async (p) => { disk.delete(p); return { ok: true }; },
  find: async (query, options) => { calls.find.push([query, options]); return { ok: true, files: searchFilePaths(Array.from(disk), query, options).map((f) => ({ path: f.path })), truncated: false }; },
  exists: async (paths) => { calls.exists.push(paths.slice()); return { ok: true, exists: Object.fromEntries(paths.map((p) => [p, disk.has(p)])) }; },
  onChanged: () => () => {}, onStateChanged: (fn) => { stateListener = fn; return () => {}; },
};
window.__JACARIUM_TEST_FS_LIBRARY = bridge;
resetFsLibraryForTests(); resetFileLinkStoreForTests();
check('before the folder\'s state is known, Files counts as not shown: every link is "unavailable"', getFileLinkResolver()('README.md').status === 'unavailable' && fileLinksUnavailableReason() === FILES_NOT_SHOWN);
let changes = 0;
subscribeFileLinks(() => { changes += 1; });
await refreshFsState(); await sleep(20);
check('once the folder is shown the resolver is a new one and links resolve', changes === 1 && getFileLinkResolver().available === true && fileLinksUnavailableReason() === '');
let live = getFileLinkResolver();
const first = ['README.md', 'Runbooks/Sample triage.md', 'Runbooks/Removed.md', '../outside.md', '/abs.md'].map((p) => live(p));
check('a path asked for the first time is drawn as a link at once (pending); a traversal path is invalid', first[0].status === 'found' && first[0].pending && first[2].status === 'found' && first[3].status === 'invalid' && first[4].status === 'invalid');
await sleep(120);
check('the host is asked ONCE for the page\'s links, and never about a path outside the folder', calls.exists.length === 1 && calls.exists[0].slice().sort().join('|') === 'README.md|Runbooks/Removed.md|Runbooks/Sample triage.md', JSON.stringify(calls.exists));
check('a missing file changes what was drawn: a new resolver, which says "missing"', changes === 2 && getFileLinkResolver() !== live && getFileLinkResolver()('Runbooks/Removed.md').status === 'missing' && getFileLinkResolver()('README.md').pending === false);
live = getFileLinkResolver();
live('README.md'); await sleep(120);
check('asking again about a known path asks nothing', calls.exists.length === 1);
resetFileLinkStoreForTests(); changes = 0; subscribeFileLinks(() => { changes += 1; });
live = getFileLinkResolver(); live('README.md'); live('Runbooks/Sample triage.md'); await sleep(120);
check('a page whose files all exist is drawn once: the resolver stays the same function', changes === 0 && getFileLinkResolver() === live && calls.exists.length === 2);
await deleteFsDocument('fs:README.md'); await sleep(450);
check('the app\'s own change (a file moved to the trash) re-checks the known paths: the link turns to "missing"', changes === 1 && getFileLinkResolver()('README.md').status === 'missing' && getFileLinkResolver()('Runbooks/Sample triage.md').status === 'found', `changes ${changes}`);
noteFileLinkMissing('Runbooks/Sample triage.md');
check('a followed link whose file was gone is noted at once', changes === 2 && getFileLinkResolver()('Runbooks/Sample triage.md').status === 'missing');
const answered = await fsPathsExist(['Runbooks/Sample triage.md', 'nope.md', 'Runbooks/Sample triage.md']);
check('fsPathsExist: one answer per distinct path', JSON.stringify(answered) === JSON.stringify({ 'Runbooks/Sample triage.md': true, 'nope.md': false }));
const searched = await findFsFiles('sample', { limit: 5 });
check('findFsFiles asks the host with the query and the limit and answers its paths', searched.files.length === 1 && searched.files[0].path === 'Runbooks/Sample triage.md' && JSON.stringify(calls.find[0]) === JSON.stringify(['sample', { limit: 5 }]));
fsState.visible = false; stateListener({ ...fsState }); await sleep(20);
check('Files hidden: every link is "unavailable" with the sentence that says how to show it, and the host is not asked', getFileLinkResolver()('Runbooks/Sample triage.md').status === 'unavailable' && getFileLinkResolver()('Runbooks/Sample triage.md').reason === FILES_NOT_SHOWN && (() => { const n = calls.exists.length; getFileLinkResolver()('new.md'); return calls.exists.length === n; })());
const noSearch = { ...bridge }; delete noSearch.find; delete noSearch.exists;
window.__JACARIUM_TEST_FS_LIBRARY = noSearch;
let refused = null; try { await findFsFiles('x'); } catch (e) { refused = e; }
check('a host without the calls (an older build): the search says so, existence is unknown (links stay links)', refused?.code === 'unavailable' && (await fsPathsExist(['README.md'])) === null);
delete window.__JACARIUM_TEST_FS_LIBRARY;
resetFsLibraryForTests(); resetFileLinkStoreForTests();
check('no Files at all (a browser without it): "unavailable", with where Files exists as the reason', getFileLinkResolver()('README.md').status === 'unavailable' && /desktop app/.test(getFileLinkResolver()('README.md').reason), getFileLinkResolver()('README.md').reason);

process.exit(summary());
