import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import { Problem, Platform } from './platform.mjs';

const root = new URL('../web/', import.meta.url);
const staticTypes = {
  '/': 'text/html; charset=utf-8',
  '/table.css': 'text/css; charset=utf-8',
  '/app.mjs': 'text/javascript; charset=utf-8',
  '/seat.mjs': 'text/javascript; charset=utf-8',
  '/tiles.mjs': 'text/javascript; charset=utf-8',
  '/fish.svg': 'image/svg+xml',
};

function headers(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'");
}

function respond(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
}

function fail(res, error) {
  if (error instanceof Problem) return respond(res, error.status, {error: error.message});
  // Do not log request headers or engine exceptions containing private tiles.
  console.error('table request failed', error?.code ?? 'internal');
  respond(res, 500, {error: 'internal'});
}

async function json(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new Problem('json_required', 415);
  }
  const chunks = [];
  let n = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    n += chunk.length;
    if (n > 2048) {
      req.resume();
      throw new Problem('too_large', 413);
    }
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Problem('invalid_json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Problem('invalid_request');
  return value;
}

function checkOrigin(req, origin, path) {
  // Trust only the configured site, never a forwarded host used as its own proof.
  const allowed = origin ? [new URL(origin).host]
    : ['127.0.0.1', 'localhost', '[::1]'].map(host => host + ':' + req.socket.localPort);
  if (!allowed.includes(req.headers.host)) throw new Problem('invalid_host', 403);
  if (req.headers.origin && req.headers.origin !== (origin || 'http://' + req.headers.host)) {
    throw new Problem('invalid_origin', 403);
  }
  if (req.headers['sec-fetch-site'] === 'cross-site' && path.startsWith('/api/')) {
    throw new Problem('invalid_origin', 403);
  }
}

// Forwarded addresses are used only in the loopback-only deployment.
// The local reverse proxy must overwrite (never append) X-Real-IP.
function lobbyLimit(trustProxy, clock) {
  const counters = new Map();
  const minute = 60000;
  let cleanup = 0;
  return (req, creating) => {
    let ip = req.socket.remoteAddress;
    if (trustProxy) {
      const forwarded = req.headers['x-real-ip'];
      if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip) || !isIP(forwarded)) {
        throw new Problem('invalid_proxy', 403);
      }
      ip = forwarded;
    }
    const now = clock();
    if (now >= cleanup) {
      for (const [k, bucket] of counters) if (now - bucket.last >= 15*minute) counters.delete(k);
      cleanup = now + minute;
    }
    if (counters.size >= 2048 && !counters.has(ip)) throw new Problem('busy', 429);
    const bucket = counters.get(ip) ?? {requests:[], created:[], last:now};
    bucket.requests = bucket.requests.filter(t => now-t<minute);
    bucket.created = bucket.created.filter(t => now-t<15*minute);
    if (bucket.requests.length >= (trustProxy ? 36 : 120)) throw new Problem('rate_limit', 429);
    bucket.requests.push(now);
    bucket.last = now;
    counters.set(ip, bucket);
    if (trustProxy && creating && bucket.created.length >= 4) throw new Problem('creation_limit', 429);
    // Only a successful creation consumes a 15-minute slot.
    return () => { if (trustProxy && creating) bucket.created.push(now); };
  };
}

