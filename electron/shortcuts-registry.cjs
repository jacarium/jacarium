// GENERATED from src/shortcuts/registry.js by scripts/sync-shortcuts-registry.mjs - do not edit.
// The main process's copy of the keyboard shortcut registry (electron/shortcuts.cjs).
/**
 * The keyboard shortcut registry: every action a chord can trigger, its
 * default chord per platform, where it applies and who fires it. Nothing
 * else in the app hard-codes a chord: the renderer's handlers subscribe
 * by action id (src/shortcuts/useShortcut.js), the desktop menu takes its
 * accelerators from here (electron/shortcuts.cjs), the Settings >
 * Shortcuts tab edits the overrides (src/shortcuts/store.js) and the
 * tooltips ask for the current label.
 *
 * This file is plain ESM with no imports. The main process cannot import
 * it, so electron/shortcuts-registry.cjs is GENERATED from it
 * (scripts/sync-shortcuts-registry.mjs; tests/shortcuts-registry.test.mjs
 * fails when the two drift). Keep it dependency-free and top-level
 * `export const` / `export function` only.
 *
 * A chord is a string of '+'-joined tokens: the modifiers in the order
 * Mod, Ctrl, Alt, Shift (Mod is Command on a Mac and Control elsewhere;
 * Ctrl is the Control key on a Mac only; Meta is the Super/Windows key,
 * never bindable) then one key token: the physical key by KeyboardEvent
 * code (KeyA..KeyZ, Digit0..Digit9, F1..F12, Comma, Period, Slash, Minus,
 * Equal, BracketLeft, BracketRight, Semicolon, Quote, Backquote, Backslash)
 * or, for the keys that mean the same on every layout, the key name
 * (Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp...). Matching is
 * by code, so a binding follows the physical key across layouts; labels
 * show the layout's character for that key (formatChord with a
 * KeyboardLayoutMap).
 *
 * Scopes, innermost first: 'editor' (the document editor's surface has
 * focus), 'terminal' (a terminal of the Run panel has focus),
 * 'workflow-canvas' (the workflow page, focus not in a field),
 * 'page:documents' / 'page:search' (that page is shown), 'global'.
 *
 * While a terminal has the focus the keys belong to the program in it
 * (Ctrl+K, Ctrl+R, Ctrl+S ... are the shell's): only the 'terminal'
 * actions, the actions marked `inTerminal` and - on a Mac, where the
 * shell never sees Command - the Command chords are dispatched there
 * (allowedInTerminal below; src/shortcuts/useShortcut.js applies it).
 *
 * Owner: 'renderer' - a window keydown handler fires it; 'menu' - the
 * desktop application menu's accelerator fires it (the renderer handles it
 * only in a browser, where there is no menu); an action with a `role` is a
 * fixed Electron menu role (Reload, Full screen): never rebindable, listed
 * so its chord counts as taken. `desktopOnly` marks the menu actions that
 * have no counterpart in a browser at all (Settings, Toggle sidebar, zoom,
 * the roles): a browser neither lists them nor counts their chords.
 * `runHost` marks the desktop-only actions of the Run panel and its terminals: a browser has them too when its
 * server runs code for it (src/transport/hostBridge.js) - setWebRunHost(true), said once at startup.
 */
const SCHEMA_VERSION = 1;
const STORAGE_KEY = 'jacarium.shortcuts';

const GROUPS = [
  { id: 'app', label: 'App' },
  { id: 'pages', label: 'Pages' },
  { id: 'editor', label: 'Editor' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'jql', label: 'JQL' },
  { id: 'panels', label: 'Panels' },
  { id: 'reading', label: 'Reading' },
  { id: 'terminal', label: 'Terminal' },
];

const SCOPES = {
  global: 'Everywhere',
  editor: 'When the document editor has focus',
  'workflow-canvas': 'On the workflow canvas',
  'page:documents': 'On the Documents page',
  'page:search': 'On the JQL Search page',
  terminal: 'When a terminal has focus',
};

