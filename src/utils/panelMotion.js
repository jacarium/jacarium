/**
 * The panels' motion, the part scripts need (the motion itself is the stylesheet's: src/index.css, the tokens
 * --motion-panel-duration and --motion-panel-ease, which the Run panel, the sidebar columns and the zen overlays
 * share, and which Reduce motion zeroes).
 *
 *  - Which rows have been on screen: a sidebar column slides in when it is OPENED beside a page that was already
 *    there, never when it arrives with its page (a page change, the app starting). A row is "settled" once a
 *    commit with it has ended: the content column (ContentShell) settles the rows around it, a sidebar column its
 *    own; a column that mounts in a row not yet settled came with it and shows in place.
 *  - Who is moving: while a panel slides, what sits beside it is resized on every frame. Most of it lays out by
 *    itself; what is costly to refit (a terminal: a new grid, and its pty is told) waits for the end with
 *    afterPanelMotion().
 */

const settled = new WeakSet();

/** `el` and the rows around it (its ancestors) have been committed: a column opening in one of them slides. */
export function settleRows(el) {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    if (settled.has(node)) break;   // (the rest of the way up was settled with it)
    settled.add(node);
  }
}

/** Was `row` on screen before this commit? */
export function isSettledRow(row) {
  return !!row && settled.has(row);
}

/** A CSS time ("300ms", "0.3s", the first of a list) in ms; 0 for anything else. */
export function cssTimeMs(value) {
  const first = String(value || '').split(',')[0].trim();
  const n = parseFloat(first);
  if (!Number.isFinite(n)) return 0;
  return /ms$/.test(first) ? n : n * 1000;
}

let running = 0;
const waiting = new Set();

/**
 * A panel starts moving; the function returned says it has ended (once; calling it again does nothing). A motion
 * that never reports its end (its element went away mid-way) is ended after `longestMs`.
 */
export function beginPanelMotion(longestMs = 1000) {
  running++;
  let done = false;
  let timer = 0;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    running = Math.max(0, running - 1);
    if (running > 0) return;
    const calls = Array.from(waiting);
    waiting.clear();
    for (const fn of calls) { try { fn(); } catch { /* a waiter's own trouble */ } }
  };
  timer = setTimeout(end, longestMs);
  return end;
}

/** Is a panel moving right now? */
export function panelMotionRunning() {
  return running > 0;
}

/** Call `fn` when no panel is moving: now, or once when the last one has ended. Returns a function that forgets it. */
export function afterPanelMotion(fn) {
  if (running === 0) { fn(); return () => {}; }
  waiting.add(fn);
  return () => waiting.delete(fn);
}

/* ---- a sidebar column opening and closing (src/components/ResizableSidebar.jsx) ---- */

const slides = new WeakMap();   // a column sliding in -> the function that ends its slide
const ghosts = new WeakMap();   // a closing column's stand-in -> the function that removes it

/** The surface a column shows: its own background, or its content's (the first one that paints). */
function surfaceOf(node) {
  for (let el = node, depth = 0; el && depth < 4; el = el.firstElementChild, depth++) {
    const color = getComputedStyle(el).backgroundColor;
    if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
  }
  return '';
}

/**
 * The stand-in of the column that was closing in `row` under `key`, if it is still going: removed, and the width
 * it still showed is returned (px; 0 when there was none; the height, of a panel at the bottom of its row) - the
 * column opening again starts from there.
 */
export function takePanelGhost(row, key) {
  if (!row) return 0;
  for (const el of Array.from(row.children)) {
    if (!el.classList.contains('sc-panel-ghost') || el.getAttribute('data-panel-ghost') !== key) continue;
    const box = el.getBoundingClientRect();
    const size = el.getAttribute('data-side') === 'bottom' ? box.height : box.width;
    const done = ghosts.get(el);
    if (done) done(); else el.remove();
    return size;
  }
  return 0;
}

