/**
 * The merged cells of a Sheet tab (model.js `merges`: [{ r1, c1, r2, c2 }], inclusive, 0-based; none overlap).
 * A merge is ONE cell as far as the person goes: it shows the value and the looks of its upper-left cell, a click
 * anywhere in it selects it, the keys step over it, and a selection that reaches into it covers all of it. The
 * cells it covers besides the upper-left one hold nothing (ops.js mergeRange empties them, model.js leaves out
 * what a file has there): a formula that reads one of them reads an empty cell, as in spreadsheet programs.
 *
 *   mergeAt(tab, row, col)     the merge a cell is in, or null
 *   anchorOf(tab, at)          the cell that stands for `at`: its merge's upper-left cell, or itself
 *   mergesIn(tab, range)       the merges that touch a range
 *   expandRange(tab, range)    the range grown until it cuts no merge (the same object when it cuts none)
 *   cutsMerge(tab, range)      does the range hold a part of a merge, and not all of it?
 */
const NONE = Object.freeze([]);
export const mergesOf = (tab) => (tab && tab.merges ? tab.merges : NONE);

// (the merges of each row, built once for a list of merges: a sheet's merges cover no more cells than a sheet may fill)
const byRowOf = new WeakMap();
function rowsIndex(merges) {
  let index = byRowOf.get(merges);
  if (!index) {
    index = new Map();
    for (const merge of merges) for (let r = merge.r1; r <= merge.r2; r++) { const list = index.get(r); if (list) list.push(merge); else index.set(r, [merge]); }
    byRowOf.set(merges, index);
  }
  return index;
}
/** The merges that have cells in a row (an empty list when none). */
export function mergesOfRow(tab, row) {
  const merges = mergesOf(tab);
  return merges.length ? rowsIndex(merges).get(row) || NONE : NONE;
}
export function mergeAt(tab, row, col) {
  for (const merge of mergesOfRow(tab, row)) if (col >= merge.c1 && col <= merge.c2) return merge;
  return null;
}
export function anchorOf(tab, at) {
  const merge = mergeAt(tab, at.row, at.col);
  return merge && (merge.r1 !== at.row || merge.c1 !== at.col) ? { row: merge.r1, col: merge.c1 } : at;
}
const touches = (m, range) => m.r1 <= range.r2 && m.r2 >= range.r1 && m.c1 <= range.c2 && m.c2 >= range.c1;
const inside = (m, range) => m.r1 >= range.r1 && m.r2 <= range.r2 && m.c1 >= range.c1 && m.c2 <= range.c2;
export function mergesIn(tab, range) {
  const merges = mergesOf(tab);
  return merges.length ? merges.filter((m) => touches(m, range)) : NONE;
}
export const cutsMerge = (tab, range) => mergesOf(tab).some((m) => touches(m, range) && !inside(m, range));
export function expandRange(tab, range) {
  const merges = mergesOf(tab);
  if (!merges.length) return range;
  let out = range;
  for (let changed = true; changed;) {
    changed = false;
    for (const m of merges) {
      if (!touches(m, out) || inside(m, out)) continue;
      out = { r1: Math.min(out.r1, m.r1), c1: Math.min(out.c1, m.c1), r2: Math.max(out.r2, m.r2), c2: Math.max(out.c2, m.c2) };
      changed = true;
    }
  }
  return out;
}
/** Is the range exactly one merge (or one cell)? */
export const isOneCell = (tab, range) => (range.r1 === range.r2 && range.c1 === range.c2) || mergesOf(tab).some((m) => m.r1 === range.r1 && m.c1 === range.c1 && m.r2 === range.r2 && m.c2 === range.c2);