const SCOPE_PRIORITY = { editor: 0, terminal: 0, 'workflow-canvas': 1, 'page:documents': 2, 'page:search': 2, global: 3 };

const PAGES = [
  ['documents', 'Documents'], ['calendars', 'Calendars'], ['kanban', 'Kanban'], ['tasks', 'Tasks'],
  ['workflow', 'Workflow Builder'], ['diagnostics', 'Diagnostics'], ['search', 'JQL Search'], ['tools', 'Tools'],
];

const same = (chord) => ({ mac: chord, other: chord });

const ACTIONS = [
  // --- App ---
  { id: 'app.palette', label: 'Command palette', group: 'app', scope: 'global', owner: 'renderer', defaults: same('Mod+KeyK') },
  { id: 'app.findInFiles', label: 'Find in files', group: 'app', scope: 'page:documents', owner: 'renderer', defaults: same('Mod+Shift+KeyF') },
  // the Run panel under the Documents page's content (desktop only). Control+` as in editors: on a Mac that is the
  // Control key (Command+` cycles the app's windows there), elsewhere Mod is Control
  { id: 'app.runPanel', label: 'Show / hide the Run panel', group: 'app', scope: 'page:documents', owner: 'renderer', desktopOnly: true, inTerminal: true, defaults: { mac: 'Ctrl+Backquote', other: 'Mod+Backquote' }, runHost: true },
  { id: 'app.settings', label: 'Open Settings', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, defaults: same('Mod+Comma') },
  { id: 'app.toggleSidebar', label: 'Toggle sidebar', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, defaults: same('Mod+KeyB') },
  { id: 'app.zoomIn', label: 'Zoom in', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, defaults: same('Mod+Equal'), aliases: same(['Mod+Shift+Equal']) },
  { id: 'app.zoomOut', label: 'Zoom out', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, defaults: same('Mod+Minus') },
  { id: 'app.zoomReset', label: 'Actual size', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, defaults: same('Mod+Digit0') },
  { id: 'app.reload', label: 'Reload', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, role: 'reload', rebindable: false, defaults: same('Mod+KeyR') },
  { id: 'app.forceReload', label: 'Force reload', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, role: 'forceReload', rebindable: false, defaults: same('Mod+Shift+KeyR') },
  { id: 'app.fullscreen', label: 'Full screen', group: 'app', scope: 'global', owner: 'menu', desktopOnly: true, role: 'togglefullscreen', rebindable: false, defaults: { mac: 'Mod+Ctrl+KeyF', other: 'F11' } },
  // --- Pages (unassigned by default: the former Ctrl/Cmd+Shift+<letter> chords collided with copy in Linux terminals) ---
  ...PAGES.map(([page, label]) => ({ id: `page.${page}`, label: `Open ${label}`, group: 'pages', scope: 'global', owner: 'menu', page, defaults: same(null) })),
  // --- Editor ---
  { id: 'editor.save', label: 'Save', group: 'editor', scope: 'page:documents', owner: 'renderer', defaults: same('Mod+KeyS') },
  { id: 'editor.saveAll', label: 'Save all', group: 'editor', scope: 'page:documents', owner: 'renderer', defaults: same('Mod+Alt+KeyS') },
  // run the active file of the Files section with its interpreter (the desktop app, or a server that runs code for the browser: a browser itself runs nothing).
  // F5 is what editors use and is free in the app; Mod+Alt+R is the chord for keyboards whose F keys are media keys
  { id: 'editor.runFile', label: 'Run file', group: 'editor', scope: 'page:documents', owner: 'renderer', desktopOnly: true, defaults: same('Mod+Alt+KeyR'), aliases: same(['F5']), runHost: true },
  // run the fenced code block the caret is in, in a Markdown document (the desktop app, and a browser on a server with Files on; it is asked about first
  // when the document's trust says so). Mod+Alt+Enter: free of the OS lists and of the editor's own keys
  { id: 'editor.runBlock', label: 'Run the code block at the caret', group: 'editor', scope: 'editor', owner: 'renderer', desktopOnly: true, defaults: same('Mod+Alt+Enter'), runHost: true },
  { id: 'editor.find', label: 'Find in document', group: 'editor', scope: 'editor', owner: 'renderer', defaults: same('Mod+KeyF') },
  { id: 'editor.replace', label: 'Find and replace', group: 'editor', scope: 'editor', owner: 'renderer', defaults: same(null) },
  { id: 'editor.bold', label: 'Bold', group: 'editor', scope: 'editor', owner: 'renderer', defaults: same(null) },
  { id: 'editor.italic', label: 'Italic', group: 'editor', scope: 'editor', owner: 'renderer', defaults: same('Mod+KeyI') },
  { id: 'editor.insertLink', label: 'Insert link', group: 'editor', scope: 'editor', owner: 'renderer', defaults: same(null) },
  { id: 'editor.indent', label: 'Indent list item', group: 'editor', scope: 'editor', owner: 'renderer', rebindable: false, defaults: same('Tab') },
  { id: 'editor.outdent', label: 'Outdent list item', group: 'editor', scope: 'editor', owner: 'renderer', rebindable: false, defaults: same('Shift+Tab') },
  // (in the preview of a long document: the whole document, though only the pages near the view are in the DOM - the preview's own key handler asks for it)
  { id: 'editor.previewSelectAll', label: 'Select all in the preview', group: 'editor', scope: 'editor', owner: 'renderer', rebindable: false, defaults: same('Mod+KeyA') },
  // --- Workflow canvas ---
  { id: 'workflow.undo', label: 'Undo', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', defaults: same('Mod+KeyZ') },
  { id: 'workflow.redo', label: 'Redo', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', defaults: same('Mod+Shift+KeyZ'), aliases: { mac: [], other: ['Mod+KeyY'] } },
  { id: 'workflow.fit', label: 'Fit workflow into view', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', plainKeys: true, defaults: same('KeyF'), aliases: same(['Shift+Digit1']) },
  { id: 'workflow.quickAdd', label: 'Quick-add a node at the pointer', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', plainKeys: true, defaults: same('Tab') },
  { id: 'workflow.copyNodes', label: 'Copy selected nodes', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', defaults: same('Mod+KeyC') },
  { id: 'workflow.pasteNodes', label: 'Paste nodes', group: 'workflow', scope: 'workflow-canvas', owner: 'renderer', defaults: same('Mod+KeyV') },
  // --- JQL Search ---
  { id: 'jql.openInJira', label: 'Open the query in Jira', group: 'jql', scope: 'page:search', owner: 'renderer', defaults: same('Mod+Enter') },
  // --- Panels (unassigned by default): a rail click as a key - the panel opens on its remembered side, or closes ---
  { id: 'panel.aiChat', label: 'Open AI Chat', group: 'panels', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'panel.quickNotes', label: 'Open Quick Notes', group: 'panels', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'panel.teamChat', label: 'Open Team Chat', group: 'panels', scope: 'global', owner: 'renderer', defaults: same(null) },
  // --- Reading aids (Settings > Accessibility): toggles for the Documents page. Zen mode has a chord (Mod+Shift+E is
  // free of the browser, the OS and the registry); the others are unassigned until a reader binds the ones they use ---
  { id: 'reading.zen', label: 'Zen mode', group: 'reading', scope: 'global', owner: 'renderer', defaults: same('Mod+Shift+KeyE') },
  { id: 'reading.ruler', label: 'Reading ruler', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.highContrast', label: 'High contrast', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.greyscale', label: 'Greyscale', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.hideImages', label: 'Hide images', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.highlightLinks', label: 'Highlighted links', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.reduceMotion', label: 'Reduce motion', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  // zen's edge pull-outs: the sidebar (left) and the panels (right). Mod+Alt+[ and ] are free of the OS lists, of the
  // browsers (Mod+Shift+[ ] switch browser tabs in web mode) and of CodeMirror (Mod+[ ] indent); Mod+Shift+Arrow
  // chords select text in every field, so they are not defaults - a reader may still bind them, with that caveat
  { id: 'reading.showSidebar', label: 'Show sidebar / sections', group: 'reading', scope: 'global', owner: 'renderer', defaults: same('Mod+Alt+BracketLeft') },
  { id: 'reading.showPanels', label: 'Show navigation (pages and panels)', group: 'reading', scope: 'global', owner: 'renderer', defaults: same('Mod+Alt+BracketRight') },
  // text size, everywhere; unassigned: Mod+Equal / Mod+Minus / Mod+Digit0 belong to the desktop's zoom
  { id: 'reading.textLarger', label: 'Increase document text size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.textSmaller', label: 'Decrease document text size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.textReset', label: 'Reset document text size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.interfaceLarger', label: 'Increase interface size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.interfaceSmaller', label: 'Decrease interface size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.interfaceReset', label: 'Reset interface size', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  // the accessibility profiles (Settings > Accessibility), unassigned
  { id: 'reading.profileNext', label: 'Next accessibility profile', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
  { id: 'reading.profilePrev', label: 'Previous accessibility profile', group: 'reading', scope: 'global', owner: 'renderer', defaults: same(null) },
];

/** Former action ids: a stored override under one of these is kept under the new id. */
// (the terminal's actions are appended to ACTIONS just below, so the lists above keep their order)
const RENAMED_ACTIONS = { 'panel.aiChatRight': 'panel.aiChat', 'panel.quickNotesRight': 'panel.quickNotes', 'panel.teamChatRight': 'panel.teamChat' };

// --- Terminal (the Run panel's Terminal tab: the desktop app, and a browser on a server that runs code) ---
// On a Mac, Command+C / V are the system's and reach the terminal through the Edit menu. Elsewhere Control+C is
// the program's interrupt, so copy and paste are Control+Shift+C / V, as terminals have them.
ACTIONS.push(
  { id: 'terminal.new', label: 'New terminal', group: 'terminal', scope: 'page:documents', owner: 'renderer', desktopOnly: true, inTerminal: true, defaults: { mac: 'Ctrl+Shift+Backquote', other: 'Mod+Shift+Backquote' }, runHost: true },
  { id: 'terminal.copy', label: 'Copy the selection', group: 'terminal', scope: 'terminal', owner: 'renderer', desktopOnly: true, defaults: { mac: null, other: 'Mod+Shift+KeyC' }, runHost: true },
  { id: 'terminal.paste', label: 'Paste', group: 'terminal', scope: 'terminal', owner: 'renderer', desktopOnly: true, defaults: { mac: null, other: 'Mod+Shift+KeyV' }, runHost: true },
);

const BY_ID = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

/** The action with this id, or null. */
function actionById(id) {
  return BY_ID[id] || null;
}

/** 'mac' | 'other' - the defaults column for an OS ('mac' | 'linux' | 'win'). */
function platformOf(os) {
  return os === 'mac' ? 'mac' : 'other';
}

/** The action's default chord on a platform (null = unassigned). */
function defaultChord(action, platform) {
  return action.defaults ? action.defaults[platform] ?? null : null;
}

/** The fixed extra chords an action also answers to (Redo's Ctrl+Y, Fit's Shift+1, Zoom in's Shift+=). */
function aliasesOf(action, platform) {
  return (action.aliases && action.aliases[platform]) || [];
}

function isRebindable(action) {
  return action.rebindable !== false && !action.role;
}

/* ------------------------------------------------------------------ */
/* Chords                                                              */
/* ------------------------------------------------------------------ */

const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'];
const CODE_KEYS = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Comma|Period|Slash|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Backquote|Backslash|IntlBackslash)$/;
const NAMED_KEYS = /^(Enter|Tab|Escape|Backspace|Delete|Space|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Insert)$/;

/** { mods: string[] (in canonical order), key } or null for a malformed chord. */
function parseChord(chord) {
  if (typeof chord !== 'string' || !chord) return null;
  const parts = chord.split('+');
  const key = parts.pop();
  if (!CODE_KEYS.test(key) && !NAMED_KEYS.test(key)) return null;
  const mods = [];
  for (const p of parts) {
    if (!MODIFIERS.includes(p) || mods.includes(p)) return null;
    mods.push(p);
  }
  const ordered = MODIFIERS.filter((m) => mods.includes(m));
  if (ordered.join() !== mods.join()) return null;
  return { mods: ordered, key };
}

function isChord(chord) {
  return parseChord(chord) !== null;
}

/** The chord a keydown event spells on a platform ('mac' | 'other'), or null for a lone modifier / unknown key. */
function chordFromEvent(e, platform) {
  const mods = [];
  if (platform === 'mac') {
    if (e.metaKey) mods.push('Mod');
    if (e.ctrlKey) mods.push('Ctrl');
  } else {
    if (e.ctrlKey) mods.push('Mod');
    if (e.metaKey) mods.push('Meta');
  }
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  const key = keyTokenOf(e);
  if (!key) return null;
  return [...MODIFIERS.filter((m) => mods.includes(m)), key].join('+');
}

function keyTokenOf(e) {
  const code = e.code || '';
  const key = e.key || '';
  if (/^(Control|Shift|Alt|Meta|OS|AltGraph|CapsLock|Fn|Dead|Unidentified)$/.test(key) || /^(Control|Shift|Alt|Meta|OS)(Left|Right)$/.test(code)) return null;
  if (code === 'NumpadEnter') return 'Enter';
  if (CODE_KEYS.test(code)) return code;
  if (key === ' ' || code === 'Space') return 'Space';
  if (NAMED_KEYS.test(key)) return key;
  if (NAMED_KEYS.test(code)) return code;
  // a key the code does not name (a browser without KeyboardEvent.code): a single character
  if (key.length === 1 && /[a-z]/i.test(key)) return `Key${key.toUpperCase()}`;
  if (key.length === 1 && /[0-9]/.test(key)) return `Digit${key}`;
  return null;
}

/** Does this keydown spell exactly this chord? */
function matchesChord(e, chord, platform) {
  return !!chord && chordFromEvent(e, platform) === chord;
}

/** Does the event carry Command (Mac) / Control (elsewhere) or Control on a Mac - a chord modifier, not plain typing? */
function hasChordModifier(e) {
  return !!(e.metaKey || e.ctrlKey);
}

/** Any modifier at all (Shift and Alt included)? */
function hasAnyModifier(e) {
  return !!(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey);
}

/** Does the event carry the platform's main modifier (Command on a Mac, Control elsewhere) - and only that one? */
function hasMod(e, mac) {
  return mac ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey;
}

/* ------------------------------------------------------------------ */
/* Labels                                                              */
/* ------------------------------------------------------------------ */

const MAC_MODS = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' };
const MAC_ORDER = ['Ctrl', 'Alt', 'Shift', 'Mod'];
const OTHER_MODS = { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Super' };
const OTHER_ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'];
const MAC_NAMED = { Enter: '↩', Tab: '⇥', Escape: '⎋', Backspace: '⌫', Delete: '⌦', Space: '␣', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟' };
const OTHER_NAMED = { Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PgUp', PageDown: 'PgDn' };
const PUNCT = { Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', IntlBackslash: '\\' };

/**
 * The character a key token shows: the layout's character for a letter or
 * punctuation key when a KeyboardLayoutMap is given (AZERTY shows A for
 * KeyQ), the US character otherwise; digits always show their digit.
 */
function keyLabel(token, { mac = false, layout = null } = {}) {
  if (!token) return '';
  if (/^Key[A-Z]$/.test(token)) {
    const fromLayout = layout && typeof layout.get === 'function' ? layout.get(token) : null;
    return (fromLayout && fromLayout.length === 1 ? fromLayout : token.slice(3)).toUpperCase();
  }
  if (/^Digit[0-9]$/.test(token)) return token.slice(5);
  if (PUNCT[token]) {
    const fromLayout = layout && typeof layout.get === 'function' ? layout.get(token) : null;
    return fromLayout && fromLayout.length === 1 ? fromLayout : PUNCT[token];
  }
  if (mac && MAC_NAMED[token]) return MAC_NAMED[token];
  if (!mac && OTHER_NAMED[token]) return OTHER_NAMED[token];
  return token;
}

/** The chord as the user sees it: "⌃⌥⇧⌘K" on a Mac, "Ctrl+Alt+Shift+K" elsewhere; '' for null. */
function formatChord(chord, { mac = false, layout = null } = {}) {
  const parsed = parseChord(chord);
  if (!parsed) return '';
  const key = keyLabel(parsed.key, { mac, layout });
  if (mac) return MAC_ORDER.filter((m) => parsed.mods.includes(m)).map((m) => MAC_MODS[m]).join('') + key;
  return [...OTHER_ORDER.filter((m) => parsed.mods.includes(m)).map((m) => OTHER_MODS[m]), key].join('+');
}

/** "Mod+B" / "Shift+Tab" / "Mod+Alt+1" (the older platform-free spelling) as a canonical chord. */
function legacyToChord(spelling) {
  const parts = String(spelling).split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const last = parts[parts.length - 1];
  const key = /^[a-z]$/i.test(last) ? `Key${last.toUpperCase()}` : /^[0-9]$/.test(last) ? `Digit${last}` : last;
  const mods = MODIFIERS.filter((m) => parts.slice(0, -1).includes(m));
  return [...mods, key].join('+');
}

/** The Electron accelerator for a chord ("CommandOrControl+Shift+F"), or null. */
function toAccelerator(chord) {
  const parsed = parseChord(chord);
  if (!parsed) return null;
  const mods = parsed.mods.map((m) => ({ Mod: 'CommandOrControl', Ctrl: 'Control', Alt: 'Alt', Shift: 'Shift', Meta: 'Super' }[m]));
  const key = parsed.key;
  const name = /^Key[A-Z]$/.test(key) ? key.slice(3) : /^Digit[0-9]$/.test(key) ? key.slice(5) : PUNCT[key] ? PUNCT[key] : { Enter: 'Return', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }[key] || key;
  return [...mods, name].join('+');
}

/* ------------------------------------------------------------------ */
/* Bindings                                                            */
/* ------------------------------------------------------------------ */

/** { actionId: chord | null } for a platform: the overrides over the defaults. */
function resolveBindings(overrides, platform) {
  const out = {};
  for (const action of ACTIONS) {
    const own = overrides && Object.prototype.hasOwnProperty.call(overrides, action.id) && isRebindable(action) ? overrides[action.id] : undefined;
    out[action.id] = own === undefined ? defaultChord(action, platform) : own;
  }
  return out;
}

let webRunHost = false;
/** A browser whose server provides the Run panel (main.jsx, with the server's bridge): its actions exist there too. */
function setWebRunHost(value) { webRunHost = value === true; }
/** Is this action absent from this build? (A browser has no menu, and - without a server that runs code - no Run panel.) */
const absentIn = (action, build) => build === 'web' && !!action.desktopOnly && !(action.runHost && webRunHost);

/** The actions that exist in this build (a browser has no menu: no Settings / Toggle sidebar / zoom / roles). */
function actionsForBuild(build) {
  return ACTIONS.filter((a) => !absentIn(a, build));
}

/** The actions a chord fires on this platform (bindings and fixed aliases), innermost scope first. */
function actionsForChord(chord, bindings, platform) {
  return ACTIONS.filter((a) => bindings[a.id] === chord || aliasesOf(a, platform).includes(chord))
    .sort((a, b) => SCOPE_PRIORITY[a.scope] - SCOPE_PRIORITY[b.scope]);
}

function scopePriority(scope) {
  return SCOPE_PRIORITY[scope] ?? 99;
}

/** Can two actions be reached from the same keystroke? (The editor lives on the Documents page.) */
function scopesOverlap(a, b) {
  if (a === b || a === 'global' || b === 'global') return true;
  const pair = [a, b].sort().join('|');
  // (the editor and the Run panel's terminals live on the Documents page)
  return pair === 'editor|page:documents' || pair === 'page:documents|terminal';
}

/**
 * May this action fire while a terminal has the focus? Its own actions and the ones marked `inTerminal`
 * always; on a Mac also any chord with Command (the program in the terminal never receives those).
 */
function allowedInTerminal(action, chord, platform) {
  if (action.scope === 'terminal' || action.inTerminal === true) return true;
  return platform === 'mac' && /(^|\+)Mod(\+|$)/.test(String(chord || ''));
}

/**
 * Stored overrides, cleaned: only known rebindable actions, chords with a
 * valid spelling (null = explicitly unassigned); an override stored under a
 * former id (RENAMED_ACTIONS) moves to the current one. Returns the kept
 * overrides and the ids that were dropped.
 */
function normalizeOverrides(raw) {
  const overrides = {};
  const dropped = [];
  if (raw && typeof raw === 'object') {
    for (const [rawId, chord] of Object.entries(raw)) {
      const id = RENAMED_ACTIONS[rawId] || rawId;
      const action = actionById(id);
      if (!action || !isRebindable(action) || !(chord === null || isChord(chord))) { dropped.push(id); continue; }
      overrides[id] = chord;
    }
  }
  return { overrides, dropped };
}

/** Only the differences from the defaults are stored. */
function diffOverrides(bindings, platform) {
  const out = {};
  for (const action of ACTIONS) {
    if (!isRebindable(action)) continue;
    const chord = bindings[action.id] ?? null;
    if (chord !== defaultChord(action, platform)) out[action.id] = chord;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Validation: reserved chords and conflicts                           */
/* ------------------------------------------------------------------ */

// The OS or window manager takes these before any app sees them
const OS_RESERVED = {
  mac: ['Mod+KeyQ', 'Mod+KeyW', 'Mod+KeyH', 'Mod+KeyM', 'Mod+Tab', 'Mod+Space', 'Ctrl+Mod+KeyQ', 'Mod+Alt+Escape', 'Mod+Shift+KeyQ', 'Mod+Alt+KeyH'],
  linux: ['Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab', 'Mod+Alt+Delete', 'Mod+Alt+KeyT'],
  win: ['Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab', 'Mod+Alt+Delete', 'Mod+Shift+Escape'],
};
// A browser keeps these from the page (it never sees them, or cannot cancel them)
const BROWSER_RESERVED = ['Mod+KeyT', 'Mod+KeyW', 'Mod+KeyN', 'Mod+KeyL', 'Mod+Shift+KeyT', 'Mod+Shift+KeyN', 'Mod+Shift+KeyW', 'Mod+Shift+KeyK', 'Mod+Shift+KeyJ', 'Mod+Shift+KeyI', 'Mod+Shift+KeyC', 'Mod+Tab', 'Mod+Shift+Tab', 'F12', 'Mod+KeyQ'];
// Habits on Linux: copy/paste and tabs in terminals and GTK apps
const LINUX_HABITS = { 'Mod+Shift+KeyC': 'copy in Linux terminals', 'Mod+Shift+KeyV': 'paste in Linux terminals', 'Mod+Shift+KeyT': 'a new tab in terminals and GTK apps', 'Mod+Shift+KeyN': 'a new window in terminals and GTK apps', 'Mod+Shift+KeyW': 'close tab in terminals and GTK apps', 'Mod+Shift+KeyF': 'find in many GTK apps' };

/**
 * Can `chord` be bound to `actionId`? os: 'mac' | 'linux' | 'win';
 * build: 'desktop' | 'web'; bindings: the current resolved map.
 * Returns { ok, level: null | 'warn' | 'block' | 'conflict', message,
 * conflictId }: 'block' cannot be used, 'conflict' can replace the other
 * action's binding, 'warn' is allowed with the message shown.
 */
const terminalOnly = (a, b) => a.scope === 'terminal' && b.scope !== 'terminal' && b.inTerminal !== true;

function validateChord(chord, { actionId, os, build, bindings }) {
  const action = actionById(actionId);
  const platform = platformOf(os);
  const parsed = parseChord(chord);
  if (!action) return { ok: false, level: 'block', message: 'Unknown action.' };
  if (!parsed) return { ok: false, level: 'block', message: 'Not a usable key combination.' };
  if (!isRebindable(action)) return { ok: false, level: 'block', message: `${action.label} is fixed.` };
  if (parsed.mods.includes('Meta')) return { ok: false, level: 'block', message: `The ${os === 'win' ? 'Windows' : 'Super'} key belongs to the system.` };
  const hasMain = parsed.mods.includes('Mod') || parsed.mods.includes('Ctrl') || parsed.mods.includes('Alt');
  if (!hasMain && !/^F([1-9]|1[0-2])$/.test(parsed.key) && !action.plainKeys) {
    return { ok: false, level: 'block', message: `${formatChord(chord, { mac: os === 'mac' })} would type into text fields - add ${os === 'mac' ? '⌘, ⌥ or ⌃' : 'Ctrl or Alt'}.` };
  }
  if (OS_RESERVED[os]?.includes(chord)) return { ok: false, level: 'block', message: `${formatChord(chord, { mac: os === 'mac' })} belongs to ${os === 'mac' ? 'macOS' : os === 'win' ? 'Windows' : 'the desktop'}: the app never sees it.` };
  if (build === 'web' && BROWSER_RESERVED.includes(chord)) return { ok: false, level: 'block', message: `${formatChord(chord, { mac: os === 'mac' })} belongs to the browser (tabs, windows, developer tools): the page cannot take it.` };
  for (const other of ACTIONS) {
    if (other.id === action.id) continue;
    if (absentIn(other, build)) continue;   // no menu in a browser: those chords are free there
    const taken = bindings[other.id] === chord || aliasesOf(other, platform).includes(chord);
    if (!taken) continue;
    // a menu accelerator fires whatever has focus; a fixed role cannot move
    const menuWide = build === 'desktop' && other.owner === 'menu';
    if (!menuWide && !scopesOverlap(action.scope, other.scope)) continue;
    // a terminal's own action and an action that is never dispatched while a terminal has the focus cannot meet
    if (!menuWide && (terminalOnly(action, other) || terminalOnly(other, action))) continue;
    if (!isRebindable(other) || aliasesOf(other, platform).includes(chord)) {
      return { ok: false, level: 'block', message: `${formatChord(chord, { mac: os === 'mac' })} is ${other.label} and cannot be changed.`, conflictId: other.id };
    }
    return { ok: false, level: 'conflict', message: `${formatChord(chord, { mac: os === 'mac' })} is ${other.label}.`, conflictId: other.id };
  }
  if (os === 'linux' && LINUX_HABITS[chord] && chord !== defaultChord(action, platform)) {
    return { ok: true, level: 'warn', message: `${formatChord(chord, { mac: false })} is ${LINUX_HABITS[chord]} - a slip there would ${action.label.toLowerCase()} here.` };
  }
  return { ok: true, level: null, message: '' };
}

module.exports = { SCHEMA_VERSION, STORAGE_KEY, GROUPS, SCOPES, ACTIONS, RENAMED_ACTIONS, actionById, platformOf, defaultChord, aliasesOf, isRebindable, parseChord, isChord, chordFromEvent, matchesChord, hasChordModifier, hasAnyModifier, hasMod, keyLabel, formatChord, legacyToChord, toAccelerator, resolveBindings, setWebRunHost, actionsForBuild, actionsForChord, scopePriority, scopesOverlap, allowedInTerminal, normalizeOverrides, diffOverrides, validateChord };
