/**
 * What two versions of a long text have in common at their start and at their end - compared in native string
 * slices (a megabyte in well under a millisecond), then character by character for the last stretch. An edit
 * changes one place: everything that needs to know which (the preview's lexer, its line count) asks here
 * instead of reading the whole text again.
 */
const CHUNK = 32768;

/** The length of the common start of `a` and `b`. */
export function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i + CHUNK <= n && a.slice(i, i + CHUNK) === b.slice(i, i + CHUNK)) i += CHUNK;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return i;
}

/** The length of the common end of `a` and `b`, not reaching into their common start of `prefix` characters. */
export function commonSuffix(a, b, prefix) {
  const max = Math.min(a.length, b.length) - prefix;
  let k = 0;
  while (k + CHUNK <= max && a.slice(a.length - k - CHUNK, a.length - k) === b.slice(b.length - k - CHUNK, b.length - k)) k += CHUNK;
  while (k < max && a.charCodeAt(a.length - 1 - k) === b.charCodeAt(b.length - 1 - k)) k += 1;
  return k;
}
