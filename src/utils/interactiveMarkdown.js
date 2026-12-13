import { performanceSettings } from './performanceSettings.js';
import { marked } from 'marked';
import { commonPrefix, commonSuffix } from './textDiff.js';
import DOMPurify from 'dompurify';
import { highlightCode, resolveHighlightLanguage } from './codeHighlight';
import { mapOutsideCode, renderDocLinks } from './docLinks';
import { FILE_LINK_OPENER, renderFileLinksIn } from './fileLinks';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Configure marked to handle attachment images
const renderer = new marked.Renderer();
const originalImageRenderer = renderer.image.bind(renderer);

// Handle images with attachment: protocol
renderer.image = function(href, title, text) {
  const hrefStr = typeof href === 'string' ? href : (href?.href || '');

  // Check if this is an attachment URL
  if (hrefStr.startsWith('attachment:')) {
    let attachmentPath = hrefStr.substring(11); // Remove 'attachment:' prefix
    let style = 'max-width: 100%; height: auto;';

    // Optional trailing ?width= suffix: bare number or "px" suffix = pixels,
    // "%" suffix = percent. Malformed values simply don't match and fall
    // through to the default style.
    const widthMatch = attachmentPath.match(/\?width=(\d+)(px|%)?$/);
    if (widthMatch) {
      attachmentPath = attachmentPath.slice(0, widthMatch.index);
      const [, value, unit] = widthMatch;
      const widthCss = unit === '%' ? `${value}%` : `${value}px`;
      style = `width: ${widthCss}; height: auto; max-width: 100%;`;
    }

    const filename = attachmentPath;

    // Return a placeholder that will be replaced async
    // We use a special data attribute to identify these for later processing
    const safeFilename = escapeHtml(filename);
    const safeAlt = escapeHtml(text || filename);
    const safeTitle = escapeHtml(title || filename);
    return `<img data-attachment="${safeFilename}" alt="${safeAlt}" title="${safeTitle}" class="attachment-image" style="${style}" />`;
  }

  // For regular images, use the default renderer
  return originalImageRenderer(href, title, text);
};

// Track heading slugs used within a single render so duplicate headings get
// GitHub-style disambiguated ids (first "Foo" -> "foo", second -> "foo-1").
// The renderer below is a module-level singleton shared across every render,
// so this state is reset at the start of each processInteractiveMarkdown()
// call rather than persisting across unrelated documents.
let usedHeadingSlugs = new Map();
// while a block is parsed for the block-by-block renderer: the slugs of the headings in it, in order
let headingSlugSink = null;

