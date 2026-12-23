/**
 * Strings a client chose, used where a string can do harm: as the key of an
 * object, as an identity, in a log line, or inside a socket callback.
 *
 * One module, so every store, route and handler treats them the same way:
 *
 *   - KEYS. `{}` inherits from Object.prototype, so `store["__proto__"]`,
 *     `store["constructor"]` or `store["toString"]` find something that was
 *     never stored. A store keyed by client strings is a null-prototype
 *     object (emptyStore / storeFrom): it has only what was put into it, and
 *     `"__proto__"` is an ordinary key there. ownValue() reads an own
 *     property of an object this server did not create (a client's payload).
 *   - IDENTITIES. validIdentity() is the one rule for a machine_id, where
 *     ever it enters (POST /api/register, the socket's 'authenticate', the
 *     REST middleware, POST /api/reown, a permissions map): a string of 1 to
 *     MAX_IDENTITY_LENGTH characters, no control characters, not the name of
 *     an Object.prototype member. validRoomId() bounds a Yjs room id.
 *   - LOG LINES. logValue() makes a client's value one line of bounded
 *     length; installLogGuard() does the same to every console line of the
 *     process, for the calls no one wrapped by hand.
 *   - SOCKET CALLBACKS. guardSocket() turns a throw inside one event handler
 *     into a refused request, instead of an uncaught exception that ends the
 *     process for every client (server.js handleFatal).
 */

const MAX_IDENTITY_LENGTH = 320;   // "user@host": 64 + 1 + 253, with room to spare
const MAX_ROOM_ID_LENGTH = 256;    // a cloudDocumentId / cloudBoardId is a UUID-sized token
const MAX_LOG_VALUE_LENGTH = 200;

// Every name an ordinary object answers to without owning it: __proto__,
// constructor, toString, valueOf, hasOwnProperty, isPrototypeOf, ...
const PROTOTYPE_KEYS = new Set(Object.getOwnPropertyNames(Object.prototype));

function isPrototypeKey(key) {
  return typeof key === 'string' && PROTOTYPE_KEYS.has(key);
}

