/**
 * The backend's diagnostics routes kept up for a frame test, on a loopback
 * port the system picks (tests/helpers/diagnostics-api.py --serve): for a
 * page that asks the backend on every sort, search and page (System > Open
 * Files, POST /sosreport_open_files) and expects the answer at once, where
 * one Python process per request (diagnostics-api.py --path) is too slow.
 *
 *   const api = await startDiagnosticsApi(PYTHON, REPO);
 *   await context.route('http://localhost:8080/sosreport_open_files', api.route);
 *   ...
 *   api.stop();
 *
 * The server runs the real routes over whatever directory the request
 * names (a synthetic fixture), listens on 127.0.0.1 only and ends when its
 * stdin closes, so a test that dies leaves nothing behind. Never the
 * user's own backend on :8080.
 */
import path from 'node:path';
import { spawn } from 'node:child_process';

export async function startDiagnosticsApi(python, repo) {
  const child = spawn(python, ['-I', path.join(repo, 'tests', 'helpers', 'diagnostics-api.py'), '--serve'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const port = await new Promise((resolve) => {
    let text = '';
    const done = (value) => { clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => done(null), 30000);
    child.stdout.on('data', (chunk) => { text += chunk; const line = text.split('\n')[0]; if (text.includes('\n')) { try { done(JSON.parse(line).port); } catch { done(null); } } });
    child.on('exit', () => done(null));
    child.on('error', () => done(null));
  });
  const stop = () => { try { child.stdin.end(); } catch { /* gone */ } try { child.kill('SIGTERM'); } catch { /* gone */ } };
  if (!port) { stop(); return null; }
  const post = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  // a playwright route handler: the request's own path and JSON body, answered by the real route
  const route = async (r) => {
    let body = {}; try { body = r.request().postDataJSON() || {}; } catch { /* no body */ }
    try { const a = await post(new URL(r.request().url()).pathname, body); await r.fulfill({ status: a.status, json: a.json }); }
    catch (e) { await r.fulfill({ status: 502, json: { error: String(e && e.message || e).slice(0, 200) } }).catch(() => {}); }
  };
  return { port, post, route, stop };
}
