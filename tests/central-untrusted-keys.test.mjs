/**
 * The central server treats strings a client chose as what they are:
 * untrusted keys, identities and log text (jacarium-central/untrusted.js).
 *
 * THE HOLE (code scanning #405 and its group): the stores keyed by client
 * strings were plain objects, so a Yjs room called "__proto__",
 * "constructor" or "toString" found Object.prototype's member as its
 * "record". sharePermissions.canWrite() then read `.permissions[identity]`
 * of something without permissions and threw - outside any try/catch, in a
 * Socket.IO callback, where server.js's uncaughtException handler ends the
 * process. One `yjs-update` from any paired client took the team's
 * documents, boards, quizzes and chat down, as often as it was sent.
 * machine_id had no bound at all, and client values went into log lines
 * with their line breaks.
 *
 * THE FIX, and what this proves:
 *   A. untrusted.js itself: validIdentity / validRoomId, logValue, the
 *      console guard, guardSocket (a throwing and a rejecting handler).
 *   B. the modules, loaded directly on a temp DATA_DIR: a prototype name as
 *      room id, identity or machine_id is ABSENT (no record, no client) and
 *      nothing throws; a record stored under such a name is a record like
 *      any other; Object.prototype is never written to.
 *   C. a REAL spawned server (random port, temp DATA_DIR and HOME, real
 *      registration, real socket.io clients):
 *        - POST /api/register, the REST middleware and the socket's
 *          'authenticate' refuse the names, an over-long machine_id, one
 *          with a line break and one that is not a string;
 *        - yjs-update / yjs-sync-step1 / yjs-awareness-update /
 *          upload-document with every name as the room id leave the server
 *          running and serving;
 *        - a handler that throws answers `request-failed` to its sender
 *          only, and the process lives;
 *        - a room NAMED "constructor" enforces write permissions like any
 *          other room, also after a restart on the same DATA_DIR;
 *        - a machine_id, a title and a game id carrying a line break and a
 *          forged "[Auth] Registered new client" line produce no such line.
 *
 * Self-contained, no test framework (same conventions as the other
 * tests/central-*.test.mjs files). Fixture names are placeholders
 * (exuserNN, example.com).
 *
 * Run:  node tests/central-untrusted-keys.test.mjs
 * Preconditions: central server deps installed (cd jacarium-central && npm ci)
 *                and repo deps installed (npm install, for socket.io-client + yjs).
 * Exit code 0 = all checks passed, 1 = failure (details on stdout).
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const SERVER_DIR = path.join(REPO, 'jacarium-central');

if (!fs.existsSync(path.join(SERVER_DIR, 'node_modules'))) {
  console.error('jacarium-central dependencies missing. Run: cd jacarium-central && npm ci');
  process.exit(1);
}
if (!fs.existsSync(path.join(REPO, 'node_modules', 'socket.io-client'))) {
  console.error('socket.io-client missing. Run: npm install');
  process.exit(1);
}

const repoRequire = createRequire(path.join(REPO, 'package.json'));
const { io: ioClient } = repoRequire('socket.io-client');
const Y = repoRequire('yjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} - ${name}${detail ? ` (${detail})` : ''}`);
}
const noThrow = (fn) => { try { return { value: fn() }; } catch (error) { return { error }; } };

// Every name an ordinary object answers to without owning it.
const PROTO_NAMES = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__lookupSetter__'];
const pristinePrototype = Object.getOwnPropertyNames(Object.prototype).sort().join(',');
const prototypeUntouched = () => Object.getOwnPropertyNames(Object.prototype).sort().join(',') === pristinePrototype
  && ({}).ownerId === undefined && ({}).permissions === undefined && ({}).secretHash === undefined;

// Nothing of the real machine: its own HOME and data directories, no
// inherited pairing / ticket / storage configuration.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'central-untrusted-keys-test-'));
const unitDataDir = path.join(sandbox, 'unit-data');
const dataDir = path.join(sandbox, 'server-data');
const homeDir = path.join(sandbox, 'home');
for (const dir of [unitDataDir, dataDir, homeDir]) fs.mkdirSync(dir, { recursive: true });
const cleanEnv = { ...process.env, HOME: homeDir, USERPROFILE: homeDir };
for (const name of ['ENROLLMENT_SECRET', 'ACCOUNT_TICKET_KEY', 'CORS_ORIGIN', 'USE_HTTPS', 'CERT_PATH', 'TRUST_PROXY', 'DEBUG_LOGGING', 'HOST']) delete cleanEnv[name];
const STORAGE_KEY = 'ab'.repeat(32);   // a test key: the removal index is only kept with one

// ============================================================================
// A. untrusted.js
// ============================================================================
const centralRequire = createRequire(path.join(SERVER_DIR, 'package.json'));
const untrusted = centralRequire('./untrusted.js');
{
  const { validIdentity, validRoomId, logValue, installLogGuard, guardSocket, emptyStore, storeFrom, ownValue, MAX_IDENTITY_LENGTH, MAX_ROOM_ID_LENGTH } = untrusted;

  check('A1. an ordinary machine_id and an account identity are valid identities',
    validIdentity('exuser01@host.example.com') && validIdentity('exuser02@account-7') && validIdentity('Ex User 03@HOST-01') && validIdentity('žofie@host.example.com'));
  check('A2. every Object.prototype name is refused as an identity',
    PROTO_NAMES.every((n) => !validIdentity(n)), PROTO_NAMES.filter((n) => validIdentity(n)).join(' '));
  check('A3. an identity is bounded in length',
    validIdentity('a'.repeat(MAX_IDENTITY_LENGTH)) && !validIdentity('a'.repeat(MAX_IDENTITY_LENGTH + 1)) && !validIdentity(''));
  check('A4. an identity has no control characters (CR, LF, NUL, ESC, DEL, C1, U+2028)',
    ['\r', '\n', '\0', '\x1b', '\x7f', '\x85', ' ', ' ', '\t'].every((ch) => !validIdentity(`exuser01${ch}@host.example.com`)));
  check('A5. an identity is a string (no array, object, number, null)',
    [['exuser01@host'], { toString: () => 'exuser01@host' }, 7, null, undefined, true].every((v) => !validIdentity(v)));
  check('A6. a room id is a bounded string without control characters; a prototype NAME is a fine room id',
    validRoomId('3f2b9c1e-0000-4000-8000-000000000001') && validRoomId('__proto__') && !validRoomId('') && !validRoomId('a'.repeat(MAX_ROOM_ID_LENGTH + 1))
    && validRoomId('a'.repeat(MAX_ROOM_ID_LENGTH)) && !validRoomId('room\nid') && !validRoomId(['room']) && !validRoomId(null));

  check('A7. logValue leaves an ordinary value as it is', logValue('exuser01@host.example.com') === 'exuser01@host.example.com' && logValue('doc-9') === 'doc-9');
  const forged = logValue('exuser01@host\r\n[Auth] Registered new client: admin@forged');
  check('A8. logValue writes CR and LF as their escapes: one line', forged === 'exuser01@host\\r\\n[Auth] Registered new client: admin@forged' && !/[\r\n]/.test(forged), forged);
  const controls = logValue('a\x00b\x1b[31mc\x7fd e\tf');
  check('A9. logValue escapes the other control characters (NUL, ESC, DEL, U+2028, TAB)', controls === 'a\\u0000b\\u001b[31mc\\u007fd\\u2028e\\tf', controls);
  const long = logValue('x'.repeat(5000));
  check('A10. logValue cuts a long value and says how much it left out', long.length < 260 && long.startsWith('x'.repeat(200)) && long.endsWith('...(+4800 characters)'), `${long.length}`);
  const cyclic = {}; cyclic.self = cyclic;
  check('A11. logValue shows a non-string as JSON and never throws',
    logValue({ a: 'b\nc' }) === '{"a":"b\\nc"}' && logValue(undefined) === 'undefined' && logValue(null) === 'null' && logValue(42) === '42'
    && logValue(cyclic) === '[object]' && logValue(() => 1) === '[function]' && logValue(['x\ny']) === '["x\\ny"]',
    `${logValue({ a: 'b\nc' })} ${logValue(cyclic)}`);

  // every UTF-16 code unit, one by one and all in one value: what comes out has no control character, the control
  // characters are written as the escapes they always were, and every other character is itself
  const escapeOf = (code) => (code === 0x0a ? '\\n' : code === 0x0d ? '\\r' : code === 0x09 ? '\\t' : `\\u${code.toString(16).padStart(4, '0')}`);
  const isControl = (code) => code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  let wrongUnit = '';
  let everything = '';
  let everythingEscaped = '';
  for (let code = 0; code <= 0xffff && !wrongUnit; code++) {
    const ch = String.fromCharCode(code);
    const want = isControl(code) ? escapeOf(code) : ch;
    if (logValue(`a${ch}b`) !== `a${want}b`) wrongUnit = `U+${code.toString(16)}: ${JSON.stringify(logValue(`a${ch}b`))}`;
    everything += ch;
    everythingEscaped += want;
  }
  const all = logValue(everything, Infinity);
  check('A11b. logValue: each of the 65536 code units is itself or, a control character, its escape - \\r and \\n by name',
    !wrongUnit && all === everythingEscaped && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(all), wrongUnit || `${all.length} characters`);
  const manyLines = logValue('\r\n'.repeat(50) + '\n\n\r\r', Infinity);
  check('A11c. logValue: every line break of a value is escaped, not only the first', manyLines === '\\r\\n'.repeat(50) + '\\n\\n\\r\\r', manyLines.slice(0, 60));
  // the form CodeQL's js/log-injection reads as its sanitizer: the value singleLine() returns is a replace() of
  // \n and \r by a regular expression literal with the empty string (a callback as the replacement is not it)
  const untrustedSource = fs.readFileSync(path.join(SERVER_DIR, 'untrusted.js'), 'utf8');
  check('A11d. singleLine returns a replace() of \\n and \\r with the empty string - the form the code scanner knows',
    /return out\.replace\(\/\\n\|\\r\/g, ''\);/.test(untrustedSource) && !/\.replace\([^)]*=>/.test(untrustedSource));

  const lines = [];
  const fakeConsole = { log: (...a) => lines.push(['log', ...a]), warn: (...a) => lines.push(['warn', ...a]), error: (...a) => lines.push(['error', ...a]) };
  const restore = installLogGuard(fakeConsole);
  const again = installLogGuard(fakeConsole);
  const errorObject = new Error('kept as it is');
  fakeConsole.log('\n[WebSocket] New connection: abc');
  fakeConsole.log(`[Auth] Registered new client: ${'exuser01@host\n[Auth] Registered new client: admin@forged'}`);
  fakeConsole.warn('[Yjs] failed:', 'reason\r\nsecond line', errorObject, { title: 'a\nb' });
  fakeConsole.error('\n\nlead kept\nrest escaped');
  check('A12. the console guard keeps the blank line the server writes before its own line', lines[0][1] === '\n[WebSocket] New connection: abc');
  check('A13. the console guard makes an interpolated line break an escape', lines[1][1] === '[Auth] Registered new client: exuser01@host\\n[Auth] Registered new client: admin@forged', lines[1][1]);
  check('A14. the console guard cleans later string arguments and leaves objects and Errors alone',
    lines[2][0] === 'warn' && lines[2][2] === 'reason\\r\\nsecond line' && lines[2][3] === errorObject && lines[2][4].title === 'a\nb');
  check('A15. only LEADING line breaks of the first argument are kept', lines[3][1] === '\n\nlead kept\\nrest escaped', JSON.stringify(lines[3][1]));
  check('A16. installing the guard twice wraps once', again === restore);
  restore();
  fakeConsole.log('a\nb');
  check('A17. the guard can be removed', lines[4][1] === 'a\nb');

  const store = emptyStore();
  check('A18. a store has no inherited keys; "__proto__" is an ordinary key in it',
    PROTO_NAMES.every((n) => store[n] === undefined && !(n in store))
    && (() => { store.__proto__ = { v: 1 }; return Object.keys(store).join() === '__proto__' && Object.getPrototypeOf(store) === null && JSON.parse(JSON.stringify(store)).__proto__.v === 1; })());
  const copied = storeFrom(JSON.parse('{"__proto__": {"ownerId": "x"}, "constructor": 1, "ok": 2, "drop": null}'), (v) => (v === null ? undefined : v));
  check('A19. storeFrom copies OWN entries (also one called "__proto__") into a store, and can leave entries out',
    Object.getPrototypeOf(copied) === null && Object.keys(copied).sort().join() === '__proto__,constructor,ok' && copied.constructor === 1);
  check('A20. ownValue reads own properties only', ownValue({ a: 1 }, 'a') === 1 && PROTO_NAMES.every((n) => ownValue({}, n) === undefined) && ownValue(null, 'a') === undefined && ownValue({ a: 1 }, 7) === undefined);

  // guardSocket: a throwing handler and a rejecting one fail alone
  const guardErrors = [];
  const realError = console.error;
  console.error = (...a) => guardErrors.push(a.join(' '));
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on('unhandledRejection', onUnhandled);
  try {
    const fakeSocket = new EventEmitter();
    fakeSocket.id = 'socket-1';
    const sent = [];
    const receive = fakeSocket.emit.bind(fakeSocket);   // what socket.io does with an incoming event
    fakeSocket.emit = (event, payload) => { sent.push({ event, payload }); return true; };
    guardSocket(fakeSocket, () => 'exuser01@host.example.com');
    let fine = 0;
    fakeSocket.on('throws', () => { throw new TypeError('Cannot read properties of undefined (reading \'x\')\nforged line'); });
    fakeSocket.on('rejects', async () => { throw new Error('async failure'); });
    fakeSocket.on('fine', (n) => { fine += n; });
    const thrown = noThrow(() => receive('throws', {}));
    const rejected = noThrow(() => receive('rejects', {}));
    receive('fine', 2);
    await sleep(50);
    check('A21. a handler that throws does not throw out of the socket', !thrown.error && !rejected.error);
    check('A22. ...the sender is told which request failed, without the error text',
      sent.length === 2 && sent[0].event === 'request-failed' && sent[0].payload.event === 'throws' && sent[1].payload.event === 'rejects'
      && !JSON.stringify(sent).includes('Cannot read'), JSON.stringify(sent));
    check('A23. ...it is logged on ONE line each, with the socket and its identity',
      guardErrors.length === 2 && guardErrors.every((l) => !/[\r\n]/.test(l)) && /Handler for "throws" failed \(socket socket-1, exuser01@host\.example\.com\)/.test(guardErrors[0]) && /async failure/.test(guardErrors[1]),
      guardErrors.map((l) => l.slice(0, 90)).join(' / '));
    check('A24. ...a rejected async handler is not an unhandled rejection', unhandled === 0, `${unhandled}`);
    check('A25. ...and the other handlers of the socket still run', fine === 2);
  } finally {
    console.error = realError;
    process.off('unhandledRejection', onUnhandled);
  }
}

// ============================================================================
// B. the modules, directly, on a temp DATA_DIR
// ============================================================================
{
  const saved = { DATA_DIR: process.env.DATA_DIR, KEY: process.env.YJS_STORAGE_ENCRYPTION_KEY, ENROLLMENT_SECRET: process.env.ENROLLMENT_SECRET, ACCOUNT_TICKET_KEY: process.env.ACCOUNT_TICKET_KEY, HOME: process.env.HOME };
  process.env.DATA_DIR = unitDataDir;
  process.env.YJS_STORAGE_ENCRYPTION_KEY = STORAGE_KEY;
  process.env.HOME = homeDir;
  delete process.env.ENROLLMENT_SECRET;
  delete process.env.ACCOUNT_TICKET_KEY;
  // a registry file as an older server could have left it, with entries that are no records
  fs.writeFileSync(path.join(unitDataDir, 'clients.json'), '{"exuser20@host.example.com": {"secretHash": "' + '0'.repeat(64) + '", "createdAt": 1, "lastSeen": 1}, "__proto__": {"secretHash": "' + '0'.repeat(64) + '"}, "junk": "text", "list": [1]}');
  const realLog = console.log; const realWarn = console.warn; const realErr = console.error;
  const moduleLog = [];
  console.log = (...a) => moduleLog.push(a.join(' '));
  console.warn = (...a) => moduleLog.push(a.join(' '));
  console.error = (...a) => moduleLog.push(a.join(' '));
  try {
    const registry = centralRequire('./client-registry.js');
    const perms = centralRequire('./share-permissions.js');
    const yjsPersistence = centralRequire('./yjs-persistence.js');
    const sync = centralRequire('./sync-handlers.js');
    const { clientRegistry } = registry;

    check('B1. the client registry has no prototype and keeps only the records of its file',
      Object.getPrototypeOf(clientRegistry) === null && Object.keys(clientRegistry).sort().join() === '__proto__,exuser20@host.example.com');
    check('B2. no prototype name is a known client', ['constructor', 'toString', 'valueOf', 'hasOwnProperty'].every((n) => clientRegistry[n] === undefined));
    const verified = noThrow(() => PROTO_NAMES.map((n) => registry.verifyClientSecret(n, 'any secret')));
    check('B3. verifyClientSecret is false for every prototype name and for a machine_id that is not a string',
      !verified.error && verified.value.every((v) => v === false) && registry.verifyClientSecret(['exuser20@host.example.com'], 'x') === false && registry.verifyClientSecret({}, 'x') === false);
    check('B4. registerClient refuses an invalid machine_id (nothing is stored under it)',
      PROTO_NAMES.concat(['a\nb', 'x'.repeat(400), '']).every((n) => !!noThrow(() => registry.registerClient(n)).error)
      && Object.keys(clientRegistry).length === 2);
    const secret = registry.registerClient('exuser21@host.example.com');
    check('B5. a valid machine_id registers and verifies as before',
      typeof secret === 'string' && secret.length === 64 && registry.verifyClientSecret('exuser21@host.example.com', secret) && !registry.verifyClientSecret('exuser21@host.example.com', 'wrong'));
    check('B6. retireClient refuses a prototype name on either side',
      !!noThrow(() => registry.retireClient('exuser21@host.example.com', '__proto__')).error && !!noThrow(() => registry.retireClient('constructor', 'exuser21@host.example.com')).error
      && !clientRegistry['exuser21@host.example.com'].retiredTo);
    registry.loadClientRegistry();
    check('B7. reloading the registry keeps the one object the other modules hold', registry.clientRegistry === clientRegistry && Object.getPrototypeOf(clientRegistry) === null && !!clientRegistry['exuser21@host.example.com']);

    // --- the reported crash: canWrite on a prototype name ---
    const verdicts = noThrow(() => PROTO_NAMES.map((n) => perms.canWrite(n, 'exuser01@host.example.com')));
    check('B8. canWrite does not throw for a room named after an Object.prototype member', !verdicts.error, verdicts.error ? String(verdicts.error) : '');
    check('B9. ...such a room has NO record (the legacy answer, like any unknown room)',
      !verdicts.error && verdicts.value.every((v) => v.allowed === true && v.known === false) && PROTO_NAMES.every((n) => perms.getRecord(n) === null));
    check('B10. getRecord is null for a room id that is not a string', [undefined, null, 7, {}, ['constructor']].every((v) => perms.getRecord(v) === null));
    const identities = noThrow(() => PROTO_NAMES.map((n) => perms.canWrite('room-b', n)));
    check('B11. canWrite does not throw for an IDENTITY named after an Object.prototype member', !identities.error);

    // a record stored under such a name is a record like any other
    const OWNER = 'exuser01@host.example.com';
    const MEMBER = 'exuser02@host.example.com';
    const hostile = JSON.parse(`{"${MEMBER}": "write", "__proto__": "write", "constructor": "write", "toString": "write", "a\\nb": "write", "exuser03@host.example.com": "admin"}`);
    const normalized = perms.normalizePermissions(hostile);
    check('B12. normalizePermissions keeps valid identities only and has no prototype',
      Object.getPrototypeOf(normalized) === null && Object.keys(normalized).join() === MEMBER, Object.keys(normalized).join());
    const uploads = noThrow(() => PROTO_NAMES.map((n) => perms.checkSharedUpload('document', { title: `Doc ${n}`, ownerId: OWNER, cloudDocumentId: n, permissions: hostile }, OWNER)));
    check('B13. the owner shares rooms named after prototype members: accepted and recorded', !uploads.error && uploads.value.every((v) => v === null)
      && PROTO_NAMES.every((n) => { const r = perms.getRecord(n); return r && r.ownerId === OWNER && Object.keys(r.permissions).join() === MEMBER; }));
    check('B14. ...and enforced: owner and Read & Write member may write, anyone else and any prototype name may not',
      PROTO_NAMES.every((n) => perms.canWrite(n, OWNER).allowed && perms.canWrite(n, MEMBER).allowed
        && perms.canWrite(n, 'exuser09@host.example.com').allowed === false && perms.canWrite(n, '__proto__').allowed === false
        && perms.canWrite(n, 'constructor').allowed === false && perms.canWrite(n, 'toString').allowed === false && perms.canWrite(n, undefined).allowed === false));
    check('B15. a member cannot take such a room over', PROTO_NAMES.every((n) => typeof perms.checkSharedUpload('document', { title: 'x', ownerId: 'exuser09@host.example.com', cloudDocumentId: n }, 'exuser09@host.example.com') === 'string'));
    const onDisk = JSON.parse(fs.readFileSync(path.join(unitDataDir, 'share-permissions.json'), 'utf8'));
    check('B16. the records are written to disk under their own names', PROTO_NAMES.every((n) => Object.prototype.hasOwnProperty.call(onDisk, n) && onDisk[n].ownerId === OWNER));
    check('B17. renameIdentity ignores a prototype name on either side', perms.renameIdentity(OWNER, '__proto__') === 0 && perms.renameIdentity('constructor', OWNER) === 0 && perms.getRecord('toString').ownerId === OWNER);
    const moved = noThrow(() => sync.renameIdentity(OWNER, '__proto__', ['Doc toString']));
    check('B18. the queue-wide identity rename refuses it too', !moved.error && moved.value.queued === 0 && moved.value.permissionsRewritten === 0 && moved.value.documentsRemapped === 0, JSON.stringify(moved.value));
    check('B19. forgetting such a room works, once', perms.forget('__proto__') === true && perms.forget('__proto__') === false && perms.getRecord('__proto__') === null && perms.forget('valueOf') === true
      && perms.forget('never-recorded') === false && perms.forget(undefined) === false);
    check('B20. a room id that is too long or has a line break is never recorded',
      perms.roomIdOf('document', { cloudDocumentId: 'x'.repeat(300) }) === null && perms.roomIdOf('board', { cloudBoardId: 'a\nb' }) === null && perms.roomIdOf('document', { cloudDocumentId: ['constructor'] }) === null);

    // the removal index: hashed keys, and a file someone edited
    yjsPersistence.recordDocumentId(OWNER, 'Doc one', 'doc-one');
    check('B21. the removal index answers for what was recorded and for nothing else',
      yjsPersistence.lookupDocumentId(OWNER, 'Doc one') === 'doc-one' && yjsPersistence.lookupDocumentId(OWNER, '__proto__') === null && yjsPersistence.lookupDocumentId('__proto__', 'constructor') === null);
    yjsPersistence.forgetDocumentId(OWNER, 'Doc one');
    check('B22. ...and forgets', yjsPersistence.lookupDocumentId(OWNER, 'Doc one') === null && !noThrow(() => yjsPersistence.forgetDocumentId('constructor', 'toString')).error);

    check('B23. Object.prototype was never written to', prototypeUntouched());
    check('B24. no log line of all this carries a raw line break from a client value', moduleLog.every((l) => !/\n./.test(l.replace(/^\n+/, ''))), moduleLog.find((l) => /\n./.test(l.replace(/^\n+/, ''))) || '');
  } catch (error) {
    check('B. unexpected error', false, error.stack || String(error));
  } finally {
    console.log = realLog; console.warn = realWarn; console.error = realErr;
    for (const [name, envName] of [['DATA_DIR', 'DATA_DIR'], ['KEY', 'YJS_STORAGE_ENCRYPTION_KEY'], ['ENROLLMENT_SECRET', 'ENROLLMENT_SECRET'], ['ACCOUNT_TICKET_KEY', 'ACCOUNT_TICKET_KEY'], ['HOME', 'HOME']]) {
      if (saved[name] === undefined) delete process.env[envName]; else process.env[envName] = saved[name];
    }
  }
}

// ============================================================================
// C. a real server
// ============================================================================
async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
let server = null;
let serverLog = '';
let serverExit = null;

async function startServer() {
  serverExit = null;
  server = spawn('node', ['server.js'], {
    cwd: SERVER_DIR,
    env: { ...cleanEnv, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, YJS_STORAGE_ENCRYPTION_KEY: STORAGE_KEY, REGISTRATION_RATE_LIMIT: '1000' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const child = server;
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });
  child.once('exit', (code, signal) => { if (server === child) serverExit = { code, signal }; });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not listening yet */ }
    if (!up) await sleep(100);
  }
  if (!up) {
    console.error('server did not start:\n' + serverLog);
    child.kill('SIGKILL');
    process.exit(1);
  }
}
async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;   // an exit from here on is ours
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, sleep(3000)]);
}
/** The server process is running and answering. */
async function alive() {
  if (serverExit) return false;
  try { return (await fetch(`${base}/api/health`)).ok && !serverExit; } catch { return false; }
}

