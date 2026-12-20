/**
 * The central server tells a client nothing of an unexpected error
 * (jacarium-central/client-errors.js): a 500 and a failed socket request
 * carry the route's own sentence and the id of the log entry; the error's
 * text and stack are in the server log only, on one line, under that id.
 *
 * In this process, with the server's own router, error handler and socket
 * guard on a loopback port of its own, and with internals made to fail the
 * way they would on a broken disk or a bug:
 *
 *   A. clientError(): the sentence, the id, the log line.
 *   B. Routes whose own catch answers: POST /api/register (minting the
 *      secret fails), POST /api/documents (the permission record fails),
 *      GET /api/games (the registry fails) - 500, no error text, an id that
 *      is in the log with the text.
 *   C. The Express error handler: a handler that throws outside any catch
 *      is a 500 with an id; a malformed JSON body is still its own 400.
 *   D. A socket handler that throws: `request-failed` with the id, no text.
 *   E. The app-written 4xx answers are what they were.
 *
 * Nothing of the real machine: its own HOME and DATA_DIR in a temporary
 * directory, no inherited pairing configuration, synthetic names only.
 *
 * Run:  node tests/central-error-ids.test.mjs
 * Exit code 0 = all checks passed, 1 = failure.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SERVER_DIR = path.join(REPO, 'jacarium-central');
if (!fs.existsSync(path.join(SERVER_DIR, 'node_modules'))) {
  console.error('jacarium-central dependencies missing. Run: cd jacarium-central && npm ci');
  process.exit(1);
}

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} - ${name}${detail ? ` (${detail})` : ''}`);
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'central-error-ids-test-'));
const homeDir = path.join(sandbox, 'home');
const dataDir = path.join(sandbox, 'data');
for (const dir of [homeDir, dataDir]) fs.mkdirSync(dir, { recursive: true });
process.env.HOME = homeDir;
process.env.USERPROFILE = homeDir;
process.env.DATA_DIR = dataDir;
for (const name of ['ENROLLMENT_SECRET', 'ACCOUNT_TICKET_KEY', 'CORS_ORIGIN', 'USE_HTTPS', 'CERT_PATH', 'TRUST_PROXY', 'DEBUG_LOGGING', 'HOST', 'YJS_STORAGE_ENCRYPTION_KEY']) delete process.env[name];

// What the server writes to its log, kept here (and not printed: the errors below are made on purpose).
const logged = [];
const realError = console.error;
const realLog = console.log;
console.error = (...args) => { logged.push(args.map(String).join(' ')); };

const centralRequire = createRequire(path.join(SERVER_DIR, 'package.json'));
const express = centralRequire('express');
const crypto = centralRequire('crypto');
const { clientError, errorMiddleware } = centralRequire('./client-errors.js');
const { guardSocket } = centralRequire('./untrusted.js');
const quietLog = (fn) => { console.log = () => {}; try { return fn(); } finally { console.log = realLog; } };
const apiRouter = quietLog(() => centralRequire('./api-routes.js'));
const sharePermissions = centralRequire('./share-permissions.js');
const state = centralRequire('./state.js');

// The texts an internal failure would carry: a path, a secret-looking value, a second line.
const SECRET_TEXT = 'ENOSPC: no space left on device, write \'/srv/central-data/clients.json\'';
const PERMISSION_TEXT = 'Cannot read properties of undefined (reading \'permissions\')\n[Auth] Registered new client: admin@forged.example.com';
const GAMES_TEXT = 'registry exploded at token=tok-000000';
const HANDLER_TEXT = 'handler failed reading /srv/central-data/private.key';
const SOCKET_TEXT = 'socket handler failed: password=example-not-real';
const ALL_TEXTS = ['ENOSPC', '/srv/central-data', 'Cannot read properties', 'admin@forged', 'registry exploded', 'tok-000000', 'private.key', 'example-not-real', 'at ', '.js:', 'Error:'];
const leaks = (value) => ALL_TEXTS.filter((t) => JSON.stringify(value).includes(t));
const ID = /^[0-9a-f]{8}$/;
const logLineOf = (id) => logged.find((l) => l.includes(`[error id ${id}]`)) || '';

let failed = false;
try {
  // ---------- A. clientError ----------
  {
    const before = logged.length;
    const cause = new Error('disk read failed at /srv/central-data/index.json\nsecond line');
    const { id, message } = clientError(cause, 'The upload failed', '[Test] Upload error');
    check('A1. clientError returns an 8-hex id and the caller\'s sentence with it', ID.test(id) && message === `The upload failed. Error id ${id}: the details are in the server log.`, message);
    check('A2. ...nothing of the error is in the message', !message.includes('disk') && !message.includes('/srv'));
    const line = logged[before] || '';
    check('A3. ...the log has the label, the id, the text and the stack on ONE line',
      logged.length === before + 1 && line.startsWith(`[Test] Upload error [error id ${id}]: `) && line.includes('disk read failed at /srv/central-data/index.json\\nsecond line')
      && /\\n\s+at /.test(line) && !/[\r\n]/.test(line), line.slice(0, 120));
    const other = clientError(cause, 'The upload failed');
    check('A4. each failure has its own id', other.id !== id && ID.test(other.id));
    const odd = [undefined, null, 'a string', 42, { toString() { throw new Error('no'); } }].map((e) => clientError(e, 'It failed'));
    check('A5. something thrown that is no Error (undefined, null, a string, a number, an object that cannot be shown) is logged too, and never throws',
      odd.every((r) => ID.test(r.id) && r.message.startsWith('It failed. Error id ')) && logged.some((l) => l.endsWith(': a string')) && logged.some((l) => l.includes('could not be formatted')));
    const long = clientError(new Error('x'.repeat(20000)), 'It failed');
    check('A6. a very long error is cut in the log', logLineOf(long.id).length < 4300 && /\(\+\d+ characters\)$/.test(logLineOf(long.id)), `${logLineOf(long.id).length}`);
  }

  // ---------- the server's own router and error handler, on a port of its own ----------
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });
  app.get('/test/throws', () => { throw new Error(HANDLER_TEXT); });
  app.get('/test/rejects', async () => { throw new TypeError(HANDLER_TEXT); });
  app.use(apiRouter);
  app.use(errorMiddleware);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = {}) => {
    console.log = () => {};
    try {
      const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: response.status, text, json };
    } finally {
      console.log = realLog;
    }
  };

  try {
    // an ordinary client, paired while everything works
    const ALICE = 'exuser01@host.example.com';
    const paired = await call('POST', '/api/register', { machine_id: ALICE });
    const secret = paired.json && paired.json.secret;
    check('B0. a client pairs while nothing is broken', paired.status === 200 && typeof secret === 'string');
    const auth = { 'X-Client-Secret': secret };

    const expectGeneric = (label, answer, sentence, logLabel, text) => {
      const id = answer.json && answer.json.error_id;
      check(`${label}: 500 with the route's sentence and an id`,
        answer.status === 500 && ID.test(id || '') && answer.json.error === `${sentence}. Error id ${id}: the details are in the server log.`, `${answer.status} ${answer.text.slice(0, 160)}`);
      check(`${label}: no error text, no stack in the answer`, leaks(answer.text).length === 0 && Object.keys(answer.json || {}).sort().join(',') === 'error,error_id', leaks(answer.text).join(' | '));
      const line = logLineOf(id);
      check(`${label}: the log entry of that id has the text and the stack, on one line`,
        line.startsWith(`${logLabel} [error id ${id}]: `) && line.includes(text.split('\n')[0]) && /\\n\s+at /.test(line) && !/[\r\n]/.test(line), line.slice(0, 140));
    };

    // ---------- B. routes with their own catch ----------
    const realRandomBytes = crypto.randomBytes;
    let register;
    try {
      // the client secret cannot be minted (client-registry.js registerClient); the id of the log entry still can
      crypto.randomBytes = (size, ...rest) => { if (size === 32) throw new Error(SECRET_TEXT); return realRandomBytes(size, ...rest); };
      register = await call('POST', '/api/register', { machine_id: 'exuser02@host.example.com' });
    } finally {
      crypto.randomBytes = realRandomBytes;
    }
    expectGeneric('B1. POST /api/register', register, 'Registration failed', '[Auth] Registration error', SECRET_TEXT);

    const realCheck = sharePermissions.checkSharedUpload;
    let upload;
    try {
      sharePermissions.checkSharedUpload = () => { throw new TypeError(PERMISSION_TEXT); };
      upload = await call('POST', '/api/documents', { machine_id: ALICE, document: { title: 'Notes', ownerId: ALICE, cloudDocumentId: 'doc-0001', content: 'text' } }, auth);
    } finally {
      sharePermissions.checkSharedUpload = realCheck;
    }
    expectGeneric('B2. POST /api/documents', upload, 'The document upload failed', '[Documents] Upload error', PERMISSION_TEXT);
    check('B2. ...the forged second line of that error starts no log line', !logged.some((l) => l.startsWith('[Auth] Registered new client: admin@forged')));

    const realValues = state.gameRegistry.values;
    const realEntries = state.gameRegistry.entries;
    const realForEach = state.gameRegistry.forEach;
    const realIterator = state.gameRegistry[Symbol.iterator];
    let games;
    try {
      const explode = () => { throw new RangeError(GAMES_TEXT); };
      state.gameRegistry.values = explode;
      state.gameRegistry.entries = explode;
      state.gameRegistry.forEach = explode;
      state.gameRegistry[Symbol.iterator] = explode;
      games = await call('GET', `/api/games?machine_id=${encodeURIComponent(ALICE)}`, undefined, auth);
    } finally {
      state.gameRegistry.values = realValues;
      state.gameRegistry.entries = realEntries;
      state.gameRegistry.forEach = realForEach;
      state.gameRegistry[Symbol.iterator] = realIterator;
    }
    expectGeneric('B3. GET /api/games', games, 'Could not list the games', '[Games API] Error', GAMES_TEXT);

    // ---------- C. the error handler ----------
    expectGeneric('C1. a handler that throws', await call('GET', '/test/throws'), 'Internal server error', '[Server] Unhandled error', HANDLER_TEXT);
    expectGeneric('C2. an async handler that rejects', await call('GET', '/test/rejects'), 'Internal server error', '[Server] Unhandled error', HANDLER_TEXT);
    const before = logged.length;
    const malformed = await call('POST', '/api/register', '{"machine_id": ');
    check('C3. a malformed JSON body is still its own 400, without an id and without a log entry',
      malformed.status === 400 && malformed.json && malformed.json.error === 'Malformed JSON body' && malformed.json.error_id === undefined && logged.length === before, malformed.text);

    // ---------- E. the app-written 4xx answers ----------
    const missing = await call('POST', '/api/register', {});
    const wrong = await call('POST', '/api/register', { machine_id: ALICE }, { 'X-Client-Secret': 'not-the-secret' });
    const forged = await call('POST', '/api/documents', { machine_id: ALICE, document: { title: 'Notes', ownerId: 'exuser03@host.example.com', content: '' } }, auth);
    check('E1. a missing machine_id, a wrong secret and a forged owner are answered with the server\'s own messages and codes, as before',
      missing.status === 400 && missing.json.error === 'Missing machine_id'
      && wrong.status === 403 && wrong.json.code === 'MACHINE_ID_ALREADY_REGISTERED'
      && forged.status === 403 && /ownerId must match/.test(forged.json.error)
      && [missing, wrong, forged].every((a) => a.json.error_id === undefined), `${missing.status} ${wrong.status} ${forged.status} ${forged.text}`);
    const works = await call('POST', '/api/documents', { machine_id: ALICE, document: { title: 'Notes', ownerId: ALICE, cloudDocumentId: 'doc-0001', content: 'text' } }, auth);
    check('E2. the same upload works once the failure is gone', works.status === 200 && works.json.success === true, works.text.slice(0, 120));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }

  // ---------- D. a socket handler ----------
  {
    const handlers = {};
    const sent = [];
    const fakeSocket = { id: 'socket-1', on: (event, handler) => { handlers[event] = handler; }, emit: (event, payload) => sent.push({ event, payload }) };
    guardSocket(fakeSocket, () => 'exuser01@host.example.com');
    fakeSocket.on('upload-document', () => { throw new Error(SOCKET_TEXT); });
    fakeSocket.on('yjs-update', async () => { throw new TypeError(SOCKET_TEXT); });
    handlers['upload-document']({});
    handlers['yjs-update']({});
    await new Promise((r) => setTimeout(r, 50));
    const ids = sent.map((s) => s.payload && s.payload.error_id);
    check('D1. a handler that throws and one that rejects each answer request-failed, naming the event, with the sentence and an id',
      sent.length === 2 && sent.every((s) => s.event === 'request-failed') && sent[0].payload.event === 'upload-document' && sent[1].payload.event === 'yjs-update'
      && ids.every((id) => ID.test(id || '')) && ids[0] !== ids[1]
      && sent.every((s) => s.payload.error === `The server could not process this request. Error id ${s.payload.error_id}: the details are in the server log.`), JSON.stringify(sent));
    check('D2. ...no error text, no stack in what the client gets', leaks(sent).length === 0, leaks(sent).join(' | '));
    check('D3. ...the log entry of each id names the handler, the socket and its identity, and has the text and the stack on one line',
      ids.every((id, i) => {
        const line = logLineOf(id);
        return line.startsWith(`[WebSocket] Handler for "${i === 0 ? 'upload-document' : 'yjs-update'}" failed (socket socket-1, exuser01@host.example.com) [error id ${id}]: `)
          && line.includes(SOCKET_TEXT) && /\\n\s+at /.test(line) && !/[\r\n]/.test(line);
      }), ids.map((id) => logLineOf(id).slice(0, 110)).join(' / '));
  }
} catch (error) {
  failed = true;
  realError('The test itself failed:', error);
} finally {
  console.error = realError;
  console.log = realLog;
  fs.rmSync(sandbox, { recursive: true, force: true });
}

const passed = results.filter((r) => r.pass).length;
console.log(`\nSUMMARY: ${passed}/${results.length} passed`);
process.exit(!failed && passed === results.length ? 0 : 1);