// GitHub-Flavored-Markdown-style slug: lowercase, drop characters that are
// not letters/numbers/spaces/underscores/hyphens, collapse whitespace to "-".
function slugifyHeading(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

// Emit id attributes on headings so hand-written GitHub-style ToC links like
// [Challenge 1](#challenge-1) scroll to the matching heading in the preview.
renderer.heading = function(token) {
  const innerHtml = this.parser.parseInline(token.tokens);
  // Slug from the heading's plain text: strip tags, then decode the basic
  // entities marked emits (&amp; decoded last to avoid double-decoding).
  const plainText = innerHtml
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  let slug = slugifyHeading(plainText);
  if (!slug) slug = 'heading';
  if (headingSlugSink) headingSlugSink.push(slug);
  const count = usedHeadingSlugs.get(slug) || 0;
  usedHeadingSlugs.set(slug, count + 1);
  const id = count === 0 ? slug : `${slug}-${count}`;
  return `<h${token.depth} id="${id}">${innerHtml}</h${token.depth}>\n`;
};

// ```mermaid fenced blocks become an inert placeholder that keeps the source
// as a plain (escaped) code block; src/utils/mermaidDiagrams.js renders the
// diagram into it asynchronously (preview effect / PDF export) so mermaid
// itself stays a lazily-loaded chunk and this pass stays synchronous.
//
// ```python / ```go / ```bash / ```yaml / ```json fences (and the aliases
// in src/utils/codeHighlight.js) are syntax-highlighted synchronously:
// the same <pre><code class="language-X"> shape marked emits, with the
// escaped code wrapped in <span class="hljs-*"> tokens that index.css
// colours per theme (--os-code-* tokens). No auto-detection: a bare ```
// fence and every other language go through marked's own code renderer
// untouched (plain escaped text).
const originalCodeRenderer = renderer.code.bind(renderer);
renderer.code = function(token) {
  const lang = String(token.lang || '').trim().split(/\s+/)[0].toLowerCase();
  if (lang === 'mermaid') {
    return `<div class="mermaid-diagram" data-mermaid="pending"><pre><code class="language-mermaid">${escapeHtml(token.text)}</code></pre></div>\n`;
  }
  // ```latex: the same shape - an inert placeholder with the source as an escaped code block, rendered as display
  // maths afterwards by src/utils/latexBlocks.js (the preview effect / the PDF export); fenced blocks only
  if (lang === 'latex') {
    return `<div class="latex-block" data-latex="pending"><pre><code class="language-latex">${escapeHtml(token.text)}</code></pre></div>\n`;
  }
  const highlightLang = resolveHighlightLanguage(lang);
  if (highlightLang) {
    // Mirror marked's own normalisation: exactly one trailing newline.
    const source = String(token.text || '').replace(/\n$/, '');
    const highlighted = highlightCode(source, highlightLang);
    if (highlighted !== null) {
      return `<pre><code class="hljs language-${highlightLang}">${highlighted}\n</code></pre>\n`;
    }
  }
  return originalCodeRenderer(token);
};

// GitHub-style callouts: a blockquote whose first line is a marker -
//   > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]
// renders as a titled, coloured block instead of a plain quote; the same
// syntax GitHub, GitLab and Obsidian render, so a document pasted either way
// keeps its meaning and a viewer without the extension shows a quote. The
// marker may carry a title ("[!NOTE] Before you start", inline markdown
// allowed) and Obsidian's fold sign ("[!TIP]-" closed, "[!TIP]+" open, a
// <details>). The type is matched regardless of case; a marker with an
// unknown word is no marker: the quote renders as it is, text untouched. The
// body is the quote's own tokens, so lists, fences, tables and nested quotes
// inside render exactly as anywhere else, and a marker inside a code fence is
// never seen here (it is a code token, not a paragraph). The output uses only
// elements and attributes DOMPurify keeps by default (div/details/summary/p,
// class, role, aria-label, data-callout, open); the icon is drawn by CSS
// (src/index.css .md-callout-icon, a lucide shape as a mask), so nothing
// SVG passes through the sanitiser. The PDF export forces the folded ones open.
export const CALLOUT_TYPES = Object.freeze({ note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' });
const CALLOUT_MARKER = /^\[!([A-Za-z]+)\]([+-])?(?:[ \t]+([^\n]*))?(?:\n|$)/;

const originalBlockquoteRenderer = renderer.blockquote.bind(renderer);

/** The callout a blockquote token opens, or null: { type, fold, title, rest } */
export function parseCalloutMarker(token) {
  const first = token?.tokens?.[0];
  if (!first || first.type !== 'paragraph') return null;
  const m = CALLOUT_MARKER.exec(first.text || '');
  if (!m) return null;
  const type = m[1].toLowerCase();
  if (!CALLOUT_TYPES[type]) return null;
  return { type, fold: m[2] || '', title: (m[3] || '').trim(), rest: (first.text || '').slice(m[0].length) };
}

renderer.blockquote = function(token) {
  const callout = parseCalloutMarker(token);
  if (!callout) return originalBlockquoteRenderer(token);
  const { type, fold, title, rest } = callout;
  const inline = (text) => this.parser.parseInline(marked.Lexer.lexInline(text));
  const titleHtml = title ? inline(title) : CALLOUT_TYPES[type];
  // the marker's paragraph minus the marker line, then the quote's other blocks
  const firstHtml = rest.trim() ? `<p>${inline(rest)}</p>\n` : '';
  const bodyHtml = firstHtml + this.parser.parse(token.tokens.slice(1));
  const titleTag = fold ? 'summary' : 'p';
  const head = `<${titleTag} class="md-callout-title"><span class="md-callout-icon" aria-hidden="true"></span>${titleHtml}</${titleTag}>`;
  const body = `<div class="md-callout-body">${bodyHtml}</div>`;
  if (fold) {
    return `<details class="md-callout md-callout-${type}" data-callout="${type}"${fold === '+' ? ' open' : ''}>${head}${body}</details>\n`;
  }
  return `<div class="md-callout md-callout-${type}" role="note" aria-label="${CALLOUT_TYPES[type]}" data-callout="${type}">${head}${body}</div>\n`;
};

marked.setOptions({ renderer });

/**
 * Process interactive elements in markdown - BEFORE markdown parsing
 *
 * Supported syntax:
 * - [[input:id:placeholder]] - Text input field
 * - [[textarea:id:placeholder]] - Textarea field
 * - [[checkbox:id:label]] - Checkbox with label
 * - [[button:label:url]] - Button that opens URL
 * - [[submit:templateName:buttonLabel]] - Submit button for templates
 * - [[pagebreak]] - PDF export: following content starts on a fresh page
 * - [[blankpage]] - PDF export: inserts an intentionally-blank page
 * - [[centerpage]] ... [[/centerpage]] - PDF export: the wrapped markdown
 *   gets a page of its own with its content vertically centered (cover /
 *   title pages). Both tags belong on their own lines.
 * - [[header]] ... [[/header]] - PDF export: the wrapped markdown repeats
 *   in the top margin of every page. In the preview it renders inline
 *   where placed.
 * - [[footer]] ... [[/footer]] - PDF export: same, bottom margin of every
 *   page (the automatic page number moves to the right corner beside it).
 * - [[toc]] ... [[/toc]] - marks a generated Table of Contents block so
 *   the PDF export can add right-aligned target page numbers to its
 *   entries (emitted by the editor's Insert Table of Contents button).
 * - [[doc:<stableId>]], [[doc:<stableId>|custom text]], [[doc:Some title]] -
 *   a link to another document (src/utils/docLinks.js; [[file:<path>]], src/utils/fileLinks.js, is the
 *   same for a file of Files - its resolver is `options.resolveDocLink.fileLinks`): the document's
 *   permanent stable id (or a title, resolved by exact match) rendered as a
 *   link carrying the document's CURRENT title; a document not on this
 *   device renders as a muted "Document not found". The titles come from
 *   `options.resolveDocLink` (createDocLinkResolver over the documents'
 *   metadata); without one every link is "not found".
 * - ```latex fenced code blocks - emitted as .latex-block placeholders that
 *   src/utils/latexBlocks.js renders as display maths (KaTeX) after the parse.
 * - ```mermaid fenced code blocks - emitted as .mermaid-diagram
 *   placeholders (see renderer.code above) that
 *   src/utils/mermaidDiagrams.js turns into diagrams after the parse.
 * - ```python / ```go / ```bash / ```yaml / ```json fenced code blocks -
 *   syntax-highlighted synchronously (see renderer.code above and
 *   src/utils/codeHighlight.js); any other fence stays plain text.
 */
export function processInteractiveMarkdown(markdownText, { resolveDocLink = null, sourceLines = false } = {}) {
  if (!markdownText) return markdownText;

  const processedText = expandDirectives(markdownText, resolveDocLink);

  // Reset per-render heading slug state (the renderer is a module-level
  // singleton, so stale counters would otherwise leak between documents).
  usedHeadingSlugs = new Map();

  // Now parse markdown - with the source line of every top-level block on
  // its element when asked (the preview: it keeps the reader's place when
  // switching with the editor); the PDF export and everything else get the
  // same HTML as before, without the attribute.
  const html = sourceLines ? renderWithSourceLines(processedText) : marked(processedText);

  return wrapDirectiveBlocks(DOMPurify.sanitize(html));
}

/** The [[...]] directives of a document replaced by their HTML, before the Markdown parse (see the list above). */
function expandDirectives(markdownText, resolveDocLink) {
  if (!markdownText.includes('[[')) return markdownText;   // every directive starts with "[["
  let processedText = markdownText;

  // Replace [[doc:...]] with links to other documents (src/utils/docLinks.js:
  // the ref and the custom text are user data, escaped there; the inline
  // <a> / <span> survives marked and DOMPurify keeps class, href="#", title,
  // role and the data-* attributes the preview's click handler reads)
  processedText = renderDocLinks(processedText, resolveDocLink);
  // ...and [[file:...]] with links to files of Files (src/utils/fileLinks.js): the files' resolver travels on
  // the documents' one (resolve.fileLinks); without it every link says that Files is not available
  if (processedText.includes(FILE_LINK_OPENER)) {
    const resolveFileLink = resolveDocLink && typeof resolveDocLink.fileLinks === 'function' ? resolveDocLink.fileLinks : null;
    processedText = mapOutsideCode(processedText, (segment) => renderFileLinksIn(segment, resolveFileLink));
  }

  // Replace [[input:id:placeholder]] with HTML input fields
  processedText = processedText.replace(/\[\[input:([^:]+):([^\]]+)\]\]/g, (match, id, placeholder) => {
    const safeId = escapeHtml(id);
    const safePlaceholder = escapeHtml(placeholder);
    return `<input type="text" id="interactive-input-${safeId}" data-input-id="${safeId}" placeholder="${safePlaceholder}" style="display:inline-block;min-width:200px;padding:0.5rem 0.75rem;border:1px solid #d1d5db;border-radius:var(--radius-sm);margin:0.5rem 0;outline:none;" class="interactive-input" />`;
  });

  // Replace [[textarea:id:placeholder]] with HTML textarea fields
  processedText = processedText.replace(/\[\[textarea:([^:]+):([^\]]+)\]\]/g, (match, id, placeholder) => {
    const safeId = escapeHtml(id);
    const safePlaceholder = escapeHtml(placeholder);
    return `<textarea data-textarea-id="${safeId}" placeholder="${safePlaceholder}" rows="4" style="display:block;width:100%;max-width:600px;padding:0.5rem 0.75rem;border:1px solid #d1d5db;border-radius:var(--radius-sm);margin:0.5rem 0;outline:none;resize:vertical;font-family:inherit;font-size:inherit;" class="interactive-textarea"></textarea>`;
  });

  // Replace [[checkbox:id:label]] with HTML checkboxes
  processedText = processedText.replace(/\[\[checkbox:([^:]+):([^\]]+)\]\]/g, (match, id, label) => {
    const safeId = escapeHtml(id);
    const safeLabel = escapeHtml(label);
    return `<label style="display:inline-flex;align-items:center;gap:0.5rem;margin:0.5rem 0;cursor:pointer;"><input type="checkbox" data-checkbox-id="${safeId}" class="interactive-checkbox" style="width:1rem;height:1rem;cursor:pointer;" /><span style="user-select:none;">${safeLabel}</span></label>`;
  });

  // Replace [[button:label:url]] with HTML buttons for opening URLs.
  // The URL is base64-encoded into a data attribute; DocumentEditor's
  // delegated preview click handler decodes it, substitutes {{variables}}
  // from the interactive form fields, and opens it.
  processedText = processedText.replace(/\[\[button:([^:]+):([^\]]+)\]\]/g, (match, label, url) => {
    const encodedUrl = btoa(url);
    const safeLabel = escapeHtml(label);
    return `<button type="button" style="display:inline-block;padding:0.5rem 1rem;margin:0.5rem 0.5rem;background-color:#2563eb;color:white;border:none;border-radius:var(--radius-sm);cursor:pointer;transition:background-color 0.2s;" data-action="open-url" data-url-b64="${encodedUrl}" class="interactive-button">${safeLabel}</button>`;
  });

  // Replace [[submit:templateName:buttonLabel]] with submit buttons that
  // create documents from templates (handled by DocumentEditor's delegated
  // preview click handler via data-action/data-template-b64).
  processedText = processedText.replace(/\[\[submit:([^:]+):([^\]]+)\]\]/g, (match, templateName, buttonLabel) => {
    const encodedTemplateName = btoa(templateName);
    const safeButtonLabel = escapeHtml(buttonLabel);
    return `<button type="button" style="display:inline-block;padding:0.5rem 1rem;margin:0.5rem 0.5rem;background-color:#10b981;color:white;border:none;border-radius:var(--radius-sm);cursor:pointer;font-weight:500;transition:background-color 0.2s;" data-action="submit-template" data-template-b64="${encodedTemplateName}" class="interactive-submit">${safeButtonLabel}</button>`;
  });

  // Replace [[pagebreak]] / [[blankpage]] PDF layout directives with inert
  // marker divs. In the live preview these render as labeled dashed
  // dividers (styled in index.css, pointer-events disabled); the PDF export
  // (useImportExport.exportDocumentToPDF) finds them via
  // [data-pdf-directive] and turns each into a real page push / blank page.
  // Every directive is emitted with surrounding newlines so that a blank
  // line always separates the marker div from adjacent markdown. Without
  // it, marked's HTML-block rule ("an HTML block runs until a blank line")
  // swallows whatever the author wrote on the very next line into the raw
  // marker block - e.g. "[[centerpage]]\n# Title" would silently eat the
  // title heading.
  processedText = processedText.replace(/\[\[pagebreak\]\]/g,
    '\n<div class="pdf-directive" data-pdf-directive="pagebreak" aria-hidden="true">Page break</div>\n');
  processedText = processedText.replace(/\[\[blankpage\]\]/g,
    '\n<div class="pdf-directive" data-pdf-directive="blankpage" aria-hidden="true">Blank page</div>\n');

  // Wrapping directives ([[centerpage]], [[header]], [[footer]], [[toc]]):
  // each is emitted as a PAIR of standalone marker divs rather than one
  // wrapping div, because marked treats the inside of a block-level HTML
  // element as raw HTML and would skip markdown parsing of the wrapped
  // content. wrapDirectiveBlocks() below groups the rendered siblings
  // between the markers into the real wrapper div after the parse.
  for (const kind of ['centerpage', 'header', 'footer', 'toc']) {
    processedText = processedText
      .replace(new RegExp(`\\[\\[${kind}\\]\\]`, 'g'),
        `\n<div data-pdf-directive="${kind}-start" aria-hidden="true"></div>\n`)
      .replace(new RegExp(`\\[\\[\\/${kind}\\]\\]`, 'g'),
        `\n<div data-pdf-directive="${kind}-end" aria-hidden="true"></div>\n`);
  }
  return processedText;
}

/**
 * marked's own rendering, token by token, with `data-source-line` (the
 * 1-based line of the block in the document as written) on the first
 * element of every top-level block. The tokens come from marked's lexer
 * over the processed text, whose line count differs from the document's
 * only by the two newlines each PDF / wrapping directive marker injects
 * (processInteractiveMarkdown above: "\n<div ... data-pdf-directive=...>\n"),
 * so the line is the processed line less two per marker before the block.
 * The output is marked's: the parser renders each token exactly as it does
 * in one pass (the link definitions travel with every token), and only an
 * attribute is added to an opening tag.
 */
