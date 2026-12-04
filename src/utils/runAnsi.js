/**
 * Terminal escape sequences in a program's output, as much as a read-only Output view needs - a small converter,
 * no dependency:
 *
 *   - SGR ("\x1b[31m"): the 8 colours and their bright variants (foreground and background), bold, dim, italic,
 *     underline, inverse and their resets become a STYLE - a short string of class names (run-ansi-*, in
 *     src/index.css) that map to the theme's tokens, so the colours follow the theme, high contrast and the
 *     colour-vision palettes. 256-colour and true-colour sequences are read (so their numbers never show as
 *     text) and mapped to the nearest of the 8 where that is obvious, else dropped: a theme cannot promise
 *     contrast for arbitrary colours.
 *   - every other escape sequence (cursor movement, erase, window title, hyperlinks) is removed;
 *   - "\r\n" is a line end; a lone "\r" returns to the start of the line, so a progress bar redraws its line
 *     instead of filling the view; a backspace removes the character before it.
 *
 * The parser is STATEFUL across chunks (a sequence, or a colour, may span two reads): createAnsiParser()
 * returns { write(text) -> ops }, where an op is { text, style } or { cr: true } (back to the line's start).
 * The text never becomes HTML: the view renders each op's text as a text node.
 */

const FG = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

/** The nearest of the 8 colours for a 256-colour index (the first 16 only: the rest has no safe answer). */
function from256(n) {
  if (n >= 0 && n <= 7) return { color: FG[n], bright: false };
  if (n >= 8 && n <= 15) return { color: FG[n - 8], bright: true };
  return null;
}

function styleOf(state) {
  const out = [];
  let fg = state.fg;
  let bg = state.bg;
  if (state.inverse) { const swap = fg; fg = bg || 'inverse'; bg = (swap || 'inverse').replace('bright-', ''); }
  if (fg) out.push(`run-ansi-fg-${fg}`);
  if (bg) out.push(`run-ansi-bg-${bg}`);
  if (state.bold) out.push('run-ansi-bold');
  if (state.dim) out.push('run-ansi-dim');
  if (state.italic) out.push('run-ansi-italic');
  if (state.underline) out.push('run-ansi-underline');
  return out.join(' ');
}

function applySgr(state, params) {
  const codes = params === '' ? [0] : params.split(/[;:]/).map((p) => (p === '' ? 0 : Number(p)));
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) { state.fg = ''; state.bg = ''; state.bold = false; state.dim = false; state.italic = false; state.underline = false; state.inverse = false; }
    else if (c === 1) state.bold = true;
    else if (c === 2) state.dim = true;
    else if (c === 3) state.italic = true;
    else if (c === 4) state.underline = true;
    else if (c === 7) state.inverse = true;
    else if (c === 22) { state.bold = false; state.dim = false; }
    else if (c === 23) state.italic = false;
    else if (c === 24) state.underline = false;
    else if (c === 27) state.inverse = false;
    else if (c >= 30 && c <= 37) state.fg = FG[c - 30];
    else if (c === 39) state.fg = '';
    else if (c >= 40 && c <= 47) state.bg = FG[c - 40];
    else if (c === 49) state.bg = '';
    else if (c >= 90 && c <= 97) state.fg = `bright-${FG[c - 90]}`;
    else if (c >= 100 && c <= 107) state.bg = FG[c - 100];
    else if (c === 38 || c === 48) {
      // 38;5;n (256 colours) or 38;2;r;g;b (true colour): consumed whole
      const mode = codes[i + 1];
      if (mode === 5) {
        const mapped = from256(codes[i + 2]);
        if (c === 38) state.fg = mapped ? `${mapped.bright ? 'bright-' : ''}${mapped.color}` : '';
        else state.bg = mapped ? mapped.color : '';
        i += 2;
      } else if (mode === 2) { if (c === 38) state.fg = ''; else state.bg = ''; i += 4; }
    }
  }
}

