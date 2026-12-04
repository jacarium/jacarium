/**
 * Front matter of a Markdown file, READ ONLY.
 *
 * A file of the File System library may start with a YAML block between two
 * `---` lines (Obsidian, Jekyll, Hugo, ...). It is optional and it is the
 * user's: the editor shows it as the text it is, a save writes it back
 * exactly as typed, and nothing here ever adds, reorders or reformats it.
 * This module only READS three well-known keys for display and search -
 * `title`, `tags`, `updated` - with a small line reader (no YAML library:
 * anything it does not understand is simply not reported).
 */

const OPEN = /^---[ \t]*\r?\n/;

/** The front matter block's text (between the fences) and where the body starts, or null. */
export function frontMatterBlock(text) {
  if (typeof text !== 'string' || !OPEN.test(text)) return null;
  const start = text.indexOf('\n') + 1;
  const close = /^(?:---|\.\.\.)[ \t]*$/m;
  const rest = text.slice(start);
  const m = close.exec(rest);
  if (!m) return null;
  const end = start + m.index + m[0].length;
  return { raw: rest.slice(0, m.index), bodyStart: text[end] === '\r' ? end + 2 : text[end] === '\n' ? end + 1 : end };
}

const unquote = (value) => {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) return v.slice(1, -1);
  return v;
};

/**
 * { title?: string, tags?: string[], updated?: string } - only the keys that are present and readable.
 * tags: `tags: [ops, on-call]`, `tags: ops, on-call`, or a block list of `- item` lines.
 */
export function readFrontMatter(text) {
  const block = frontMatterBlock(text);
  if (!block) return {};
  const out = {};
  const lines = block.raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].replace(/[ \t]+#.*$/, '');
    if (key === 'title' && value.trim()) out.title = unquote(value);
    else if ((key === 'updated' || key === 'date' || key === 'modified') && value.trim() && !out.updated) out.updated = unquote(value);
    else if (key === 'tags' || key === 'tag') {
      let tags = [];
      const v = value.trim();
      if (v.startsWith('[') && v.endsWith(']')) tags = v.slice(1, -1).split(',');
      else if (v) tags = v.split(',');
      else {
        for (let j = i + 1; j < lines.length; j++) {
          const item = /^[ \t]*-[ \t]+(.*)$/.exec(lines[j]);
          if (!item) break;
          tags.push(item[1]);
        }
      }
      tags = tags.map(unquote).map((t) => t.replace(/^#/, '')).filter(Boolean);
      if (tags.length) out.tags = tags;
    }
  }
  return out;
}
