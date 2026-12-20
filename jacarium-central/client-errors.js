/**
 * What a client is told when something unexpected failed.
 *
 * The text of an error this server did not write itself (a library's
 * message, a path of the data directory, a fragment of another client's
 * payload inside a TypeError) is for the server's log, not for the answer:
 * the reader is any paired client, not the server's operator. clientError()
 * writes the error with its stack to the log under a short id, on one line
 * (untrusted.js logValue), and returns the sentence the client gets instead:
 * the route's own description of what failed and the id to find the log
 * entry with. The same idea as the backend's client_errors.py.
 *
 * Messages this server writes for the client on purpose (a refused upload,
 * a missing field, a wrong secret - the 4xx answers) are not unexpected and
 * do not go through here.
 */

const crypto = require('crypto');
const { logValue } = require('./untrusted');

const MAX_LOGGED_ERROR_LENGTH = 4000;

/**
 * Log `error` and return { id, message } for the client.
 *
 * `publicMessage` is the caller's own sentence, without a full stop ("The
 * document upload failed"); `logLabel` starts the log line ("[Documents]
 * Upload error"). Nothing of the error is in the result.
 */
function clientError(error, publicMessage, logLabel = '[Server] Error') {
  const id = crypto.randomBytes(4).toString('hex');
  let detail;
  try {
    detail = error && error.stack ? String(error.stack) : String(error);
  } catch {
    detail = '(the error could not be formatted)';   // a broken toString must not hide the failure
  }
  console.error(`${logLabel} [error id ${id}]: ${logValue(detail, MAX_LOGGED_ERROR_LENGTH)}`);
  return { id, message: `${publicMessage}. Error id ${id}: the details are in the server log.` };
}

/** Answer a request with 500: the caller's sentence and the id of the log entry. */
function sendServerError(res, error, publicMessage, logLabel) {
  const { id, message } = clientError(error, publicMessage, logLabel);
  return res.status(500).json({ error: message, error_id: id });
}

/**
 * The Express error handler: a body the JSON parser refuses (400, or 413
 * over the limit), and a throw or a rejected promise in a handler. Always
 * JSON, with the error's own status; never Express's default HTML page,
 * which carries the stack trace. A 5xx is answered through clientError().
 */
// eslint-disable-next-line no-unused-vars -- Express selects the error handler by its four parameters
function errorMiddleware(err, req, res, next) {
  const status = Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) {
    const { id, message } = clientError(err, 'Internal server error', '[Server] Unhandled error');
    return res.status(status).json({ error: message, error_id: id });
  }
  const message = err.type === 'entity.parse.failed' ? 'Malformed JSON body'
    : err.type === 'entity.too.large' ? 'Request body too large'
      : (err.expose && err.message) || 'Bad request';
  return res.status(status).json({ error: message });
}

module.exports = { clientError, sendServerError, errorMiddleware };