export function renderWithSourceLines(processedText) {
  const tokens = marked.lexer(processedText);
  let html = '';
  let line = 1;
  let markers = 0;
  for (const token of tokens) {
    if (token.type !== 'space') {
      const one = [token];
      one.links = tokens.links;
      let out = marked.parser(one);
      const sourceLine = Math.max(1, line - 2 * markers);
      out = out.replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 data-source-line="${sourceLine}"`);
      html += out;
    }
    const raw = token.raw || '';
    for (let i = raw.indexOf('\n'); i !== -1; i = raw.indexOf('\n', i + 1)) line += 1;
    for (let i = raw.indexOf('data-pdf-directive='); i !== -1; i = raw.indexOf('data-pdf-directive=', i + 1)) markers += 1;
  }
  return html;
}

/* ------------------------------------------------------------------------ *
 * The preview, block by block
 *
 * A live preview (the side preview while its document is typed, the Preview
 * under a collaborator's edits) renders the same document again and again
 * with one block changed. processInteractiveMarkdown() does all of it every
 * time: the parse of every block, and DOMPurify over the whole HTML - about
 * three quarters of the cost - and its result, one string, makes the caller
 * rebuild or diff the whole DOM. createPreviewRenderer() keeps, per document
 * view, what each top-level block rendered to:
 *
 *   - the text is lexed whole (marked's lexer: the blocks and their source
 *     lines must be right, and it is the cheap part);
 *   - a block's HTML (marked's parser on its token) is cached by the block's
 *     source text, and its sanitised HTML by that HTML: an unchanged block
 *     costs two map lookups;
 *   - the result is the list of blocks ({ html, line }) besides the one
 *     string, so the caller can patch only the blocks that changed
 *     (src/utils/previewPatch.js patchPreviewBlocks).
 *
 * The output is the same HTML, character for character, as
 * processInteractiveMarkdown(text, { sourceLines: true }) - tested on every
 * kind of block (tests/preview-incremental.test.mjs). Three things could
 * make a block's HTML depend on other blocks, and each is handled:
 *
 *   - heading ids (a repeated heading gets "-1", "-2": the counter runs
 *     through the document): a block with a heading in it is parsed on every
 *     render, in order - only its sanitising is cached;
 *   - link reference definitions ("[text][ref]" resolved from "[ref]: url"
 *     anywhere): they are part of every block's cache key;
 *   - raw HTML left open ("<b>" with no "</b>": the browser carries it into
 *     the following blocks when the document is sanitised as one) and
 *     raw-text or table elements written as HTML: such a document is not
 *     rendered block by block at all - render() answers `blocks: null` and
 *     the whole-document HTML, exactly as before. (A complete HTML comment
 *     and the empty <textarea> of [[textarea:...]] are closed in themselves
 *     and stay block by block.)
 *
 * The wrapping directives ([[centerpage]], [[header]], [[footer]], [[toc]])
 * are block by block too. Each is a pair of marker blocks; the whole-document
 * render groups what lies between a pair into a wrapper div afterwards
 * (wrapDirectiveBlocks). Here the same grouping is done on the list of
 * blocks: a wrapper is a block with `children` (and `wrap`: its class and
 * attribute) - a shell the patch keeps while it patches the blocks inside it
 * one by one. So an edit inside a header, or a document with a table of
 * contents, costs what any other edit costs. The markers must stand as
 * blocks of their own, as the editor inserts them (each on its own line): a
 * marker inside a list or a quote, or sharing its line with text, makes the
 * document a whole-document one.
 * ------------------------------------------------------------------------ */

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
// elements whose content the HTML parser does not read as ordinary markup, or that it moves: never block by block
const OPAQUE_TAGS = new Set(['script', 'style', 'textarea', 'title', 'plaintext', 'xmp', 'noscript', 'template', 'svg', 'math', 'select', 'iframe', 'frameset', 'html', 'head', 'body', 'table', 'caption', 'colgroup', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'noembed', 'noframes', 'object', 'form']);

/* A document pasted in as a web page - <!DOCTYPE html>, <html>, <body> at its top, </body></html> at its end -
 * is not a document with HTML left open: inside a page's body the HTML parser does nothing with these tags (a
 * second <html> or <body> start tag is ignored, an end tag for either leaves the content after it in the body
 * all the same), and the sanitiser's output has none of them. So they are no reason to render the document
 * whole: for "is this block closed in itself" they are not there. One such tag used to put every block of a
 * 2,000,000-line document on the whole-document render, every update.
 *
 * What they do is position-dependent in one way, and the renderer keeps to it (realise, below): AT THE VERY
 * START of the HTML - the document's first block, or one that only a doctype and <html> came before - they are
 * the page's real <html> and <body>: white space before the body's first element is dropped there. Anywhere
 * else they are ignored inside the body. So a block with such a tag that is not at the document's start is
 * sanitised as what it is in the document: content of a body.
 * (<head> is not among them: what it holds - a title, styles - is the head's at the start and the body's
 * elsewhere.)
 */
const DOCUMENT_TAGS = /<!doctype\b[^>]*>|<\/?(?:html|body)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const HAS_DOCUMENT_TAG = /<!doctype\b[^>]*>|<\/?(?:html|body)\b(?:[^>"']|"[^"]*"|'[^']*')*>/i;
// a block that is nothing but the page's prologue - a doctype, <html> - leaves the parser where it was, before
// the body: the block after it is still at the document's start
const ONLY_PROLOGUE = /^\s*(?:(?:<!doctype\b[^>]*>|<html\b(?:[^>"']|"[^"]*"|'[^']*')*>)\s*)+$/i;

/** Is the raw HTML of one block closed within it (every tag opened is closed, in order, nothing the parser treats specially)? */
export function rawHtmlIsSelfContained(raw) {
  if (!raw) return true;
  // closed in themselves, whatever is around them: a complete comment (the sanitiser drops it), the empty
  // <textarea> the [[textarea:...]] directive writes, and the document's own wrapper tags (above)
  const html = raw.replace(COMMENTS, '').replace(/<textarea\b(?:[^>"']|"[^"]*"|'[^']*')*><\/textarea>/gi, '').replace(DOCUMENT_TAGS, '');
  if (html.includes('<!') || html.includes('<?')) return false;   // an open comment, doctypes, CDATA, processing instructions
  const stack = [];
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let consumed = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    if (html.slice(consumed, m.index).includes('<')) return false;   // a "<" that is not a whole tag
    consumed = tag.lastIndex;
    const name = m[2].toLowerCase();
    if (OPAQUE_TAGS.has(name)) return false;
    if (m[1]) { if (stack.pop() !== name) return false; continue; }
    if (VOID_TAGS.has(name) || /\/\s*$/.test(m[3])) continue;
    stack.push(name);
  }
  return stack.length === 0 && !html.slice(consumed).includes('<');
}

// what a block's token says about it, by walking it once: a heading inside (its id depends on the headings
// before it) and whether its raw HTML, if any, is closed within the block
function inspectToken(token) {
  let heading = false;
  let raw = '';
  const walk = (t) => {
    if (!t) return;
    if (t.type === 'heading') heading = true;
    if (t.type === 'html') raw += t.raw || t.text || '';
    if (Array.isArray(t.tokens)) t.tokens.forEach(walk);
    if (Array.isArray(t.items)) t.items.forEach(walk);
    if (Array.isArray(t.header)) t.header.forEach(walk);
    if (Array.isArray(t.rows)) t.rows.forEach((row) => row.forEach(walk));
  };
  walk(token);
  return { heading, selfContained: rawHtmlIsSelfContained(raw) };
}

const LINE_SLOT = `sl${Math.random().toString(36).slice(2, 10)}`;   // stands for the source line in a cached block
const LINE_SLOT_ATTR = `data-source-line="${LINE_SLOT}"`;

const COMMENTS = /<!--(?!-?>)(?:(?!--!?>)[\s\S])*?-->/g;
const COMMENT_ONLY = /^(?:\s*<!--(?!-?>)(?:(?!--!?>)[\s\S])*?-->)+\s*$/;

// a wrapping directive's marker standing as a block of its own (what expandDirectives writes, alone on its lines)
const WRAP_MARKER = /^<div data-pdf-directive="(centerpage|header|footer|toc)-(start|end)" aria-hidden="true"><\/div>\s*$/;
const WRAP_MARKER_ANYWHERE = /data-pdf-directive="(?:centerpage|header|footer|toc)-(?:start|end)"/;

/** The HTML as the browser writes it back (what wrapDirectiveBlocks' template does to every block of a document with a wrapper). */
function reserialise(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return tpl.innerHTML;
}

/**
 * wrapDirectiveBlocks, on the list of blocks: for each kind in its order, the first start marker (in document
 * order, inside wrappers already made too) becomes a wrapper holding what follows it in its list up to the
 * matching end marker (which goes) or to the list's end. The text after a marker's div (the blank lines of its
 * block) stays where the DOM has it: after a start marker it is the wrapper's first child, after an end marker
 * it follows the wrapper.
 */
function groupWrappers(blocks, lazy = false) {
  const text = (value) => ({ key: `#text\n${value}`, html: value, line: null });
  const find = (list, kind) => {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.marker && b.marker.kind === kind && b.marker.edge === 'start') return { list, index: i };
      if (b.children) { const inner = find(b.children, kind); if (inner) return inner; }
    }
    return null;
  };
  for (const { kind, className, attr } of WRAP_KINDS) {
    for (let found = find(blocks, kind); found; found = find(blocks, kind)) {
      const { list, index } = found;
      const children = list[index].marker.tail ? [text(list[index].marker.tail)] : [];
      let j = index + 1;
      let after = null;
      for (; j < list.length; j++) {
        const b = list[j];
        if (b.marker && b.marker.kind === kind && b.marker.edge === 'end') { after = b.marker.tail; j += 1; break; }
        children.push(b);
      }
      list.splice(index, j - index, { key: `wrap\n${kind}`, wrap: { className, attr }, children, line: null }, ...(after ? [text(after)] : []));
    }
  }
  if (lazy) return blocks;
  const html = (list) => list.map((b) => { if (b.children) b.html = `<div class="${b.wrap.className}" ${b.wrap.attr}="">${html(b.children)}</div>`; return b.html; }).join('');
  html(blocks);
  return blocks;
}

