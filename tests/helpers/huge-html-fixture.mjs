/**
 * A document that is mostly raw HTML - the shape of a real one that stalled the editor: the same indented unit
 * repeated, five lines each,
 *
 *     <p>These lines are repeated many times to save memory on
 *     string data.</p>
 *     <hr>
 *     <img src="../../style/logo.svg">
 *   (a blank line)
 *
 * inside <html><body> ... </body>, then a blank line and a plain last line. Synthetic: nothing of it is anyone's
 * data. Generated at test time, never committed (2,000,000 lines are about 55 MB).
 *
 *   hugeHtmlFixture({ units, wrapper, marks })
 *     units    how many units (400,000 make the 2,000,000 lines)
 *     wrapper  true: <html>, <body> at the start and </body> near the end; false: the units alone
 *     marks    every `marks`-th unit's paragraph starts with HTMLMARK-<n> (a place to put the caret; 0: none)
 *   -> { text, lines, chars, units }
 */
const UNIT = ['  <p>These lines are repeated many times to save memory on', '  string data.</p>', '  <hr>', '  <img src="../../style/logo.svg">', ''];

export function hugeHtmlFixture({ units = 400, wrapper = true, marks = 0 } = {}) {
  const parts = [];
  if (wrapper) parts.push('<html>', '<body>');
  const plain = UNIT.join('\n');
  for (let i = 1; i <= units; i++) {
    if (marks && i % marks === 0) parts.push(`  <p>HTMLMARK-${i} these lines are repeated many times to save memory on`, ...UNIT.slice(1));
    else parts.push(plain);
  }
  // (the real document's end: the last unit has no <hr>/<img>, then </body>, a blank line, a plain line)
  parts.push('  <p>These lines are repeated many times to save memory on', '  string data.</p>');
  if (wrapper) parts.push('</body>');
  parts.push('', 'Test');
  const text = parts.join('\n');
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1;
  return { text, lines, chars: text.length, units };
}
