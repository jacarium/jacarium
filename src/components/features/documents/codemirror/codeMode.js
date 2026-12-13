/**
 * The editor's code mode: what the CodeMirror surface runs for a text file of the Files section that is not
 * Markdown, and the completion popup. Loaded on demand (CodeMirrorEditor imports this module only when a code
 * file - or the Markdown "words" completion - needs it), and each grammar is its own lazy chunk, so the
 * Documents editor of someone who only writes Markdown never loads any of it.
 *
 *   highlighting   the language's parse tree, coloured with the SAME classes the preview and the editor's fenced
 *                  code use (.hljs-keyword, .hljs-string, ... - src/index.css, the --os-code-* tokens of every
 *                  theme): no colour is defined here.
 *   completion     @codemirror/autocomplete with the language's own sources where the language package has them
 *                  (completionLevelOf below reads what each offers), its keyword list where it has one, and the
 *                  words of the file wherever the language has no sources of its own.
 *                  Asynchronous and debounced by CodeMirror (activateOnTypingDelay); the popup is placed by the
 *                  app's shared caret-popup placement (src/utils/caretPopup.js), so it stays inside the window.
 *   keys           Ctrl+Space (Cmd+Space too, where the system leaves it) opens the list, Up / Down / PageUp /
 *                  PageDown move, Escape closes, and Tab OR Enter takes the highlighted entry - whichever
 *                  Settings > Editor says; the other key keeps its own meaning.
 *                  Tab indents and Shift+Tab outdents (a code file needs its indentation; the unit is read from
 *                  the file - tabs stay tabs). Escape, then Tab, moves the focus out of the editor.
 *
 * Nothing here changes the text on its own: no bracket closing, no reformatting, and no tag closing in HTML and
 * XML (JSX, Vue and PHP templates keep their packages' own tag closing).
 *
 * The code toolbar (DocumentEditor's "toolbar-group-code") is a plain group of shared toolbar buttons: an action
 * that belongs to a code file - a Run button, say - is one more button there.
 */
import { EditorSelection, EditorState, Prec } from '@codemirror/state';
import { EditorView, ViewPlugin, keymap, tooltips } from '@codemirror/view';
import { indentUnit, syntaxHighlighting } from '@codemirror/language';
import { indentLess, indentMore } from '@codemirror/commands';
import { tagHighlighter, tags as t } from '@lezer/highlight';
import {
  acceptCompletion, autocompletion, closeCompletion, completeAnyWord, completionStatus, currentCompletions, moveCompletionSelection, selectedCompletionIndex, startCompletion,
} from '@codemirror/autocomplete';
import { placeCaretPopup } from '../../../../utils/caretPopup.js';

/** The class of the completion popup (styled in src/index.css; the tests find it by this). */
export const COMPLETION_CLASS = 'sc-completion';

// The parse tree's tags as the theme's syntax classes (the ones highlight.js gives the preview's code).
const highlighter = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self], class: 'hljs-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.inserted], class: 'hljs-string' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color, t.escape], class: 'hljs-number' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'hljs-comment' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.className, t.heading, t.labelName], class: 'hljs-title' },
  { tag: [t.propertyName, t.attributeName, t.tagName, t.definition(t.propertyName)], class: 'hljs-attr' },
  { tag: [t.typeName, t.namespace, t.standard(t.variableName), t.standard(t.tagName), t.macroName], class: 'hljs-built_in' },
  { tag: [t.special(t.variableName), t.constant(t.variableName), t.deleted, t.attributeValue], class: 'hljs-variable' },
  { tag: [t.meta, t.processingInstruction, t.documentMeta, t.annotation], class: 'hljs-meta' },
]);
const highlighting = syntaxHighlighting(highlighter);

// The languages whose loader is this module's own instead of the registry's: the same grammars, set up so that
// the editor never types for the user where the package lets us say so (no tag is closed on its own in HTML and
// XML), and JavaScript / TypeScript get the scope-aware completion of names (localCompletionSource), which the
// package leaves to its user.
const OWN_LOADERS = {
  JavaScript: () => import('@codemirror/lang-javascript').then((m) => [m.javascript(), m.javascriptLanguage.data.of({ autocomplete: m.localCompletionSource })]),
  JSX: () => import('@codemirror/lang-javascript').then((m) => [m.javascript({ jsx: true }), m.jsxLanguage.data.of({ autocomplete: m.localCompletionSource })]),
  TypeScript: () => import('@codemirror/lang-javascript').then((m) => [m.javascript({ typescript: true }), m.typescriptLanguage.data.of({ autocomplete: m.localCompletionSource })]),
  TSX: () => import('@codemirror/lang-javascript').then((m) => [m.javascript({ jsx: true, typescript: true }), m.tsxLanguage.data.of({ autocomplete: m.localCompletionSource })]),
  HTML: () => import('@codemirror/lang-html').then((m) => m.html({ autoCloseTags: false })),
  XML: () => import('@codemirror/lang-xml').then((m) => m.xml({ autoCloseTags: false })),
};