/* ---- only the changed part of the text is lexed again ----
 *
 * marked's lexer over a whole long document is the cost that is left once the blocks are cached (about 25 ms per
 * megabyte), and it is paid for one changed word. The renderer keeps the last text and its top-level tokens; for
 * the next text it finds what changed (the common start and end), goes back to the token before the change - a
 * line typed under a paragraph joins it - and lexes a window from there to a few tokens past the change. When
 * the window's last tokens are the old tokens again, source for source, the lexer is back in step: the tokens
 * before the window and after it are kept as they are (with everything cached on them), only the window's are
 * new. A window that does not get back in step (a code fence opened: everything after it changed) is widened,
 * then given up for a whole lex. Link reference definitions make a paragraph depend on a line anywhere in the
 * document, so a document with any is lexed whole every time.
 */
const countOf = (text, what) => { let n = 0; for (let i = text.indexOf(what); i !== -1; i = text.indexOf(what, i + what.length)) n += 1; return n; };
// a top-level token with what the render loop needs of it, counted once: its length, newlines and directive markers
const itemOf = (token) => { const raw = token.raw || ''; return { token, raw, type: token.type, space: token.type === 'space', newlines: countOf(raw, '\n'), markers: countOf(raw, 'data-pdf-directive='), state: null, index: null }; };
const hasLinks = (tokens) => !!tokens.links && Object.keys(tokens.links).length > 0;

function lexWhole(text) {
  const tokens = marked.lexer(text);
  const items = tokens.map(itemOf);
  let length = 0;
  for (const item of items) length += item.raw.length;
  // (exact: the tokens' sources, end to end, are the text - what lets a later text be lexed in part)
  let real = 0;
  for (const item of items) if (!item.space) real += 1;
  return { text, items, links: tokens.links, linked: hasLinks(tokens), exact: length === text.length, starts: null, partial: false, real, change: null };
}

/** The tokens of `text`, re-using those of `prev` (the last lex) outside the part that changed; null: lex it whole. */
function lexChanged(prev, text, diff = null) {
  if (!prev || !prev.exact || prev.linked) return null;
  const old = prev.text;
  const items = prev.items;
  const n = items.length;
  if (old === text) return { ...prev, partial: true, change: null };
  if (n === 0) return null;
  if (!prev.starts) { prev.starts = new Array(n + 1); let at = 0; for (let i = 0; i < n; i++) { prev.starts[i] = at; at += items[i].raw.length; } prev.starts[n] = at; }
  const starts = prev.starts;
  const prefix = diff ? diff.prefix : commonPrefix(old, text);
  const suffix = diff ? diff.suffix : commonSuffix(old, text, prefix);
  const lastAtOrBefore = (offset) => { let lo = 0, hi = n - 1, at = 0; while (lo <= hi) { const mid = (lo + hi) >> 1; if (starts[mid] <= offset) { at = mid; lo = mid + 1; } else hi = mid - 1; } return at; };
  // from: the token holding the first changed character, and one real token before it
  let from = lastAtOrBefore(Math.min(prefix, old.length - 1));
  for (let real = 0; from > 0 && real < 1;) { from -= 1; if (!items[from].space) real += 1; }
  // to: the first old token that lies wholly in the unchanged end
  const tail = old.length - suffix;
  let to = lastAtOrBefore(tail);
  if (starts[to] < tail) to += 1;
  to = Math.max(to, from + 1);
  const delta = text.length - old.length;
  for (let margin = 3, tries = 0; tries < 3; tries += 1, margin *= 8) {
    let end = to;
    for (let real = 0; end < n && real < margin; end += 1) if (!items[end].space) real += 1;
    const window = text.slice(starts[from], starts[end] + delta);
    const fresh = marked.lexer(window);
    if (hasLinks(fresh)) return null;
    let length = 0;
    for (const t of fresh) length += (t.raw || '').length;
    if (length !== window.length) return null;
    // (change: the old items [from, oldEnd) are the new items [from, newEnd) now - what a render that keeps the rest goes by)
    const built = (keep) => {
      const made = fresh.slice(0, fresh.length - keep).map(itemOf);
      let real = prev.real;
      for (let i = from; i < end - keep; i++) if (!items[i].space) real -= 1;
      for (const item of made) if (!item.space) real += 1;
      return { text, items: items.slice(0, from).concat(made, items.slice(end - keep)), links: prev.links, linked: false, exact: true, starts: null, partial: true, real, change: { old: items, from, oldEnd: end - keep, newEnd: from + made.length } };
    };
    if (end >= n) return built(0);
    // back in step: the window's last tokens are the old ones (at least two real ones)
    let same = 0;
    let real = 0;
    while (same < fresh.length && end - 1 - same >= to && fresh[fresh.length - 1 - same].raw === items[end - 1 - same].raw && fresh[fresh.length - 1 - same].type === items[end - 1 - same].type) { if (!items[end - 1 - same].space) real += 1; same += 1; }
    if (real >= 2) return built(same);
  }
  return null;
}

/* ---- the block index: a long document lexed somewhere else ----
 *
 * The lexer's first pass over a long document is one stretch of the main thread (1.5 s for 900,000 lines), and
 * its tokens - a tree for every block - stay in the main heap for as long as the preview is open. A block index
 * is what the preview needs of that pass and no more: for every top-level token its length, its type, its
 * newlines and directive markers, whether a heading is in it (and the headings' slugs - the ids are counted
 * from them) and whether its raw HTML is closed in itself. buildBlockIndex() makes it - in a worker
 * (src/utils/previewLexWorker.js): typed arrays, handed over without a copy - and the renderer goes by it
 * (createPreviewRenderer().prepare): its items are the index's, their source a slice of the text, and no token
 * at all until a block is shown. Then that block - its source alone - is lexed here, on the main thread, a
 * fraction of a millisecond.
 *
 * That rests on one thing: a top-level block lexed alone gives the token it gave in the document. It holds for
 * marked's block grammar without link reference definitions (a document with any is not indexed) - and it is
 * checked, twice: here, when a block is lexed alone (one token, of the indexed type, its source the block's),
 * and in the worker, for every block, tree against tree, after the index has been handed over
 * (verifyBlockIndex). A block that fails either check: the index is dropped and the document lexed here, whole,
 * as before.
 */
const INDEX_SPACE = 1;
const INDEX_HEADING = 2;
const INDEX_OPEN_HTML = 4;   // raw HTML not closed within the block: the document is rendered whole

/**
 * The block index of `text` (already through expandDirectives, its line ends normalised).
 * @returns {{ count, lens: Int32Array, newlines: Int32Array, types: Uint8Array, flags: Uint8Array, typeNames: string[], markers: Int32Array, slugs: [number, string[]][], linked: boolean, exact: boolean, open: boolean }}
 *   markers: [item, count, item, count, ...] for the items with directive markers; slugs: per heading item;
 *   linked: the document has link reference definitions; exact: the tokens' sources, end to end, are the text;
 *   open: some block's raw HTML is not closed in itself. `tokens` (not handed over): for verifyBlockIndex.
 */
export function buildBlockIndex(text) {
  const tokens = marked.lexer(text);
  const count = tokens.length;
  const lens = new Int32Array(count);
  const newlines = new Int32Array(count);
  const types = new Uint8Array(count);
  const flags = new Uint8Array(count);
  const typeNames = [];
  const typeIds = new Map();
  const markers = [];
  const slugs = [];
  let length = 0;
  let open = false;
  const linked = hasLinks(tokens);
  for (let i = 0; i < count; i++) {
    const token = tokens[i];
    const raw = token.raw || '';
    lens[i] = raw.length;
    length += raw.length;
    newlines[i] = countOf(raw, '\n');
    if (raw.includes('data-pdf-directive=')) markers.push(i, countOf(raw, 'data-pdf-directive='));
    let id = typeIds.get(token.type);
    if (id === undefined) { id = typeNames.length; typeNames.push(token.type); typeIds.set(token.type, id); }
    types[i] = id;
    if (token.type === 'space') { flags[i] = INDEX_SPACE; continue; }
    const info = inspectToken(token);
    if (!info.selfContained) { flags[i] |= INDEX_OPEN_HTML; open = true; }
    if (info.heading && !linked) {
      flags[i] |= INDEX_HEADING;
      // the headings' slugs, by parsing the block once (its ids, counted from nothing, are not kept)
      const one = [token];
      one.links = tokens.links;
      const keep = usedHeadingSlugs;
      usedHeadingSlugs = new Map();
      headingSlugSink = [];
      try { marked.parser(one); slugs.push([i, headingSlugSink]); } finally { headingSlugSink = null; usedHeadingSlugs = keep; }
    }
  }
  return { count, lens, newlines, types, flags, typeNames, markers: Int32Array.from(markers), slugs, linked, exact: length === text.length, open, tokens };
}

// a block lexed alone: its one token, or null when it is not one token of that type and source
function lexAlone(raw, type) {
  const tokens = marked.lexer(raw);
  if (hasLinks(tokens)) return null;
  let found = null;
  let length = 0;
  for (const token of tokens) {
    length += (token.raw || '').length;
    if (token.type === 'space') continue;
    if (found) return null;
    found = token;
  }
  return found && found.type === type && found.raw === raw && length === raw.length ? found : null;
}

/**
 * Every block of an index (as buildBlockIndex answered it, `tokens` included), lexed alone, is the token it was
 * in the document - tree against tree. `shouldStop()` is asked now and then (a newer request has come).
 * @returns {Promise<boolean|null>}  null: stopped
 */
export async function verifyBlockIndex(index, { shouldStop = null, sliceMs = 40 } = {}) {
  const { tokens } = index;
  let started = Date.now();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'space') continue;
    const alone = lexAlone(token.raw || '', token.type);
    if (!alone || JSON.stringify(alone) !== JSON.stringify(token)) return false;
    if (Date.now() - started > sliceMs) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (shouldStop && shouldStop()) return null;
      started = Date.now();
    }
  }
  return true;
}

