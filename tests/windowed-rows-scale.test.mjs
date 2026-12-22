#!/usr/bin/env node
/**
 * The scaled scroll space of a windowed list (src/utils/windowedRows.js scrollScale, pinned): more rows than an
 * element can be high - 2,000,000 rows of a Sheet are 56 million px, a browser's element ends at 17.9 to 33.5
 * million. In plain Node.
 *
 *  1. under the cap nothing is scaled: the virtual position is the scroll position;
 *  2. above it the scroll space is the cap, the ends meet exactly, the mapping is monotonic and its two
 *     directions agree; every row of 2,000,000 is reached, and the row a scroll position shows is the row its
 *     proportion says;
 *  3. at the boundary: a total of exactly the cap is not scaled, one pixel more is;
 *  4. a position that was SET (the active cell brought into view) is exact: the pinned virtual position answers
 *     while the scroller is where it was put, and the proportion answers once it has moved;
 *  5. with a frozen row: the row's place is its offset less the shift, never negative - under the top it is where
 *     it belongs, past it the margin is at most the scroll position (so the browser holds it);
 *  6. the grid and the Files tree use it (the sources).
 *
 * Run: node tests/windowed-rows-scale.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const w = await import(path.join(REPO, 'src/utils/windowedRows.js'));
let failed = 0; let passed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail !== '' ? ' | ' + String(detail).slice(0, 400) : ''}`); if (ok) passed++; else failed++; };

const CAP = w.SAFE_SCROLL_HEIGHT;
// 1
{
  const s = w.scrollScale(1000000, 600, CAP);
  check('under the cap: not scaled, the height is the total, both directions are the identity', !s.scaled && s.height === 1000000 && s.toVirtual(12345) === 12345 && s.toPhysical(999400) === 999400);
  check('under the cap a pin changes nothing', w.pinned(s, { p: 5, v: 99 }, 5) === 5);
}
// 2
{
  const ROWS = 2000000; const H = 28; const HEAD = 28; const VIEW = 700;
  const total = HEAD + ROWS * H;
  const s = w.scrollScale(total, VIEW, CAP);
  const maxP = CAP - VIEW; const maxV = total - VIEW;
  check('2,000,000 rows: scaled, the scroll space is the cap', s.scaled && s.height === CAP);
  check('the ends meet: 0 is 0, the last scroll position is the last virtual one (and past it stays there)', s.toVirtual(0) === 0 && s.toVirtual(maxP) === maxV && s.toVirtual(maxP + 50) === maxV && s.toPhysical(maxV) === maxP && s.toPhysical(0) === 0);
  let mono = true; let prev = -1;
  for (let p = 0; p <= maxP; p += 9973) { const v = s.toVirtual(p); if (!(v > prev)) mono = false; prev = v; }
  check('the mapping is monotonic', mono);
  let agree = true;
  for (const v of [0, 1, 27, 28, 1000000.5, 27999999, maxV / 2, maxV - 1, maxV]) if (Math.abs(s.toVirtual(s.toPhysical(v)) - v) > 1e-6) agree = false;
  check('the two directions agree', agree);
  const offsets = w.rowOffsets(ROWS, () => H);
  // the row at the top of the view for a scroll position is the row its proportion says
  const rowAtP = (p) => w.rowAt(offsets, s.toVirtual(p));
  check('the top is row 1, the middle is the middle row, the end shows the last row', rowAtP(0) === 0 && Math.abs(rowAtP(maxP / 2) - ROWS / 2) < 30 && w.visibleRange(offsets, s.toVirtual(maxP), VIEW - HEAD, 0).end === ROWS, `${rowAtP(0)} ${rowAtP(maxP / 2)} ${w.visibleRange(offsets, s.toVirtual(maxP), VIEW - HEAD, 0).end}`);
  // every row can be brought into view: the scroll position for it, set and pinned, shows it exactly
  let exact = true;
  for (const row of [0, 1, 999, 535713, 535714, 1048575, 1999998, 1999999]) {
    const v = w.scrollTopToReveal(offsets, row, 0, VIEW - HEAD);
    const p = Math.round(s.toPhysical(v));
    const pin = { p, v };
    const top = w.pinned(s, pin, p);
    const range = w.visibleRange(offsets, top, VIEW - HEAD, 0);
    if (top !== v || row < range.start || row >= range.end || offsets[row + 1] > top + VIEW - HEAD + 1e-6) exact = false;
  }
  check('a row brought into view is in view to the pixel (the first rows, the rows where scaling begins, Excel\'s last row, the last row)', exact);
  check('one pixel of scroll is a few pixels of rows, the same everywhere', Math.abs((s.toVirtual(5001) - s.toVirtual(5000)) - maxV / maxP) < 1e-6 && maxV / maxP > 3.7 && maxV / maxP < 3.8, maxV / maxP);
}
// 3
{
  check('a total of exactly the cap is not scaled; one pixel more is', !w.scrollScale(CAP, 500, CAP).scaled && w.scrollScale(CAP + 1, 500, CAP).scaled);
  const s = w.scrollScale(CAP + 1, 500, CAP);
  check('...and there one pixel of scroll is one pixel of rows, to a hair', Math.abs(s.toVirtual(1000) - 1000) < 0.001 && s.toVirtual(CAP - 500) === CAP + 1 - 500);
  check('a cap no higher than the viewport cannot scale (nothing is divided by zero)', !w.scrollScale(5000, 800, 600).scaled);
}
// 4
{
  const s = w.scrollScale(56000028, 700, CAP);
  const v = 28000013; const p = Math.round(s.toPhysical(v));
  check('a set position is exact while the scroller is where it was put', w.pinned(s, { p, v }, p) === v && w.pinned(s, { p, v }, p + 0.4) === v);
  check('...the proportion alone would be off by a rounding', s.toVirtual(p) !== v && Math.abs(s.toVirtual(p) - v) < 2);
  check('...and scrolled on, the proportion answers', w.pinned(s, { p, v }, p + 3) === s.toVirtual(p + 3) && w.pinned(s, null, p) === s.toVirtual(p));
}
// 5
{
  const HEAD = 28; const H = 28; const ROWS = 2000000; const VIEW = 700;
  const s = w.scrollScale(HEAD + ROWS * H, VIEW, CAP);
  const offsets = w.rowOffsets(ROWS, () => H);
  const frozen = 2;   // row 3
  const margin = (p) => { const top = s.toVirtual(p); const shift = top - p; return Math.max(0, offsets[frozen] - shift); };
  check('the frozen row is where it belongs while the grid is at the top', margin(0) === offsets[frozen]);
  let held = true;
  for (const p of [20, 100, 5000, 7000000, CAP - VIEW]) { const top = s.toVirtual(p); if (top > offsets[frozen] && !(margin(p) <= p)) held = false; if (margin(p) < 0) held = false; }
  check('scrolled past it, its place is never under the scroll position (the browser holds it at the top), and never negative', held);
  const p = 10; const top = s.toVirtual(p); const shift = top - p;
  check('before it is passed, it is drawn exactly where its offset says, relative to the view', top < offsets[frozen] && Math.abs((margin(p) - p) - (offsets[frozen] - top)) < 1e-9);
  // the rows after it: drawn at their offset less the shift - inside the scroll space, in view
  const range = w.visibleRange(offsets, s.toVirtual(7000000), VIEW - HEAD, 0);
  const sh = s.toVirtual(7000000) - 7000000;
  check('the rows in view are drawn inside the scroll space, at the scroll position', offsets[range.start] - sh >= 7000000 - H && offsets[range.end - 1] - sh <= 7000000 + VIEW && offsets[range.end - 1] - sh < s.height);
}
// 6
{
  const grid = fs.readFileSync(path.join(REPO, 'src/components/features/sheets/SheetGrid.jsx'), 'utf8');
  const tree = fs.readFileSync(path.join(REPO, 'src/components/features/documents/storage/FilesSidebar.jsx'), 'utf8');
  check('the Sheet grid scales its scroll space: its height is the scale\'s, its rows are placed less the shift, a set position is pinned', /scrollScale\(headH \+ totalH, view\.height, scrollHeightCap\(\)\)/.test(grid) && /height: scale\.height/.test(grid) && /top: headH \+ rowOffs\[index\] - shift/.test(grid) && /pin\.current = \{ p, v \}/.test(grid));
  check('the Files tree scales its scroll space the same way', /scrollScale\(offsets\[flatRows\.length\], scroll\.height, scrollHeightCap\(\)\)/.test(tree) && /offsets\[range\.start\] - shift/.test(tree));
  check('the cap is measured from the browser, with the safe height where it cannot be', w.scrollHeightCap(null) === CAP && (w.setScrollHeightCapForTests(5000), w.scrollHeightCap(null) === 5000) && (w.setScrollHeightCapForTests(0), w.scrollHeightCap(null) === CAP));
}
console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed ? 'SOME FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