/**
 * What the completion popup can offer for a loaded language, read from the language itself (its languageData):
 *   'language'  the language package has completion SOURCES of its own (JavaScript: the names in scope, keywords
 *               and snippets; CSS / SCSS / Less: properties, values, pseudo-classes; HTML / Vue / PHP: tags and
 *               attributes; Python: the names of the file's scopes, keywords, builtins; SQL and its dialects:
 *               keywords and types; Go, Jinja, Liquid, Angular, Markdown ...);
 *   'keywords'  it carries a keyword LIST (many of the stream modes: shell, C-like languages, ...): those words,
 *               and the words of the file;
 *   'words'     neither: the words of the file.
 */
export function completionLevelOf(extension) {
  if (!extension || (Array.isArray(extension) && !extension.length)) return 'words';
  let sources = [];
  try { sources = EditorState.create({ doc: '', extensions: extension }).languageDataAt('autocomplete', 0); } catch { sources = []; }
  if (sources.some((source) => typeof source === 'function')) return 'language';
  return sources.length ? 'keywords' : 'words';
}

const loaded = new Map();   // registry name -> Promise<{ extension, completion }>
/**
 * The grammar of a language (src/utils/codeLanguages.js: its registry description; null: none), loaded once.
 * Resolves to { extension, completion } - [] and 'words' for plain text or when the chunk cannot be loaded.
 */
export function loadLanguage(description) {
  if (!description) return Promise.resolve({ extension: [], completion: 'words' });
  const name = description.name;
  if (!loaded.has(name)) {
    const load = OWN_LOADERS[name] ? OWN_LOADERS[name]() : description.load();
    loaded.set(name, load.then((extension) => ({ extension, completion: completionLevelOf(extension) })).catch((error) => {
      loaded.delete(name);
      console.error(`[Editor] the ${name} grammar could not be loaded:`, error);
      return { extension: [], completion: 'words' };
    }));
  }
  return loaded.get(name);
}

/** The indentation unit a text uses: a tab when its first indented line starts with one, else that line's spaces (2 to 8); `fallback` when nothing is indented. */
export function detectIndentUnit(text, fallback = '  ') {
  const sample = String(text || '').slice(0, 20000);
  const match = /^(\t+|[ ]{2,8})\S/m.exec(sample);
  if (!match) return fallback;
  return match[1][0] === '\t' ? '\t' : match[1];
}

// --- the popup's place: the app's caret-popup placement, not CodeMirror's own ---------------------------------
// CodeMirror writes the tooltip's left / top itself (inline, on its own schedule). The stylesheet takes the
// position from three custom properties instead (.sc-completion in src/index.css: left / top / max-height with
// !important, which an inline declaration cannot override), and this plugin sets them from placeCaretPopup -
// below the caret's line, above it near the bottom of the window, inside the window's margin, its height capped
// with the list scrolling inside. Until the first placement the popup is off screen (the properties' fallback).
const popupOf = (view) => view.dom.ownerDocument.querySelector(`.${COMPLETION_CLASS}`);
const completionPlacement = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.place = () => { if (completionStatus(this.view.state) !== null) this.schedule(); };
    this.window = view.dom.ownerDocument.defaultView;
    this.window?.addEventListener('resize', this.place);
    view.scrollDOM.addEventListener('scroll', this.place, { passive: true });
    this.observer = null;
    this.observed = null;
  }
  update() { if (completionStatus(this.view.state) !== null) this.schedule(); else this.unobserve(); }
  unobserve() { if (this.observer) { this.observer.disconnect(); this.observer = null; this.observed = null; } }
  schedule() {
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const popup = popupOf(view);
        if (!popup) return null;
        const list = popup.querySelector('ul');
        // the list changes size as it is filtered: placed again whenever it does
        if (this.observed !== popup && typeof ResizeObserver === 'function') {
          this.unobserve();
          this.observer = new ResizeObserver(() => this.place());
          this.observer.observe(popup);
          if (list) this.observer.observe(list);
          this.observed = popup;
        }
        const caret = view.coordsAtPos(view.state.selection.main.head);
        if (!caret) return null;
        const win = view.dom.ownerDocument.defaultView;
        // the popup's natural size: its list at its full height (up to the list's own max-height)
        const listCap = list ? parseFloat(win.getComputedStyle(list).maxHeight) || Infinity : 0;
        const natural = list ? popup.offsetHeight - list.clientHeight + Math.min(list.scrollHeight, listCap) : popup.offsetHeight;
        return { popup, place: placeCaretPopup({ caret, popup: { width: popup.offsetWidth, height: natural }, viewport: { width: win.innerWidth, height: win.innerHeight } }) };
      },
      write: (measured) => {
        if (!measured) return;
        const { popup, place } = measured;
        popup.style.setProperty('--sc-completion-left', `${place.left}px`);
        popup.style.setProperty('--sc-completion-top', `${place.top}px`);
        popup.style.setProperty('--sc-completion-max-height', `${place.maxHeight}px`);
        popup.dataset.placement = place.placement;
      },
    });
  }
  destroy() {
    this.unobserve();
    this.window?.removeEventListener('resize', this.place);
    this.view.scrollDOM.removeEventListener('scroll', this.place);
  }
});