/** C0 and C1 control characters, DEL, and the two Unicode line breaks. */
function isControlCode(code) {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

function hasControlCharacter(text) {
  for (let i = 0; i < text.length; i++) {
    if (isControlCode(text.charCodeAt(i))) return true;
  }
  return false;
}

/** A store keyed by client-chosen strings: no prototype, so no inherited keys. */
function emptyStore() {
  return Object.create(null);
}

/**
 * The own entries of `source` (a parsed JSON file, a client's map) in a
 * null-prototype store. `keep(value, key)` returns the value to store, or
 * undefined to leave the entry out.
 */
function storeFrom(source, keep = (value) => value) {
  const store = emptyStore();
  if (!source || typeof source !== 'object' || Array.isArray(source)) return store;
  for (const key of Object.keys(source)) {
    const value = keep(source[key], key);
    if (value !== undefined) store[key] = value;
  }
  return store;
}

/** Empty a store in place (other modules hold a reference to it). */
function clearStore(store) {
  for (const key of Object.keys(store)) delete store[key];
  return store;
}

/** obj[key] when obj OWNS key, else undefined - for objects with a prototype. */
function ownValue(obj, key) {
  if (obj === null || obj === undefined || typeof key !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/** The one rule for a machine_id / identity a client names. */
function validIdentity(value) {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= MAX_IDENTITY_LENGTH
    && !hasControlCharacter(value)
    && !isPrototypeKey(value);
}

/** A Yjs room id (cloudDocumentId / cloudBoardId) a client names. */
function validRoomId(value) {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= MAX_ROOM_ID_LENGTH
    && !hasControlCharacter(value);
}

function escapeControl(code) {
  if (code === 0x09) return '\\t';
  if (code === 0x0a) return '\\n';
  if (code === 0x0d) return '\\r';
  return `\\u${code.toString(16).padStart(4, '0')}`;
}

/** `text` with every control character written as its escape: always one line. */
function singleLine(text) {
  // (Nothing printable changes, so an ordinary value reads as before.)
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out += isControlCode(code) ? escapeControl(code) : text[i];
  }
  // No line break is left in `out`: the loop wrote each one as its escape.
  // The returned expression removes them all the same, in the one form a
  // static analyser (CodeQL's js/log-injection) accepts as "this value
  // cannot start a new log line": a replace() of \n and \r, by a regular
  // expression literal, with the EMPTY STRING. A replacement the analyser
  // cannot read (a callback choosing '\\n' or '\\r', the form used before)
  // is not that sanitizer to it, and every log line of a client's value
  // stayed an alert.
  return out.replace(/\n|\r/g, '');
}

/**
 * A client-supplied value, fit for one log line: a string (anything else is
 * shown as JSON, or by its type when that fails), cut at `max` characters
 * with the number left out, control characters escaped. An ordinary value
 * comes back unchanged.
 */
function logValue(value, max = MAX_LOG_VALUE_LENGTH) {
  let text;
  if (typeof value === 'string') {
    text = value;
  } else if (value === undefined) {
    text = 'undefined';
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = undefined;
    }
    if (typeof text !== 'string') text = `[${typeof value}]`;
  }
  const cut = text.length > max ? `${text.slice(0, max)}...(+${text.length - max} characters)` : text;
  return singleLine(cut);
}

/**
 * Every string given to console.log / info / warn / error / debug becomes one
 * line: the last line of defence for the log calls that interpolate a
 * client's value without logValue(). The blank line this server writes
 * before some of its own lines (a leading "\n" in the first argument) is
 * kept. Other arguments (objects, Errors) are left to the console.
 * Idempotent; returns the function that undoes it.
 */
const GUARDED = Symbol('jacarium.logGuard');

/** The arguments of one log call, every string made one line (see installLogGuard). */
function cleanLogArguments(args) {
  return args.map((arg, index) => {
    if (typeof arg !== 'string') return arg;
    if (index !== 0) return singleLine(arg);
    let lead = 0;
    while (arg[lead] === '\n') lead++;
    return arg.slice(0, lead) + singleLine(arg.slice(lead));
  });
}

function installLogGuard(target = console) {
  if (target[GUARDED]) return target[GUARDED];
  const originals = {};
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    if (typeof target[method] !== 'function') continue;
    const original = target[method];
    originals[method] = original;
    target[method] = function guardedLog(...args) {
      return original.apply(target, cleanLogArguments(args));
    };
  }
  const restore = () => {
    for (const [method, original] of Object.entries(originals)) target[method] = original;
    delete target[GUARDED];
  };
  target[GUARDED] = restore;
  return restore;
}

/**
 * From here on, a handler registered with socket.on() cannot end the process:
 * what it throws (or rejects with) is logged under an id, the client is told
 * with `request-failed` { event, error, error_id } (client-errors.js: a
 * sentence and the id, nothing of the error), and the socket and every other client carry on.
 * `describe()` names the socket for the log line (its verified identity, once
 * it has one). Call it before the first socket.on().
 */
function guardSocket(socket, describe = () => '') {
  const register = socket.on.bind(socket);
  const failed = (event, error) => {
    let who = '';
    try { who = describe() || ''; } catch { /* the label is optional */ }
    // (required here: client-errors.js itself requires this module)
    const { clientError } = require('./client-errors');
    const { id, message } = clientError(error, 'The server could not process this request',
      `[WebSocket] Handler for "${logValue(event)}" failed (socket ${logValue(socket.id)}${who ? `, ${logValue(who)}` : ''})`);
    try {
      socket.emit('request-failed', { event: String(event), error: message, error_id: id });
    } catch { /* a socket that is already gone has nobody to tell */ }
  };
  socket.on = (event, handler) => {
    if (typeof handler !== 'function') return register(event, handler);
    return register(event, function guardedHandler(...args) {
      try {
        const result = handler.apply(this, args);
        if (result && typeof result.then === 'function') {
          result.then(undefined, (error) => failed(event, error));
        }
        return result;
      } catch (error) {
        failed(event, error);
        return undefined;
      }
    });
  };
  return socket;
}

module.exports = {
  MAX_IDENTITY_LENGTH,
  MAX_ROOM_ID_LENGTH,
  MAX_LOG_VALUE_LENGTH,
  isPrototypeKey,
  hasControlCharacter,
  emptyStore,
  storeFrom,
  clearStore,
  ownValue,
  validIdentity,
  validRoomId,
  logValue,
  singleLine,
  cleanLogArguments,
  installLogGuard,
  guardSocket
};