export function createTableServer({
  filename, limit = 16, origin, clock = Date.now, pollMs = 18000, basePath = '/', trustProxy = false, fishKey,
} = {}) {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(basePath)) throw Error('Invalid BASE_PATH');
  const prefix = basePath.slice(0,-1);
  if (origin) {
    const site = new URL(origin);
    if (site.origin !== origin || site.protocol !== 'https:') throw Error('PUBLIC_ORIGIN must be an HTTPS origin without a path');
  }
  const waiters = new Map();
  const allow = lobbyLimit(trustProxy, clock);
  let closing = false;
  function changed(code) {
    if (!waiters.has(code)) return;
    queueMicrotask(() => {
      for (const waiter of [...(waiters.get(code) ?? [])]) waiter.finish(true);
    });
  }
  const table = new Platform({filename, limit, clock, changed, fishKey});
  const assets = new Map(Object.entries(staticTypes).map(([path, type]) =>
    [path, {type, data: readFileSync(new URL(path === '/' ? 'index.html' : path.slice(1), root))}]));

  function wait(res, code, token, id, untilTurn) {
    const bucket = waiters.get(code) ?? new Set();
    if ([...bucket].filter(w => w.id === id).length >= 2) throw new Problem('too_many_waits', 429);
    const waiter = {id, finish};
    waiters.set(code, bucket);
    bucket.add(waiter);
    const timer = setTimeout(finish, pollMs);
    function cancel() {
      clearTimeout(timer);
      bucket.delete(waiter);
      if (!bucket.size && waiters.get(code) === bucket) waiters.delete(code);
    }
    function finish(updated = false) {
      if (closing) {
        cancel();
        return respond(res, 503, {error: 'restarting'});
      }
      try {
        const state = table.state(code, token);
        // An external client can sleep across other seats' actions without
        // waking a model on each revision. The original timer still applies.
        if (updated && untilTurn && state.phase === 'playing' && !state.board.turn) return;
        cancel();
        respond(res, 200, {state});
      } catch (error) { cancel(); fail(res, error); }
    }
    res.once('close', cancel);
  }

  async function route(req, res) {
    headers(res);
    if (closing) throw new Problem('restarting', 503);
    if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.length > 512) throw new Problem('invalid_url');
    let url;
    try { url = new URL(req.url, 'http://local'); }
    catch { throw new Problem('invalid_url'); }
    if (url.origin !== 'http://local') throw new Problem('invalid_url');
    const path = url.pathname.slice(prefix.length);
    checkOrigin(req, origin, path);
    const get = req.method === 'GET';
    if (get && prefix && url.pathname === prefix) {
      const code = url.searchParams.get('room');
      const search = /^[1-9]\d{5}$/.test(code) ? '?room=' + code : '';
      res.writeHead(308, {Location:basePath + search});
      return res.end();
    }
    if (!url.pathname.startsWith(basePath)) throw new Problem('not_found',404);
    if (get && assets.has(path)) {
      const file = assets.get(path);
      res.writeHead(200, {'Content-Type': file.type});
      return res.end(file.data);
    }
    if (get && path === '/healthz') return respond(res, 200, {ok: true});
    if (!get && req.method !== 'POST') throw new Problem('method', 405);
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    if (path === '/api/fish' && !get) {
      table.fish.verify(token);
      return respond(res,200,table.fish.handle(await json(req)));
    }
    if (!get && path === '/api/rooms') {
      const body = await json(req);
      const record = allow(req, true);
      const room = table.create(body);
      record();
      return respond(res, 201, room);
    }
    const match = /^\/api\/rooms\/([1-9][0-9]{5})(\/join|\/command)?$/.exec(path);
    if (!match) throw new Problem('not_found', 404);
    const [, code, suffix] = match;
    if (!get && suffix === '/join') {
      allow(req, false);
      return respond(res, 201, table.join(code, await json(req)));
    }
    if (!token) throw new Problem('invalid_session', 401);
    if (get && !suffix) {
      const state = table.state(code, token);
      const untilTurn = url.searchParams.get('until') === 'turn';
      const shouldWait = untilTurn ? state.phase === 'playing' && !state.board.turn
        : url.searchParams.get('since') === String(state.revision) && state.phase !== 'finished';
      if (shouldWait) return wait(res, code, token, state.me.id, untilTurn);
      return respond(res, 200, {state});
    }
    if (!get && suffix === '/command') {
      return respond(res, 200, table.command(code, token, await json(req)));
    }
    throw new Problem('not_found', 404);
  }

  const server = createServer({
    maxHeaderSize: 8192, requestTimeout: 12000, headersTimeout: 8000,
    connectionsCheckingInterval: 3000, keepAliveTimeout: 5000,
  }, (req, res) => route(req, res).catch(error => fail(res, error)));
  server.maxConnections = limit * 16 + 64;
  const ticker = setInterval(() => {
    try { table.tick(); }
    catch (err) { console.error('table clock failed', err?.code ?? 'internal'); }
  }, 400).unref();

  async function close() {
    if (closing) return;
    closing = true;
    clearInterval(ticker);
    for (const bucket of waiters.values()) for (const w of [...bucket]) w.finish();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    table.close();
  }
  return {server, close};
}