/**
 * The completion extension.
 * @param {object} options
 * @param {'tab'|'enter'} options.acceptWith   the key that takes the highlighted entry
 * @param {boolean} options.words              offer the words of the file (the fallback source)
 * @param {Function[]|null} [options.override] the only sources to ask (null: the language's own, and `words`)
 */
export function completionExtension({ acceptWith = 'tab', words = true, override = null } = {}) {
  const accept = acceptWith === 'enter' ? 'Enter' : 'Tab';
  return [
    autocompletion({
      defaultKeymap: false,
      activateOnTyping: true,
      activateOnTypingDelay: 120,   // (debounced: the sources are asked when the typing pauses)
      maxRenderedOptions: 60,
      icons: false,
      tooltipClass: () => COMPLETION_CLASS,
      ...(override ? { override } : {}),
    }),
    words && !override ? EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]) : [],
    // (in <body>, position fixed: above every pane, never clipped by the editor's own overflow)
    tooltips({ position: 'fixed', parent: typeof document !== 'undefined' ? document.body : undefined }),
    completionPlacement,
    Prec.highest(keymap.of([
      { key: 'Ctrl-Space', run: startCompletion },
      { key: 'Mod-Space', run: startCompletion },
      { key: 'Escape', run: closeCompletion },
      { key: 'ArrowDown', run: moveCompletionSelection(true) },
      { key: 'ArrowUp', run: moveCompletionSelection(false) },
      { key: 'PageDown', run: moveCompletionSelection(true, 'page') },
      { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
      { key: accept, run: acceptCompletion },
    ])),
  ];
}

/** Tab: the selected lines one unit in; with no selection, the file's indentation unit at the caret (spaces to the next stop, or a tab). */
function tabKey(view) {
  const { state } = view;
  if (state.readOnly) return false;
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
  const unit = state.facet(indentUnit);
  view.dispatch(state.changeByRange((range) => {
    let insert = unit;
    if (unit[0] !== '\t') { const line = state.doc.lineAt(range.head); insert = ' '.repeat(unit.length - ((range.head - line.from) % unit.length)); }
    return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) };
  }), { userEvent: 'input', scrollIntoView: true });
  return true;
}
/** Tab / Shift+Tab indent in a code file; Escape, then Tab, leaves the editor (CodeMirror's tab-focus mode). */
const indentKeys = keymap.of([
  { key: 'Tab', run: tabKey, shift: indentLess },
  { key: 'Escape', run: (view) => { view.setTabFocusMode(2000); return false; } },
]);

/**
 * The extensions of code mode for one file.
 * @param {object} options
 * @param {{ extension, completion }} options.language   loadLanguage()'s answer
 * @param {string|null} options.languageId   the registry name ('Python', 'YAML', ...; null: plain text)
 * @param {string} options.text            the file's text (its indentation unit is read from it)
 * @param {{ acceptWith: 'tab'|'enter' } | null} options.completion   null: completion off
 */
export function codeExtensions({ language = null, languageId = null, text = '', completion = null } = {}) {
  const grammar = language ? language.extension : [];
  const level = language ? language.completion : 'words';
  return [
    grammar,
    highlighting,
    indentUnit.of(detectIndentUnit(text, languageId === 'Python' ? '    ' : '  ')),
    EditorState.tabSize.of(4),
    // (a language with completion sources of its own answers alone; every other also offers the words of the file)
    completion ? completionExtension({ acceptWith: completion.acceptWith, words: level !== 'language' }) : [],
    indentKeys,
    EditorView.contentAttributes.of({
      'data-language': languageId ? languageId.toLowerCase().replace(/[^a-z0-9+#]+/g, '-') : 'plain',
      'data-completion': completion ? level : 'off',
    }),
  ];
}

/**
 * Markdown with the optional "words" completion (Settings > Editor, off by default): the popup and its keys,
 * nothing else. It stands down wherever the editor's own menus open - a "/" command being typed, a "[[doc:"
 * link - so the two never show together.
 */
export function markdownWordsExtension({ acceptWith = 'tab' } = {}) {
  const words = (context) => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    if (/(?:^|\s)\/\w*$/.test(before) || before.includes('[[doc:') || before.includes('[[file:')) return null;
    return completeAnyWord(context);
  };
  return completionExtension({ acceptWith, override: [words] });
}

/** What the completion of an editor state is doing (the tests read it): { status, options, selected }. */
export function completionSnapshot(state) {
  return { status: completionStatus(state), options: currentCompletions(state).map((c) => c.label), selected: selectedCompletionIndex(state) };
}