/** The lexer's result (as lexWhole answers it) from a block index: items without tokens. */
function lexFromIndex(text, index) {
  const { count, lens, newlines, types, flags, typeNames } = index;
  const items = new Array(count);
  let at = 0;
  let real = 0;
  for (let i = 0; i < count; i++) {
    const space = (flags[i] & INDEX_SPACE) !== 0;
    if (!space) real += 1;
    items[i] = { token: null, raw: text.slice(at, at + lens[i]), type: typeNames[types[i]], space, newlines: newlines[i], markers: 0, state: null, index: space ? null : { heading: (flags[i] & INDEX_HEADING) !== 0, open: (flags[i] & INDEX_OPEN_HTML) !== 0, slugs: null } };
    at += lens[i];
  }
  for (let k = 0; k + 1 < index.markers.length; k += 2) items[index.markers[k]].markers = index.markers[k + 1];
  for (const [i, list] of index.slugs) if (items[i].index) items[i].index.slugs = list;
  return { text, items, links: {}, linked: false, exact: true, starts: null, partial: false, real, change: null, fresh: true };
}

/** A document of at least this many characters (about 40,000 lines: 50 ms of the lexer) is lexed in the worker when its preview opens. */
export const INDEX_FROM_CHARS = 2000000;

// asks for a block index (set by src/utils/previewLexClient.js where there is a worker; null: none - a test, an
// engine without workers - and every document is lexed here)
let indexSource = null;
// the renderers that hear the worker's verdict on an index (held weakly: a renderer lives as long as its preview)
const verdictTargets = new Set();
/** @param {null | { request: (text: string) => Promise<{ id: number, index: object }|null>, onVerdict: (fn: (id: number, ok: boolean) => void) => void }} source */
export function setBlockIndexSource(source) {
  indexSource = source;
  if (source) source.onVerdict((id, ok) => {
    for (const ref of verdictTargets) { const fn = ref.deref(); if (fn) fn(id, ok); else verdictTargets.delete(ref); }
  });
}

let renderSerial = 0;

/**
 * A renderer for one preview (see above). render(text, { resolveDocLink, html }) answers
 *   { html, blocks }   blocks: [{ key, html, line }] in document order (html with its data-source-line; a
 *                      wrapper: { key, wrap, children, html }), or null when the document cannot be rendered
 *                      block by block - html is then the whole-document render, as
 *                      processInteractiveMarkdown(text, { sourceLines: true }) gives it.
 *                      `html: false` asks for the blocks only: html is then a token that names this render
 *                      (joining megabytes of HTML nobody reads is a cost on a long document).
 * What is cached lives on the tokens the lexer keeps from one text to the next, and in two maps that let a
 * block typed again (or repeated) find its HTML.
 */
