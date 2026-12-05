/**
 * YAML text for the two converter tools (YAML to JSON, JSON to YAML): the one place the app's bundle calls
 * js-yaml.
 *
 * js-yaml 5 is a new implementation with a new API: no default export, load() reads the YAML 1.2 core schema
 * alone, an empty stream throws, complex keys throw, !!set is a Set. The tools were written against js-yaml 4,
 * so loadYaml() gives load() the schema that reads what 4 read, and the same values for it:
 *
 *   - merge keys (<<), timestamps and !!binary, !!omap, !!pairs, !!set, as 4's default schema had them;
 *   - integers as 4 resolved them: a sign in front of 0x / 0o, and 0b (binary) at all;
 *   - "-.5" / "+.5" stay strings (4's float pattern took a sign only in front of a digit);
 *   - !!set as an object whose values are null, not a Set (JSON.stringify writes a Set as {});
 *   - a key that is a sequence or a mapping becomes its string form instead of an error (legacyMapTag);
 *   - text with no document in it reads as null (comments, blank lines) or undefined (nothing but spaces
 *     and at most one line break) instead of throwing - what 4 returned, which the tool shows as "null" or
 *     as nothing.
 *
 * dumpYaml() is dump() with its defaults, as before. Its text is js-yaml 5's own: the same values, written
 * with 5's choice of quoting and block styles where that differs from 4's.
 *
 * (The Diagnostics frame has its own copy, the browser build inlined as window.jsyaml:
 * backend/static/diagnostics-ui.js.)
 */
import { CORE_SCHEMA, NOT_RESOLVED, binaryTag, defineMappingTag, dump, floatCoreTag, intCoreTag, legacyMapTag, load, loadAll, mergeTag, omapTag, pairsTag, timestampTag } from 'js-yaml';

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// a plain integer the way js-yaml 4 read it: js-yaml 5 keeps exactly that pattern for an explicit !!int
const intTag = { ...intCoreTag, resolve: (source) => intCoreTag.resolve(source, true) };
const floatTag = { ...floatCoreTag, resolve: (source, isExplicit) => (/^[-+]\./.test(source) && !/^[-+]\.(?:inf|Inf|INF)$/.test(source) ? NOT_RESOLVED : floatCoreTag.resolve(source, isExplicit)) };
const setAsObjectTag = defineMappingTag('tag:yaml.org,2002:set', {
  create: () => ({}),
  identify: () => false,
  addPair: (container, key, value) => {
    if (value !== null) return 'cannot resolve a set item';
    Object.defineProperty(container, String(key), { value: null, enumerable: true, configurable: true, writable: true });
    return '';
  },
  has: (container, key) => hasOwn(container, String(key)),
  keys: (container) => Object.keys(container),
  get: () => null,
});

const LOAD_SCHEMA = CORE_SCHEMA.withTags(intTag, floatTag, mergeTag, timestampTag, binaryTag, omapTag, pairsTag, setAsObjectTag, legacyMapTag);

/** The value of a YAML text holding one document (null or undefined when it holds none). Throws a YAMLException otherwise. */
export function loadYaml(text) {
  const documents = loadAll(text, { schema: LOAD_SCHEMA });
  if (documents.length === 0) return /^\ufeff? *[\n\r]?$/.test(text) ? undefined : null;
  if (documents.length === 1) return documents[0];
  return load(text, { schema: LOAD_SCHEMA });   // more than one document: load()'s own error
}

/** A value as YAML text. */
export function dumpYaml(value) {
  return dump(value);
}