// one escape sequence at the start of a string: CSI (ESC [ params final), OSC (ESC ] ... BEL or ESC \), or a
// two-character one (ESC then one byte)
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
// (built from ESC / BEL so that no control character stands in a regular-expression literal)
const CSI = new RegExp(`^${ESC}\\[([0-9;:?<=>!]*)([ -/]*)([@-~])`);
const OSC = new RegExp(`^${ESC}[\\]PX^_][\\s\\S]*?(?:${BEL}|${ESC}\\\\)`);
const SHORT = new RegExp(`^${ESC}[@-Z\\\\-_=>78cDEHMNOZ]`);
// ESC, intermediate bytes, a final byte: a character-set designation such as ESC ( B
const NF = new RegExp(`^${ESC}[ -/]+[0-~]`);
const UNFINISHED = new RegExp(`^${ESC}(?:\\[[0-9;:?<=>!]*[ -/]*|[\\]PX^_][\\s\\S]*)?$`);
const MAX_PENDING = 256;   // an unfinished sequence longer than this is not one: it is dropped

export function createAnsiParser() {
  const state = { fg: '', bg: '', bold: false, dim: false, italic: false, underline: false, inverse: false };
  let pending = '';   // the start of a sequence that the next chunk finishes
  let pendingCr = false;   // a "\r" at the very end of a chunk: a line end if "\n" follows

  function write(input) {
    const ops = [];
    let text = pending + String(input ?? '');
    pending = '';
    let plain = '';
    const flush = () => { if (plain) { ops.push({ text: plain, style: styleOf(state) }); plain = ''; } };
    if (pendingCr) { pendingCr = false; if (text[0] === '\n') { /* "\r\n" over two chunks */ } else if (text) ops.push({ cr: true }); else { pendingCr = true; return ops; } }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === ESC) {
        const rest = text.slice(i, i + 4096);
        const csi = CSI.exec(rest);
        if (csi) { if (csi[3] === 'm' && !csi[2] && !/[?<=>!]/.test(csi[1])) { flush(); applySgr(state, csi[1]); } i += csi[0].length - 1; continue; }
        const osc = OSC.exec(rest);
        if (osc) { i += osc[0].length - 1; continue; }
        // unfinished (the chunk ends inside it): kept for the next chunk, unless it is too long to be one
        const unfinished = UNFINISHED.test(text.slice(i));
        if (unfinished && text.length - i <= MAX_PENDING) { pending = text.slice(i); break; }
        const nf = NF.exec(rest);
        if (nf) { i += nf[0].length - 1; continue; }
        if (SHORT.test(rest)) { i += 1; continue; }
        continue;   // a lone ESC: dropped
      }
      if (ch === '\r') {
        if (text[i + 1] === '\n') continue;                 // "\r\n": the "\n" ends the line
        if (i === text.length - 1) { flush(); pendingCr = true; break; }
        flush();
        ops.push({ cr: true });
        continue;
      }
      if (ch === '\b') { if (plain) plain = plain.slice(0, -1); else ops.push({ backspace: true }); continue; }
      // other control characters (bell, NUL, ...) are not text; tab and newline are
      if (ch < ' ' && ch !== '\n' && ch !== '\t') continue;
      plain += ch;
    }
    flush();
    return ops;
  }
  return { write };
}

/** Plain text of a string with every escape sequence removed (the copy button, tests). */
export function stripAnsi(text) {
  const parser = createAnsiParser();
  let line = '';
  let out = '';
  for (const op of parser.write(text)) {
    if (op.cr) line = '';
    else if (op.backspace) line = line.slice(0, -1);
    else {
      const parts = op.text.split('\n');
      for (let i = 0; i < parts.length; i++) { line += parts[i]; if (i < parts.length - 1) { out += `${line}\n`; line = ''; } }
    }
  }
  return out + line;
}