export function createPreviewRenderer() {
  let parsed = new Map();      // links key + block source -> { heading, out | slugs + outs }
  let sanitized = new Map();   // marked's HTML of a block -> the sanitised HTML
  let rewritten = new Map();   // ... -> that HTML as the browser writes it back (a document with a wrapper)
  let resolver;
  let lexed = null;            // the last text and its tokens (lexChanged)
  let last = null;             // the last render: { source, joined, result } - asked again for the same text, it is the answer
  let lastWalk = null;         // the last lazy render (no wrapper in it): { items, blocks } - what the next one keeps of it
  let scanned = null;          // the last text and what it held: { text, directives, returns, wrapping }
  const stats = { blocks: 0, parsed: 0, sanitized: 0, whole: false, lexed: 'whole', first: true, walked: true };
  const parseOne = (token, links) => { const one = [token]; one.links = links; stats.parsed += 1; return marked.parser(one).replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 ${LINE_SLOT_ATTR}`); };
  // An index that turned out not to hold (a block lexed alone is not the token it was): dropped - the next
  // render lexes the document here, whole - and whoever shows the preview is told to render again.
  let broken = false;
  let preparing = null;        // the prepare() under way: { text, resolveDocLink, fromChars, promise }
  let indexId = null;          // the worker's id of the index the tokens came from (its verdict comes later)
  const brokenListeners = new Set();
  const breakIndex = () => {
    if (broken) return;
    broken = true;
    lexed = null; last = null; lastWalk = null; indexId = null;
    for (const fn of brokenListeners) { try { fn(); } catch { /* a listener's own trouble */ } }
  };
  // a block's token: the lexer's own, or - a block of an index - the block's source lexed alone, now
  const tokenOf = (state) => {
    if (state.token) return state.token;
    const { item } = state;
    let token = lexAlone(item.raw, item.type);
    if (!token) {
      breakIndex();
      // (what is shown until the render that follows: the block as it lexes alone, whatever that is)
      token = marked.lexer(item.raw).find((t) => t.type !== 'space') || { type: 'space', raw: item.raw };
    }
    state.token = token;
    return token;
  };
  // A block with a heading in it: its HTML depends on how many headings of the same name came before (the ids
  // count up: "steps", "steps-1"). The block is parsed once per such count - remembered by the counts its
  // headings met - and otherwise only moves the document's counters on, as its parse would.
  // Answers { out, met }: the block's HTML and the counts its headings met. `defer`: when the slugs are known
  // and the HTML for these counts is not, it is not made now (out: null) - headingHtml makes it when it is read.
  const headingOut = (entry, state, links, defer = false) => {
    if (entry.slugs) {
      const seen = new Map();
      const met = [];
      for (const slug of entry.slugs) { const c = seen.has(slug) ? seen.get(slug) : (usedHeadingSlugs.get(slug) || 0); met.push(c); seen.set(slug, c + 1); }
      const known = entry.outs ? entry.outs.get(met.join(',')) : undefined;
      if (known !== undefined || defer) { for (const [slug, c] of seen) usedHeadingSlugs.set(slug, c); return { out: known === undefined ? null : known, met }; }
    }
    headingSlugSink = [];
    let out;
    try { out = parseOne(tokenOf(state), links); } finally { entry.slugs = headingSlugSink; headingSlugSink = null; }
    // the counts its headings met, read back from the counters as the parse left them
    const after = new Map();
    const met = new Array(entry.slugs.length);
    for (let i = entry.slugs.length - 1; i >= 0; i--) { const slug = entry.slugs[i]; const later = (after.get(slug) || 0) + 1; after.set(slug, later); met[i] = (usedHeadingSlugs.get(slug) || 0) - later; }
    if (!entry.outs || entry.outs.size > 16) entry.outs = new Map();
    entry.outs.set(met.join(','), out);
    return { out, met };
  };
  // the HTML of a heading block whose headings met these counts, made now (a deferred one being read): parsed
  // with the counters put where the document's walk had them
  const headingHtml = (state, met, links) => {
    const { entry } = state;
    const key = met.join(',');
    const known = entry.outs ? entry.outs.get(key) : undefined;
    if (known !== undefined) return known;
    const keep = usedHeadingSlugs;
    const keepSink = headingSlugSink;
    usedHeadingSlugs = new Map();
    entry.slugs.forEach((slug, i) => { if (!usedHeadingSlugs.has(slug)) usedHeadingSlugs.set(slug, met[i]); });
    headingSlugSink = null;
    let out;
    try { out = parseOne(tokenOf(state), links); } finally { usedHeadingSlugs = keep; headingSlugSink = keepSink; }
    if (!entry.outs || entry.outs.size > 16) entry.outs = new Map();
    entry.outs.set(key, out);
    return out;
  };
  const headingIds = (entry, met) => entry.slugs.map((slug, i) => (met[i] === 0 ? slug : `${slug}-${met[i]}`));
  // A block's HTML without its source line (the slot stands for it): parsed, sanitised and - in a document with a
  // wrapper - written as the browser writes it, each step once per block source. `out`: a heading block's HTML
  // (it depends on the headings before it and is made while the document is walked), else null.
  const realise = (state, links, out, wrapping, first = false) => {
    const { entry } = state;
    if (out === null) { if (entry.out === null) entry.out = parseOne(tokenOf(state), links); out = entry.out; }
    // (a block with one of the document's wrapper tags - DOCUMENT_TAGS - that is not the document's first: in
    // the document it is content of the body, and is sanitised as that)
    const inBody = state.documentTag && !first;
    if (state.out !== out || state.inBody !== inBody) {
      state.out = out;
      state.inBody = inBody;
      const cacheKey = inBody ? `\u0001${out}` : out;
      let clean = sanitized.get(cacheKey);
      // A block that is nothing but comments: the sanitiser drops them and what is left is the blank text
      // after them - which a parser given the block ALONE would drop too (text before any element), and
      // one given the document does only when the block is the document's first. So: the text as it is,
      // and a document that starts with a comment is rendered whole (below).
      if (clean === undefined && state.commentOnly) clean = out.replace(COMMENTS, '');
      if (clean === undefined) { clean = DOMPurify.sanitize(inBody ? `<body>${out}` : out); stats.sanitized += 1; }
      sanitized.set(cacheKey, clean);
      state.clean = clean;
      state.written = null;
      state.base = null;
    }
    if (!wrapping) return state.clean;
    if (state.written === null) {
      let written = rewritten.get(state.clean);
      if (written === undefined) { written = reserialise(state.clean); rewritten.set(state.clean, written); }
      state.written = written;
    }
    return state.written;
  };
  // A block of a long document: what places it is known at once (its key, its line), its HTML is made when it is
  // read - which the virtual preview (src/utils/previewVirtual.js) does for the blocks near the view only. One
  // object per block for as long as the block stands: an update moves its line, nothing else.
  class LazyBlock {
    constructor(state) { this.state = state; this.key = ''; this.line = 0; this.rawLine = 0; this.markers = 0; this.out = null; this.met = null; this.first = false; this.links = null; this.wrapping = false; this.marker = undefined; this.made = null; this.madeBase = null; this.madeLine = -1; }
    // (a heading block whose HTML was not made when the document was walked: made now, for the counts it met)
    get source() { if (this.out === null && this.met) this.out = headingHtml(this.state, this.met, this.links); return this.out; }
    get html() {
      const base = realise(this.state, this.links, this.source, this.wrapping, this.first);
      if (this.made === null || this.madeBase !== base || this.madeLine !== this.line) { this.made = base.replace(LINE_SLOT_ATTR, `data-source-line="${this.line}"`); this.madeBase = base; this.madeLine = this.line; }
      return this.made;
    }
    /** The block's HTML as the whole-document render WITHOUT source lines has it (an export). */
    get plain() {
      return realise(this.state, this.links, this.source, this.wrapping, this.first).replace(` ${LINE_SLOT_ATTR}`, '');
    }
  }
  /* ---- an update keeps the blocks outside the changed stretch ----
   *
   * Walking every block of the document on every update - its state, its heading count, its line - is the cost of
   * an update once the lexer does only the changed part: 50 ms of 250,000 blocks for one typed character. The
   * lexer says which items changed (lexChanged's `change`), so the last render's blocks before them and after
   * them are kept as they stand - the same objects, in the same order - and only the changed stretch is made
   * anew. What an edit can change outside its stretch is handled or declined:
   *   - the lines after it: moved by what the stretch gained or lost (not at all for a character typed in a line);
   *   - the ids of the headings after it: they change only when the stretch's headings do. A stretch whose
   *     heading blocks are the same blocks as before (the same source: typing next to a heading, not in it)
   *     keeps their HTML and leaves every count as it was; anything else is declined;
   *   - a change at the document's first block (the rules for what a document starts with), a wrapper anywhere,
   *     link reference definitions: declined.
   * Declined (null): the document is walked whole, as before. false: a block that needs the whole-document render.
   */
  const indexOfBlock = (blocks, block) => {
    let lo = 0, hi = blocks.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (blocks[mid].rawLine < block.rawLine) lo = mid + 1; else hi = mid - 1; }
    for (let i = lo; i < blocks.length && blocks[i].rawLine === block.rawLine; i++) if (blocks[i] === block) return i;
    return -1;
  };
  const splice = (walked, items, change, links, stateOf) => {
    const { old, from, oldEnd, newEnd } = change;
    const blocks = walked.blocks;
    // the block before the stretch and the first after it, as they stood
    let p = from - 1;
    while (p >= 0 && old[p].space) p -= 1;
    if (p < 0) return null;
    let q = oldEnd;
    while (q < old.length && old[q].space) q += 1;
    const before = old[p].state && old[p].state.lazy;
    const after = q < old.length ? (old[q].state && old[q].state.lazy) : null;
    if (!before || (q < old.length && !after)) return null;
    // (a stretch right after the page's prologue is still at the document's start: its own rules, the walk)
    if (before.first && old[p].state.prologue) return null;
    const b0 = indexOfBlock(blocks, before) + 1;
    const b1 = after ? indexOfBlock(blocks, after) : blocks.length;
    if (b0 === 0 || b1 < b0) return null;
    // the stretch's heading blocks, before and now: the same blocks in the same order, or the walk
    const headsBefore = [];
    for (let i = from; i < oldEnd; i++) {
      if (old[i].space) continue;
      const state = old[i].state;
      if (!state || !state.lazy) return null;
      if (state.entry.heading) headsBefore.push(state);
    }
    const made = [];
    let heads = 0;
    let line = before.rawLine;
    let markers = before.markers;
    for (let i = p; i < from; i++) { line += old[i].newlines; markers += old[i].markers; }
    for (let i = from; i < newEnd; i++) {
      const item = items[i];
      if (!item.space) {
        const state = stateOf(item);
        const { entry } = state;
        if (entry.whole) return false;
        let out = null;
        let met = null;
        if (entry.heading) {
          const was = headsBefore[heads];
          heads += 1;
          if (!was || was.entry !== entry || !was.lazy.met) return null;
          out = was.lazy.out;
          met = was.lazy.met;
        }
        const blockKey = met === null ? state.key : `${state.key}\u0000#${met.join(',')}`;
        let block = state.lazy;
        if (!block || block.key !== blockKey || block.wrapping) { block = state.lazy = new LazyBlock(state); block.key = blockKey; block.out = out; block.met = met; block.wrapping = false; }
        block.first = false;   // (the stretch never holds the document's first block: declined above)
        block.rawLine = line;
        block.markers = markers;
        block.line = Math.max(1, line - 2 * markers);
        block.links = links;
        block.marker = undefined;
        made.push(block);
      }
      line += item.newlines;
      markers += item.markers;
    }
    if (heads !== headsBefore.length) return null;
    // the blocks after the stretch: their lines, moved by what it gained or lost
    if (after) {
      for (let i = newEnd; i < items.length && items[i].space; i++) { line += items[i].newlines; markers += items[i].markers; }
      const dLine = line - after.rawLine;
      const dMarkers = markers - after.markers;
      if (dLine !== 0 || dMarkers !== 0) {
        for (let i = b1; i < blocks.length; i++) { const block = blocks[i]; block.rawLine += dLine; block.markers += dMarkers; block.line = Math.max(1, block.rawLine - 2 * block.markers); }
      }
    }
    return blocks.slice(0, b0).concat(made, blocks.slice(b1));
  };
  const onVerdict = (id, ok) => { if (!ok && indexId !== null && id === indexId) breakIndex(); };
  if (typeof globalThis.WeakRef === 'function') verdictTargets.add(new globalThis.WeakRef(onVerdict));
  return {
    stats,
    onVerdict,   // (kept here: the verdict's list holds it weakly)
    /** The source line of the heading with this id in the last render (null: none) - a block by block render only. */
    headingLine(id) {
      if (!lexed || !id) return null;
      const needle = ` id="${id}"`;
      for (const item of lexed.items) {
        const state = item.state;
        if (!state || !state.entry.heading) continue;
        if (state.lazy && state.lazy.met) { if (headingIds(state.entry, state.lazy.met).includes(id)) return state.lazy.line; continue; }
        if (state.out && state.out.includes(needle)) return state.line;
      }
      return null;
    },
    /** Told when a block index is dropped (see the block index, above): render again. Returns the way to stop being told. */
    onBroken(fn) { brokenListeners.add(fn); return () => brokenListeners.delete(fn); },
    /**
     * Before the first render of a long document: have it lexed in the worker (the block index), so the render
     * that follows walks the index instead of holding the main thread for the lexer's pass. Resolves true when
     * the next render(markdownText) will go by an index (or by what it already has of this text), false when
     * it will lex the text itself - a short document, no worker, link reference definitions, a block with raw
     * HTML left open, an index that did not hold once. Never rejects.
     */
    prepare(markdownText, { resolveDocLink = null, fromChars = null } = {}) {
      // Asked again for the text it is being asked for (an effect run twice, the document's two previews
      // opening together): the one answer, the worker lexing the document once.
      if (preparing && preparing.text === markdownText && preparing.resolveDocLink === resolveDocLink && preparing.fromChars === fromChars) return preparing.promise;
      const promise = this.prepareNow(markdownText, { resolveDocLink, fromChars }).then((ok) => { if (preparing && preparing.promise === promise) preparing = null; return ok; }, () => { if (preparing && preparing.promise === promise) preparing = null; return false; });
      preparing = { text: markdownText, resolveDocLink, fromChars, promise };
      return promise;
    },
    async prepareNow(markdownText, { resolveDocLink = null, fromChars = null } = {}) {
      if (!markdownText || broken || !indexSource) return false;
      // (Settings > Performance: "Use a background thread for large documents", and from what length -
      // INDEX_FROM_CHARS is the default)
      const tuned = performanceSettings();
      if (!tuned.backgroundThread) return false;
      const limit = fromChars === null ? tuned.backgroundFromChars : fromChars;
      // (another resolver than the last render's: everything kept is that resolver's - emptied, as the render would)
      if (resolver !== resolveDocLink) { resolver = resolveDocLink; parsed = new Map(); sanitized = new Map(); rewritten = new Map(); lexed = null; last = null; lastWalk = null; indexId = null; }
      let processedText = markdownText.includes('[[') ? expandDirectives(markdownText, resolveDocLink) : markdownText;
      if (processedText.includes('\r')) processedText = processedText.replace(/\r\n|\r/g, '\n');
      if (lexed && lexed.text === processedText) return true;
      // the text the renderer has, with an edit in it: the changed part is lexed here, in the render - no index
      if (lexed && lexed.exact && !lexed.linked) {
        const prefix = commonPrefix(lexed.text, processedText);
        if (prefix + commonSuffix(lexed.text, processedText, prefix) >= Math.min(lexed.text.length, processedText.length) / 2) return true;
      }
      if (processedText.length < limit) return false;
      let answer = null;
      const before = lexed;
      try { answer = await indexSource.request(processedText); } catch { answer = null; }
      if (!answer || !answer.index || broken) return false;
      const { index, id } = answer;
      if (index.linked || !index.exact || index.open) return false;
      if (resolver !== resolveDocLink) return false;
      // (the renderer rendered meanwhile - another document, the preview of this one in another pane: what it
      // has is newer than this answer, which is not put in its place)
      if (lexed !== before) return !!lexed && lexed.text === processedText;
      lexed = lexFromIndex(processedText, index);
      last = null; lastWalk = null; scanned = null;
      indexId = id;
      return true;
    },
    render(markdownText, { resolveDocLink = null, html: wantHtml = true, lazyFrom = Infinity } = {}) {
      stats.blocks = 0; stats.parsed = 0; stats.sanitized = 0; stats.whole = false; stats.lexed = 'whole';
      if (!markdownText) return { html: markdownText, blocks: null };
      if (resolver !== resolveDocLink) { resolver = resolveDocLink; parsed = new Map(); sanitized = new Map(); rewritten = new Map(); lexed = null; last = null; lastWalk = null; indexId = null; }   // the links' titles are in the cached HTML
      // The same text again (React renders a component twice in development; a re-render for another reason):
      // the same answer - the same object, so its `html` names the same render to whoever compares it.
      if (last && last.source === markdownText && last.joined === wantHtml && last.lazyFrom === lazyFrom) { stats.blocks = last.blocks; return last.result; }
      const whole = () => { stats.whole = true; return { html: processInteractiveMarkdown(markdownText, { resolveDocLink, sourceLines: true }), blocks: null }; };
      // What the whole text is asked about - a directive in it, a carriage return, a wrapper's marker - is asked of
      // the changed part only when the text before had none (three scans of 48 MB were most of what an update of
      // a 900,000-line document still cost): where the text changed is found without reading it (textDiff.js).
      const before = scanned;
      scanned = null;
      let diff = null;
      if (before && before.text !== markdownText) { const prefix = commonPrefix(before.text, markdownText); diff = { prefix, suffix: commonSuffix(before.text, markdownText, prefix) }; }
      const has = (needle, was) => {
        if (diff && was === false) return markdownText.slice(Math.max(0, diff.prefix - needle.length), markdownText.length - diff.suffix + needle.length).includes(needle);
        return markdownText.includes(needle);
      };
      const directives = has('[[', before ? before.directives : null);   // every directive starts with "[["
      let processedText = directives ? expandDirectives(markdownText, resolveDocLink) : markdownText;
      const returns = directives ? processedText.includes('\r') : has('\r', before ? before.returns : null);
      if (returns) processedText = processedText.replace(/\r\n|\r/g, '\n');   // as marked's lexer does first
      // a wrapping directive: the blocks are grouped afterwards (groupWrappers), and written as the whole-document
      // render writes them (its wrapDirectiveBlocks runs the document through a template)
      const wrapping = directives ? processedText.includes('-start"') : has('-start"', before ? before.wrapping : null);
      scanned = { text: markdownText, directives, returns: directives ? null : returns, wrapping: directives ? null : wrapping };
      stats.first = lexed === null || lexed.fresh === true;   // nothing kept from a text before (or only its index): this render says nothing about the cost of an update
      if (lexed) lexed.fresh = false;
      // (the lexer goes by the same difference when the text it lexed is the text that was compared)
      const partial = lexChanged(lexed, processedText, diff && processedText === markdownText && lexed && lexed.text === before.text ? diff : null);
      lexed = partial || lexWhole(processedText);
      stats.lexed = partial ? 'changed' : 'whole';
      const { items, links } = lexed;
      // a long document (lazyFrom blocks or more, asked for with html: false): its blocks' HTML is made when read
      const lazy = !wantHtml && lexed.real >= lazyFrom;
      const linksKey = lexed.linked ? JSON.stringify(links) : '';
      if (parsed.size > 3 * items.length + 2000) parsed = new Map();
      if (sanitized.size > 3 * items.length + 2000) { sanitized = new Map(); rewritten = new Map(); }
      const walked = lastWalk;   // the last lazy render's blocks, to keep what did not change (spliced below)
      lastWalk = null;
      const stateOf = (item) => {
        let state = item.state;
        if (!state || state.linksKey !== linksKey) {
          const { token, raw } = item;
          const key = `${linksKey}\u0000${raw}`;
          let entry = parsed.get(key);
          if (!entry) {
            // (an item of a block index: what the lexer's token would say of it is in the index)
            const info = token ? inspectToken(token) : { selfContained: !item.index.open, heading: item.index.heading };
            entry = { whole: !info.selfContained, heading: info.heading, out: null, slugs: null, outs: null };
            parsed.set(key, entry);
          }
          if (entry.heading && !entry.slugs && item.index && item.index.slugs) entry.slugs = item.index.slugs;
          const marker = item.type === 'html' ? WRAP_MARKER.exec(raw) : null;
          state = item.state = { linksKey, key, token, item, entry, documentTag: raw.includes('<') && HAS_DOCUMENT_TAG.test(raw), prologue: raw.includes('<') && ONLY_PROLOGUE.test(raw), inBody: false, commentOnly: item.type === 'html' && COMMENT_ONLY.test(raw), markerMatch: marker, strayMarker: !marker && WRAP_MARKER_ANYWHERE.test(raw), out: null, clean: null, written: null, base: null, line: -1, block: null, lazy: null };
        }
        return state;
      };
      // An update of a long document: the blocks outside the changed stretch are kept as they are (splice).
      // null: the document is walked whole, as on its first render.
      const finish = (blocks) => {
        stats.blocks = blocks.length;
        if (lazy && !wrapping) lastWalk = { items, blocks };
        if (wrapping) groupWrappers(blocks, lazy);
        renderSerial += 1;
        const result = { html: wantHtml ? blocks.map((b) => b.html).join('') : `<!--preview blocks ${renderSerial}-->`, blocks, lazy };
        last = { source: markdownText, joined: wantHtml, lazyFrom, result, blocks: stats.blocks };
        return result;
      };
      if (lazy && !wrapping && !lexed.linked && walked && lexed.change && lexed.change.old === walked.items) {
        const spliced = splice(walked, items, lexed.change, links, stateOf);
        if (spliced === false) return whole();
        if (spliced) { stats.walked = false; return finish(spliced); }
      }
      stats.walked = true;
      const blocks = [];
      usedHeadingSlugs = new Map();
      let line = 1;
      let markers = 0;
      let atStart = true;   // nothing but the page's prologue so far (DOCUMENT_TAGS): the body has not begun
      for (const item of items) {
        if (!item.space) {
          const state = stateOf(item);
          const { entry } = state;
          if (entry.whole) return whole();
          if (state.commentOnly && atStart) return whole();
          if (wrapping && state.strayMarker) return whole();   // a marker that is not a block of its own
          // (a lazy block's heading HTML waits until it is read, when its slugs are known already)
          const headed = entry.heading ? headingOut(entry, state, links, lazy) : null;
          const out = headed ? headed.out : null;
          const sourceLine = Math.max(1, line - 2 * markers);
          if (lazy) {
            // (the same object for as long as the block is the same: what it is made of - its key, a heading's
            // counts, the document's way of writing - never changes under whoever holds it; its line does)
            const met = headed ? headed.met : null;
            const isFirst = atStart;
            // (a block with a document tag is another block at the document's start than anywhere else)
            const blockKey = `${met === null ? state.key : `${state.key}\u0000#${met.join(',')}`}${state.documentTag && isFirst ? '\u0000^' : ''}`;
            let block = state.lazy;
            if (!block || block.key !== blockKey || block.wrapping !== wrapping) { block = state.lazy = new LazyBlock(state); block.key = blockKey; block.out = out; block.met = met; block.wrapping = wrapping; }
            block.first = isFirst;
            block.line = sourceLine;
            block.rawLine = line;
            block.markers = markers;
            block.links = links;
            if (wrapping && state.markerMatch) { const base = realise(state, links, block.source, true, isFirst); block.marker = { kind: state.markerMatch[1], edge: state.markerMatch[2], tail: base.slice(base.indexOf('</div>') + 6) }; } else block.marker = undefined;
            blocks.push(block);
          } else {
            const base = realise(state, links, out === null && headed ? headingHtml(state, headed.met, links) : out, wrapping, atStart);
            if (state.base !== base || state.line !== sourceLine || !!state.block.marker !== (wrapping && !!state.markerMatch)) {
              state.base = base;
              state.line = sourceLine;
              const marker = wrapping && state.markerMatch ? { kind: state.markerMatch[1], edge: state.markerMatch[2], tail: base.slice(base.indexOf('</div>') + 6) } : null;
              state.block = { key: state.clean, html: base.replace(LINE_SLOT_ATTR, `data-source-line="${sourceLine}"`), line: sourceLine, ...(marker ? { marker } : null) };
            }
            blocks.push(state.block);
          }
          if (atStart && !state.prologue) atStart = false;
        }
        line += item.newlines;
        markers += item.markers;
      }
      return finish(blocks);
    },
  };
}

