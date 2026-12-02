/**
 * The preview's lexer, off the main thread (see "the block index" in src/utils/interactiveMarkdown.js).
 *
 * In:  { id, text }            a long document's text, already through the directives' expansion
 * Out: { id, index }           its block index - typed arrays, handed over without a copy - or
 *      { id, error }           when the lexer threw;
 *      { id, verdict }         later, for an index that can be used: every block, lexed alone, is the token it
 *                              was in the document (true) or one is not (false). Not sent when a newer request
 *                              arrived first.
 *
 * Nothing of the document stays here once the verdict is out: the tokens go with the function that made them.
 */
import { buildBlockIndex, verifyBlockIndex } from './interactiveMarkdown.js';

let latest = 0;
const VERIFY_AFTER_MS = 3000;

self.onmessage = async (event) => {
  const message = event.data || {};
  const { id, text } = message;
  if (typeof id !== 'number' || typeof text !== 'string') return;
  latest = id;
  let built;
  const started = Date.now();
  try {
    built = buildBlockIndex(text);
  } catch (error) {
    self.postMessage({ id, error: String((error && error.message) || error) });
    return;
  }
  const { tokens, ...index } = built;
  index.buildMs = Date.now() - started;   // (what the lexer's pass took here: the client's statistics)
  self.postMessage({ id, index }, [index.lens.buffer, index.newlines.buffer, index.types.buffer, index.flags.buffer, index.markers.buffer]);
  if (index.linked || !index.exact || index.open) return;   // (not an index the preview goes by)
  // The check waits a moment: right after the index is handed over the main thread walks it and fills the
  // preview's first pages, and a second thread lexing flat out next to it made that slower (WebKit: the
  // preview of 900,000 lines opened in 5.8 s instead of 3.3 s).
  await new Promise((resolve) => setTimeout(resolve, VERIFY_AFTER_MS));
  if (latest !== id) return;
  let verdict = null;
  try {
    verdict = await verifyBlockIndex({ tokens }, { shouldStop: () => latest !== id });
  } catch {
    verdict = false;
  }
  if (verdict !== null) self.postMessage({ id, verdict });
};