/**
 * The column `node` opens: it slides in from its edge of the row over the shared duration, at its full width from
 * the first frame (its content is laid out once; what resizes with every frame is the page beside it). `shownPx`
 * is what a closing stand-in still showed (the column carries on from there). Nothing runs when the stylesheet
 * gives the column no motion (Reduce motion, a test's own stylesheet). `side` 'bottom': a panel UNDER what it opens
 * beside (the Sheets charts on a phone: .sc-slide-in-bottom) comes up from the row's lower edge, at its full height.
 */
export function slidePanelIn(node, shownPx = 0, side = null) {
  const from = (side === 'bottom' ? node.offsetHeight : node.offsetWidth) - shownPx;
  if (!(from > 0.5)) return;
  node.style.setProperty('--motion-panel-from', `${from}px`);
  node.setAttribute('data-motion', 'in');
  const style = getComputedStyle(node);
  const duration = cssTimeMs(style.animationDuration);
  let end = null;
  let timer = 0;
  const stop = () => {
    slides.delete(node);
    clearTimeout(timer);
    node.removeEventListener('animationend', onEnd);
    node.removeEventListener('animationcancel', onEnd);
    node.removeAttribute('data-motion');
    node.style.removeProperty('--motion-panel-from');
    if (end) end();
  };
  const onEnd = (e) => { if (e.target === node) stop(); };
  if (style.animationName === 'none' || !(duration > 0)) { stop(); return; }
  end = beginPanelMotion(duration + 500);
  slides.set(node, stop);
  node.addEventListener('animationend', onEnd);
  node.addEventListener('animationcancel', onEnd);
  timer = setTimeout(stop, duration + 200);
}

/** The column `node` shows in place after all (it did not open: its row changed its layout, its page changed): its slide ends now. */
export function stopPanelSlide(node) {
  const stop = node ? slides.get(node) : null;
  if (stop) stop();
}

/**
 * The column `node` is being removed (call it from the cleanup that precedes its removal): an empty stand-in of
 * its surface takes its place in the row and closes over the shared duration - as the Run panel closes, whose
 * content goes at once while its room closes - then removes itself. From where the column was, when it was still
 * sliding in. No stand-in when the column is not removed after all (StrictMode's rehearsal of the cleanup), when
 * its row goes with it (a page change), or when the stylesheet gives it no motion.
 */
export function slidePanelOut(node, side, key) {
  if (!node || !node.isConnected) return;
  const row = node.parentElement;
  const next = node.nextSibling;
  const style = getComputedStyle(node);
  const bottom = side === 'bottom';   // (a panel under what it closes beside: its HEIGHT closes)
  const margin = parseFloat(bottom ? style.marginBottom : side === 'right' ? style.marginRight : style.marginLeft) || 0;
  const width = (bottom ? node.offsetHeight : node.offsetWidth) + Math.min(0, margin);
  const surface = surfaceOf(node);
  queueMicrotask(() => {
    if (node.isConnected) return;
    const stop = slides.get(node);
    if (stop) stop();
    if (!row || !row.isConnected || !(width > 0.5)) return;
    const ghost = document.createElement('div');
    ghost.className = 'sc-panel-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('data-side', side);
    ghost.setAttribute('data-panel-ghost', key);
    ghost.style[bottom ? 'height' : 'width'] = `${width}px`;
    if (surface) ghost.style.backgroundColor = surface;
    row.insertBefore(ghost, next && next.parentNode === row ? next : (side === 'right' || bottom ? null : row.firstChild));
    const duration = cssTimeMs(getComputedStyle(ghost).transitionDuration);
    if (!(duration > 0)) { ghost.remove(); return; }
    ghost.getBoundingClientRect();   // (the width it starts from is laid out before it changes)
    const end = beginPanelMotion(duration + 500);
    let timer = 0;
    const done = () => { ghosts.delete(ghost); clearTimeout(timer); ghost.remove(); end(); };
    ghosts.set(ghost, done);
    ghost.addEventListener('transitionend', (e) => { if (e.target === ghost) done(); });
    timer = setTimeout(done, duration + 200);
    ghost.style[bottom ? 'height' : 'width'] = '0px';
  });
}