/* ---- the whole document, a slice at a time (an export) ----
 *
 * processInteractiveMarkdown() on a long document is one call that holds the main thread for seconds, and
 * putting its HTML into an element is another. An export of a long document fills its container here instead:
 * the document is rendered block by block (createPreviewRenderer - the same blocks the preview shows) and
 * appended a slice at a time, the event loop running between slices, so the window answers - typing, scrolling,
 * the Cancel button - while it goes on. What is appended is, serialised, exactly the HTML
 * processInteractiveMarkdown(text, { resolveDocLink }) gives: every block is closed in itself (the renderer
 * declines a document whose blocks are not - then nothing is appended and false is answered: the caller
 * renders it whole, as before).
 *
 * The lexer's pass over the text is still one stretch (marked cannot be interrupted): about a sixth of what the
 * whole render took.
 */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Fill `container` (an empty element) with the document, in slices.
 * @param {string} text
 * @param {{ container: HTMLElement, resolveDocLink?: Function|null, signal?: AbortSignal|null, onProgress?: (done: number, total: number) => void, sliceMs?: number }} options
 *   chunkClass: the top-level blocks go into wrappers of this class, `chunkBlocks` to a wrapper (a container in
 *   the document: with the preview's chunk class the browser lays out none of what is off screen, where a
 *   growing document laid out again after every slice made a long export take ten times as long). The wrappers
 *   are no part of the document: outerHtmlInSlices(element, { unwrapClass }) leaves them out.
 * @returns {Promise<boolean>}  false: the document cannot be rendered block by block - nothing was appended
 */