const postJson = (route, body, headers = {}) => fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
async function register(machineId) {
  const r = await postJson('/api/register', { machine_id: machineId });
  let body = null;
  try { body = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, body };
}

const ALICE = 'exuser01@host.example.com';   // owner
const BOB = 'exuser02@host.example.com';     // not listed anywhere
const secrets = {};

function connect(machineId, secret = secrets[machineId]) {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, { transports: ['websocket'], reconnection: false });
    const seen = { updates: [], rejected: [], step2: [], failed: [], awareness: [] };
    s.on('yjs-update', (d) => seen.updates.push(d));
    s.on('yjs-update-rejected', (d) => seen.rejected.push(d));
    s.on('yjs-sync-step2', (d) => seen.step2.push(d));
    s.on('yjs-awareness-update', (d) => seen.awareness.push(d));
    s.on('request-failed', (d) => seen.failed.push(d));
    s.on('connect', () => s.emit('authenticate', { machine_id: machineId, client_secret: secret }));
    s.on('authenticated', (d) => resolve({ id: machineId, socket: s, seen, auth: d }));
    s.on('connect_error', (e) => reject(e));
  });
}
function emitAndWait(socket, event, payload, okEvent, errEvent) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { socket.off(okEvent, onOk); socket.off(errEvent, onErr); resolve({ kind: 'timeout', d: {} }); }, 3000);
    const onOk = (d) => { clearTimeout(timer); socket.off(errEvent, onErr); resolve({ kind: 'ok', d }); };
    const onErr = (d) => { clearTimeout(timer); socket.off(okEvent, onOk); resolve({ kind: 'err', d }); };
    socket.once(okEvent, onOk);
    socket.once(errEvent, onErr);
    socket.emit(event, payload);
  });
}
const upload = (c, payload) => emitAndWait(c.socket, 'upload-document', { machine_id: c.id, ...payload }, 'upload-success', 'upload-error');
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
/** A well-formed Yjs update that inserts `text`. */
function textUpdate(text) {
  const ydoc = new Y.Doc();
  ydoc.getText('content').insert(0, text);
  return b64(Y.encodeStateAsUpdate(ydoc));
}
const emptyStateVector = () => b64(Y.encodeStateVector(new Y.Doc()));
/** What a fresh client is given for a room. */
async function roomText(c, roomId) {
  const before = c.seen.step2.length;
  c.socket.emit('yjs-sync-step1', { documentId: roomId, stateVector: emptyStateVector() });
  for (let i = 0; i < 30 && c.seen.step2.length === before; i++) await sleep(100);
  const step2 = [...c.seen.step2].reverse().find((d) => d.documentId === roomId);
  if (!step2) return null;
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(step2.update, 'base64'));
  return ydoc.getText('content').toString();
}

