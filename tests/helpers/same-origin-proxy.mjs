/**
 * A stand-in for the console's Caddy in a live test: ONE origin that forwards the backend's paths (/api, /health,
 * /socket.io, /ws - websockets included) to the Flask backend and everything else (the app, Vite's own
 * websocket) to the Vite server. The page then talks to the backend on its own origin, as it does behind the
 * real deployment (deploy/Caddyfile): the session cookie is first-party and the backend's same-origin check on
 * websockets is the real one.
 *
 *   const proxy = await startSameOriginProxy({ port, backendPort, appPort });
 *   proxy.url      // http://localhost:<port>
 *   await proxy.close();
 *
 * `live` (optional) is asked for every request of the live connection (/socket.io) and says what the path to
 * the backend lets through - what a browser that does not trust the certificate for WebSockets, or a proxy in
 * the way, does to it:
 *   'pass' (default)   everything
 *   'no-websocket'     WebSocket upgrades are cut, as a failed TLS handshake is; plain requests (long-polling) pass
 *   'none'             nothing of the live connection gets through
 *
 * Plain Node (http + net), no dependencies; loopback only.
 */
import http from 'node:http';
import net from 'node:net';

const BACKEND = /^\/(api|health|socket\.io|ws)(\/|\?|$)/;

const LIVE = /^\/socket\.io(\/|\?|$)/;

export async function startSameOriginProxy({ port, backendPort, appPort, live = () => 'pass' }) {
  // (Flask listens on 127.0.0.1; Vite on "localhost", which may be ::1 alone: Node tries both families for the name)
  const target = (url) => (BACKEND.test(url) ? { host: '127.0.0.1', port: backendPort } : { host: 'localhost', port: appPort });
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (LIVE.test(req.url) && live() === 'none') { req.socket.destroy(); return; }
    const upstream = http.request({ ...target(req.url), method: req.method, path: req.url, headers: req.headers }, (ures) => {
      res.writeHead(ures.statusCode || 502, ures.headers);
      ures.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('upstream error'); });
    req.pipe(upstream);
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('upgrade', (req, socket, head) => {
    if (LIVE.test(req.url) && live() !== 'pass') { socket.destroy(); return; }
    const upstream = net.connect(target(req.url), () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    sockets.add(upstream);
    const end = () => { socket.destroy(); upstream.destroy(); sockets.delete(upstream); };
    upstream.on('error', end);
    socket.on('error', end);
    upstream.on('close', end);
    socket.on('close', end);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return {
    url: `http://localhost:${port}`,
    close: () => new Promise((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}