export async function renderDocumentInSlices(text, { container, resolveDocLink = null, signal = null, onProgress = null, sliceMs = performanceSettings().exportSliceMs, chunkClass = null, chunkBlocks = 200 } = {}) {
  if (!text) return false;
  const aborted = () => { if (signal && signal.aborted) { const error = new Error('Rendering cancelled'); error.name = 'AbortError'; throw error; } };
  await nextTask();
  aborted();
  // (a long document's lexer pass in the worker - the block index - where there is one)
  const renderer = createPreviewRenderer();
  await renderer.prepare(text, { resolveDocLink });
  aborted();
  const rendered = renderer.render(text, { resolveDocLink, html: false, lazyFrom: 1 });
  if (!rendered.blocks) return false;
  const doc = container.ownerDocument;
  const total = rendered.blocks.length;
  let started = performance.now();
  let done = 0;
  const pause = async () => {
    if (performance.now() - started < sliceMs) return;
    if (onProgress) onProgress(done, total);
    await nextTask();
    aborted();
    started = performance.now();
  };
  const tpl = doc.createElement('template');
  const fill = async (parent, blocks, top) => {
    let html = '';
    const flush = () => { if (!html) return; tpl.innerHTML = html; parent.appendChild(tpl.content); html = ''; };
    for (const block of blocks) {
      if (block.children) {
        flush();
        tpl.innerHTML = `<div class="${block.wrap.className}" ${block.wrap.attr}=""></div>`;
        const shell = tpl.content.firstChild;
        parent.appendChild(shell);
        await fill(shell, block.children, false);
      } else {
        html += typeof block.plain === 'string' ? block.plain : block.html;   // (the text between a wrapper's blocks has no line)
      }
      if (top) done += 1;
      if (performance.now() - started >= sliceMs) { flush(); await pause(); }
    }
    flush();
  };
  // (a block that turns out not to stand alone while it is made: the same answer as at the start - but something
  // was appended by then, so the container is emptied)
  try {
    if (chunkClass) {
      for (let i = 0; i < rendered.blocks.length; i += chunkBlocks) {
        const chunk = doc.createElement('div');
        chunk.className = chunkClass;
        container.appendChild(chunk);
        await fill(chunk, rendered.blocks.slice(i, i + chunkBlocks), true);
      }
    } else {
      await fill(container, rendered.blocks, true);
    }
  } catch (error) {
    container.textContent = '';
    throw error;
  }
  if (onProgress) onProgress(total, total);
  return true;
}

/**
 * element.outerHTML of a long element, its children serialised a slice at a time (one string of hundreds of
 * megabytes built in one go holds the main thread as the render did). The same string - with `unwrapClass`, the
 * string the element would give without its children of that class around their content.
 */
export async function outerHtmlInSlices(element, { signal = null, sliceMs = performanceSettings().exportSliceMs, unwrapClass = null } = {}) {
  const shallow = element.cloneNode(false).outerHTML;
  const close = `</${element.localName}>`;
  if (!shallow.endsWith(close)) return element.outerHTML;   // (a void element: nothing to slice)
  const parts = [shallow.slice(0, shallow.length - close.length)];
  const text = (data) => data.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let started = performance.now();
  for (let node = element.firstChild; node; node = node.nextSibling) {
    // (a wrapper renderDocumentInSlices put its blocks in: what it holds, not the wrapper)
    if (node.nodeType === 1) parts.push(unwrapClass && node.className === unwrapClass ? node.innerHTML : node.outerHTML);
    else if (node.nodeType === 3) parts.push(text(node.data));
    else if (node.nodeType === 8) parts.push(`<!--${node.data}-->`);
    if (performance.now() - started >= sliceMs) {
      await nextTask();
      if (signal && signal.aborted) { const error = new Error('Rendering cancelled'); error.name = 'AbortError'; throw error; }
      started = performance.now();
    }
  }
  parts.push(close);
  return parts.join('');
}

// The wrapping directive kinds and the wrapper element each pair produces.
// data-pdf-centerpage is kept (in addition to the class) for backward
// compatibility with the export pass that keys off it.
const WRAP_KINDS = [
  { kind: 'centerpage', className: 'pdf-centerpage', attr: 'data-pdf-centerpage' },
  { kind: 'header', className: 'pdf-header', attr: 'data-pdf-header' },
  { kind: 'footer', className: 'pdf-footer', attr: 'data-pdf-footer' },
  { kind: 'toc', className: 'pdf-toc', attr: 'data-pdf-toc' },
];

// Group the rendered siblings between each <kind>-start marker and its
// matching <kind>-end marker into the kind's wrapper div. Runs on the
// sanitized output (see the marker-emission comment above for why this
// cannot happen before the markdown parse). The wrappers are what both the
// live preview styling (index.css) and the PDF export key off.
// An unclosed start tag wraps to the end of its parent; an orphan end tag
// is left as an empty invisible marker div.
function wrapDirectiveBlocks(html) {
  if (!html || !html.includes('-start"')) {
    return html;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  for (const { kind, className, attr } of WRAP_KINDS) {
    let start;
    while ((start = tpl.content.querySelector(`[data-pdf-directive="${kind}-start"]`))) {
      const wrapper = document.createElement('div');
      wrapper.className = className;
      wrapper.setAttribute(attr, '');
      start.parentNode.insertBefore(wrapper, start);
      let node = start;
      while (node) {
        const next = node.nextSibling;
        if (
          node.nodeType === Node.ELEMENT_NODE &&
          node.getAttribute('data-pdf-directive') === `${kind}-end`
        ) {
          node.remove();
          break;
        }
        if (node === start) {
          node.remove(); // marker itself is not content
        } else {
          wrapper.appendChild(node);
        }
        node = next;
      }
    }
  }
  return tpl.innerHTML;
}

/**
 * Extract every heading from a markdown document, in document order, with
 * the exact id the preview/PDF renderer will assign (including duplicate
 * disambiguation), by actually running the same render pipeline and reading
 * the ids off the resulting HTML. This deliberately avoids a second slug
 * implementation that could drift from renderer.heading above; it also means
 * headings inside fenced code blocks are naturally excluded, since marked's
 * tokenizer never treats those as headings.
 *
 * @param {string} markdownText - Full markdown source
 * @returns {Array<{level: number, text: string, id: string}>}
 */
export function extractDocumentHeadings(markdownText) {
  const html = processInteractiveMarkdown(markdownText || '');
  if (!html) return [];
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(parsed.querySelectorAll('h1, h2, h3, h4, h5, h6')).map(el => ({
    level: Number(el.tagName.charAt(1)),
    text: (el.textContent || '').trim(),
    id: el.id,
  }));
}

/**
 * Resolve attachment: URLs in rendered HTML
 * This should be called after rendering to replace placeholder images with actual data
 * @param {HTMLElement} container - The container element with rendered markdown
 */
export async function resolveAttachmentImages(container) {
  if (!container) {
    console.warn('[AttachmentImages] Called with null/undefined container');
    return;
  }

  const attachmentImages = container.querySelectorAll('img[data-attachment]');
  console.log(`[AttachmentImages] Found ${attachmentImages.length} attachment image(s) to resolve`);

  for (const img of attachmentImages) {
    const filename = img.getAttribute('data-attachment');
    if (!filename) {
      console.warn('[AttachmentImages] Image has data-attachment but no filename value');
      continue;
    }

    console.log(`[AttachmentImages] Resolving: ${filename}`);

    try {
      // Check if element is still in DOM (race condition with re-renders)
      if (!container.contains(img)) {
        console.warn(`[AttachmentImages] Image element for "${filename}" was removed from DOM during resolution (race condition)`);
        continue;
      }

      // Lazy import to avoid circular dependencies
      const { getMediaDataUrl } = await import('./media');
      const dataUrl = await getMediaDataUrl(filename);

      // Re-check DOM attachment after async operations
      if (!container.contains(img)) {
        console.warn(`[AttachmentImages] Image element for "${filename}" was removed from DOM after DB lookup (race condition)`);
        continue;
      }

      if (dataUrl) {
        console.log(`[AttachmentImages] Got dataUrl for "${filename}" (length: ${dataUrl.length}, type: ${dataUrl.substring(0, 30)}...)`);
        // Set src and add onload/onerror handlers
        img.onload = () => {
          console.log(`[AttachmentImages] Successfully loaded image: ${filename}`);
          img.removeAttribute('data-attachment');
        };
        img.onerror = (e) => {
          console.error(`[AttachmentImages] Failed to load image: ${filename}`, {
            src: img.src?.substring(0, 50),
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            complete: img.complete,
            error: e
          });
          img.alt = `[Error loading: ${filename}]`;
        };
        img.src = dataUrl;
      } else {
        console.warn(`[AttachmentImages] No data found in DB for "${filename}"`);
        // Image not found in database. Clear the marker attribute (as the
        // success path does) so MutationObserver-driven re-runs stop matching
        // this image — otherwise inserting the error span below triggers the
        // observer, which reprocesses the same image and inserts another span,
        // forever.
        img.removeAttribute('data-attachment');
        img.alt = `[Image not found: ${filename}]`;
        img.style.display = 'none';
        // Add a text node after the image to show the error, unless an
        // identical error span is already there (defense in depth against
        // double-processing).
        const message = `[Image not found: ${filename}]`;
        if (img.nextSibling?.textContent !== message) {
          const errorText = window.document.createElement('span');
          errorText.textContent = message;
          errorText.className = 'text-(--chart-bad) text-sm italic';
          img.parentNode?.insertBefore(errorText, img.nextSibling);
        }
      }
    } catch (error) {
      console.error(`[AttachmentImages] Exception resolving "${filename}":`, error);
      img.alt = `[Error loading: ${filename}]`;
      // Don't break, continue with next image
    }
  }

  console.log('[AttachmentImages] Resolution complete');
}