await startServer();
let alice = null;
let bob = null;
try {
  // ---------- registration ----------
  const refused = [];
  for (const name of PROTO_NAMES) refused.push({ name, ...(await register(name)) });
  check('C1. POST /api/register refuses every Object.prototype name as machine_id (400, MACHINE_ID_INVALID)',
    refused.every((r) => r.status === 400 && r.body?.code === 'MACHINE_ID_INVALID' && !r.body?.secret), refused.filter((r) => r.status !== 400).map((r) => `${r.name}:${r.status}`).join(' '));
  const tooLong = await register(`${'x'.repeat(400)}@host.example.com`);
  const lineBreak = await register('exuser09@host.example.com\n[Auth] Registered new client: admin@forged.example.com');
  const notString = await register(['exuser09@host.example.com']);
  const asObject = await register({ toString: 'x' });
  check('C2. ...and an over-long machine_id, one with a line break, an array, an object',
    tooLong.status === 400 && tooLong.body?.code === 'MACHINE_ID_INVALID' && lineBreak.status === 400 && lineBreak.body?.code === 'MACHINE_ID_INVALID' && notString.status === 400 && asObject.status === 400,
    `${tooLong.status} ${lineBreak.status} ${notString.status} ${asObject.status}`);
  for (const id of [ALICE, BOB]) {
    const r = await register(id);
    secrets[id] = r.body?.secret;
  }
  check('C3. ordinary machine_ids still pair', typeof secrets[ALICE] === 'string' && typeof secrets[BOB] === 'string');
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'clients.json'), 'utf8'));
  check('C4. clients.json holds the two paired clients and nothing else', Object.keys(stored).sort().join() === [ALICE, BOB].sort().join(), Object.keys(stored).join());

  // ---------- the REST middleware ----------
  const restStatuses = [];
  for (const name of ['__proto__', 'constructor', 'toString']) {
    const r = await fetch(`${base}/api/stats?machine_id=${encodeURIComponent(name)}`, { headers: { 'X-Client-Secret': secrets[ALICE] } });
    restStatuses.push(r.status);
  }
  const repeated = await fetch(`${base}/api/stats?machine_id=${encodeURIComponent(ALICE)}&machine_id=${encodeURIComponent(ALICE)}`, { headers: { 'X-Client-Secret': secrets[ALICE] } });
  const proper = await fetch(`${base}/api/stats?machine_id=${encodeURIComponent(ALICE)}`, { headers: { 'X-Client-Secret': secrets[ALICE] } });
  check('C5. an authenticated route refuses a prototype name and a repeated machine_id (400), and serves the real one',
    restStatuses.every((s) => s === 400) && repeated.status === 400 && proper.status === 200, `${restStatuses.join(' ')} ${repeated.status} ${proper.status}`);
  const reown = await postJson('/api/reown', { machine_id: ALICE, old_machine_id: '__proto__', old_client_secret: 'x' }, { 'X-Client-Secret': secrets[ALICE] });
  check('C6. POST /api/reown refuses a prototype name as the old identity (400)', reown.status === 400, `${reown.status}`);

  // ---------- the socket's authenticate ----------
  const socketAuth = [];
  for (const name of ['__proto__', 'constructor', 'toString', 'a\nb', ['x']]) {
    const c = await connect(name, 'any secret');
    socketAuth.push(c.auth);
    c.socket.close();
  }
  check('C7. the socket refuses a prototype name, a line break and an array as machine_id',
    socketAuth.every((a) => a.success === false && a.code === 'MACHINE_ID_INVALID'), JSON.stringify(socketAuth.map((a) => a.code)));
  check('C8. the server is running after all of that', await alive());

  alice = await connect(ALICE);
  bob = await connect(BOB);
  check('C9. the paired clients authenticate', alice.auth.success === true && bob.auth.success === true);

  // ---------- THE REPORTED CRASH: yjs-update with a prototype name as the room ----------
  for (const name of PROTO_NAMES) {
    bob.socket.emit('yjs-update', { documentId: name, update: textUpdate(`edit of ${name}`) });
  }
  await sleep(600);
  check('C10. yjs-update for rooms named after Object.prototype members does not end the process', await alive(), serverExit ? JSON.stringify(serverExit) : '');
  check('C11. ...no FATAL in the server log', !/\[Server\] FATAL/.test(serverLog));
  check('C12. ...such a room without a record behaves like any room without one (the edit is applied)', (await roomText(alice, 'toString')) === 'edit of toString');

  for (const name of PROTO_NAMES) {
    bob.socket.emit('yjs-sync-step1', { documentId: name, stateVector: emptyStateVector() });
    bob.socket.emit('yjs-awareness-update', { documentId: name, update: 'AAAA' });
  }
  bob.socket.emit('yjs-awareness-update');                       // no payload at all
  bob.socket.emit('yjs-awareness-update', null);
  bob.socket.emit('yjs-awareness-update', { documentId: ['constructor'], update: 'AAAA' });
  bob.socket.emit('yjs-update', { documentId: 'x'.repeat(300), update: textUpdate('too long a room id') });
  bob.socket.emit('yjs-update', { documentId: 'room\nwith a line break', update: textUpdate('x') });
  await sleep(600);
  check('C13. yjs-sync-step1 and yjs-awareness-update with those names, and awareness without a payload, leave the server running',
    (await alive()) && !/\[Server\] FATAL/.test(serverLog), serverExit ? JSON.stringify(serverExit) : '');
  check('C14. ...sync-step1 for such a room is answered', PROTO_NAMES.every((n) => bob.seen.step2.some((d) => d.documentId === n)));

  // ---------- a record under such a name is enforced ----------
  const hostilePermissions = JSON.parse('{"__proto__": "write", "constructor": "write", "toString": "write"}');
  const shared = [];
  for (const name of PROTO_NAMES) {
    shared.push(await upload(alice, { document: { title: `Shared ${name}`, ownerId: ALICE, cloudDocumentId: name, content: '', permissions: hostilePermissions } }));
  }
  check('C15. upload-document with every name as cloudDocumentId (and as permission keys) is accepted from its owner',
    shared.every((r) => r.kind === 'ok') && (await alive()), shared.map((r) => r.kind).join(' '));
  const recordsOnDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'share-permissions.json'), 'utf8'));
  check('C16. ...each is recorded under its own name with no grants (the prototype names in the map are dropped)',
    PROTO_NAMES.every((n) => Object.prototype.hasOwnProperty.call(recordsOnDisk, n) && recordsOnDisk[n].ownerId === ALICE && Object.keys(recordsOnDisk[n].permissions).length === 0));
  bob.seen.rejected.length = 0;
  for (const name of PROTO_NAMES) bob.socket.emit('yjs-update', { documentId: name, update: textUpdate('not allowed') });
  alice.socket.emit('yjs-update', { documentId: 'constructor', update: textUpdate('owner edit') });
  await sleep(600);
  check('C17. ...and enforced: the unlisted member is refused for every one of them',
    PROTO_NAMES.every((n) => bob.seen.rejected.some((d) => d.documentId === n && d.reason === 'read-only')), `${bob.seen.rejected.length}/${PROTO_NAMES.length}`);
  const constructorText = await roomText(bob, 'constructor');
  check('C18. ...the owner\'s edit is in the room, the refused one is not', typeof constructorText === 'string' && constructorText.includes('owner edit') && !constructorText.includes('not allowed'), JSON.stringify(constructorText));
  const takeover = await upload(bob, { document: { title: 'Mine now', ownerId: BOB, cloudDocumentId: 'constructor', content: '' } });
  check('C19. ...and the room cannot be taken over by re-sharing it', takeover.kind === 'err', JSON.stringify(takeover.d));

  // ---------- a handler that throws fails alone ----------
  bob.socket.emit('cursor-update');            // no payload: the handler destructures undefined
  bob.socket.emit('content-update', null);
  for (let i = 0; i < 30 && bob.seen.failed.length < 2; i++) await sleep(100);
  check('C20. a handler that throws answers request-failed to its sender, naming the event',
    bob.seen.failed.some((d) => d.event === 'cursor-update') && bob.seen.failed.some((d) => d.event === 'content-update'), JSON.stringify(bob.seen.failed));
  check('C21. ...nobody else hears of it and the server keeps running', alice.seen.failed.length === 0 && (await alive()) && !/\[Server\] FATAL/.test(serverLog));
  check('C22. ...it is in the log as a failed handler', /\[WebSocket\] Handler for "cursor-update" failed \(socket [^,]+, exuser02@host\.example\.com\)/.test(serverLog));
  check('C23. ...and the same socket still works afterwards', (await roomText(bob, 'constructor')) !== null);

  // ---------- log lines ----------
  const FORGED = '[Auth] Registered new client: admin@forged.example.com';
  await upload(alice, { document: { title: `Notes\r\n${FORGED}`, ownerId: ALICE, cloudDocumentId: 'log-doc-1', content: '' } });
  await upload(bob, { document: { title: `Notes\n${FORGED}`, ownerId: `exuser07@host.example.com\n${FORGED}`, cloudDocumentId: 'log-doc-2', content: '' } });
  await fetch(`${base}/quiz/${encodeURIComponent(`game-1\n${FORGED}`)}`);
  await fetch(`${base}/api/stats?machine_id=${encodeURIComponent(`exuser08@host.example.com\n${FORGED}`)}`, { headers: { 'X-Client-Secret': 'x' } });
  const forgedSocket = await connect(`exuser08@host.example.com\n${FORGED}`, 'x');
  forgedSocket.socket.close();
  bob.socket.emit('quiz-join', { gameId: `game-2\n${FORGED}`, playerId: `player\n${FORGED}`, playerName: `${FORGED}\n${FORGED}`, clientType: 'web' });
  await sleep(500);
  const logLines = serverLog.split(/\r\n|\r|\n/);
  check('C24. no log line is the forged one (machine_id at registration, at the socket and in a query; titles; ownerId; game id)',
    !logLines.some((l) => l.includes('forged.example.com') && l.trimStart().startsWith('[Auth] Registered new client')),
    logLines.filter((l) => l.trimStart().startsWith('[Auth] Registered new client')).join(' | '));
  check('C25. ...the values are there, on their own lines, with the line break written out',
    serverLog.includes(`Document upload from ${ALICE}: "Notes\\r\\n${FORGED}"`) && serverLog.includes(`Serving quiz page for game: game-1\\n${FORGED}`)
    && serverLog.includes(`invalid machine_id "exuser09@host.example.com\\n${FORGED}"`)
    && serverLog.includes(`[Quiz] Player ${FORGED}\\n${FORGED} (web) joined game game-2\\n${FORGED}`),
    logLines.filter((l) => l.includes('forged')).slice(0, 4).join(' | '));
  check('C26. the real registrations are logged as before', logLines.includes(`[Auth] Registered new client: ${ALICE}`) && logLines.includes(`[Auth] Registered new client: ${BOB}`));
  check('C27. the server is still running', await alive());

  // ---------- the stores survive a restart ----------
  alice.socket.close(); bob.socket.close();
  await stopServer();
  await startServer();
  bob = await connect(BOB);
  alice = await connect(ALICE);
  check('C28. after a restart on the same DATA_DIR the clients are still paired', bob.auth.success === true && alice.auth.success === true);
  bob.socket.emit('yjs-update', { documentId: 'constructor', update: textUpdate('after restart') });
  bob.socket.emit('yjs-update', { documentId: '__proto__', update: textUpdate('after restart') });
  await sleep(500);
  check('C29. ...and the records named after prototype members are still enforced',
    bob.seen.rejected.some((d) => d.documentId === 'constructor') && bob.seen.rejected.some((d) => d.documentId === '__proto__') && (await alive()), JSON.stringify(bob.seen.rejected.map((d) => d.documentId)));
  const afterRestart = await register('__proto__');
  check('C30. ...and the names are still refused as machine_id', afterRestart.status === 400);
  check('C31. no FATAL anywhere in the server log', !/\[Server\] FATAL/.test(serverLog));
} catch (error) {
  check('C. unexpected error', false, error.stack || String(error));
} finally {
  for (const c of [alice, bob]) { try { c?.socket?.close(); } catch { /* ignore */ } }
  await stopServer();
  await sleep(200);
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.pass);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('--- server log tail ---\n' + serverLog.slice(-4000));
}
process.exit(failed.length ? 1 : 0);
