'use strict';

/**
 * valoseek-gate: static puzzle host + server-side verification.
 * Zero dependencies. node server.js  (PORT, GATE_SECRET optional)
 *
 * Endpoints:
 *   GET  /g.js          loader for the landing page
 *   GET  /puzzle.html   puzzle page (runs inside overlay iframe)
 *   POST /api/verify    verify a solved round -> {ok, token}
 *   GET  /check?token=  re-validate a stored token (CORS: *)
 *   GET  /health
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8899;
const SECRET = process.env.GATE_SECRET || 'valoseek-dev-secret-change-me';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const UPSTREAM = process.env.UPSTREAM_ORIGIN || null;   // e.g. 62.60.226.57 — panel origin for proxy mode
const PUBLIC_HOST = process.env.PUBLIC_HOST || null;     // e.g. valoseek.cc — Host header sent upstream

// same constants as puzzle.html
const W = 414, H = 344;
const HOME = { x: 62, y: 196 };
const PORTS = [{ x: 360, y: 77 }, { x: 327, y: 170 }, { x: 340, y: 287 }];
const KINDS = ['star', 'cross', 'circle'];
const RELEASE_PORT_R = 35, RELEASE_TARGET_R = 32, WRONG_PORT_R = 38;

const hits = new Map(); // "bucket|ip" -> {start, n}
function ip(req) {
  const f = req.headers['x-forwarded-for'];
  return (f ? String(f).split(',')[0] : req.socket.remoteAddress || '').trim();
}
function rate(req, bucket, limit, windowMs) {
  const key = bucket + '|' + ip(req);
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now - h.start > windowMs) { h = { start: now, n: 0 }; hits.set(key, h); }
  h.n++;
  return h.n <= limit;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function sign(ipStr, ua, issued) {
  return b64url(crypto.createHmac('sha256', SECRET).update(ipStr + '|' + ua + '|' + issued).digest());
}
function issueToken(req) {
  const issued = String(Date.now());
  return issued + '.' + sign(ip(req), String(req.headers['user-agent'] || ''), issued);
}
function tokenOk(token, req) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return false;
  const issued = Number(parts[0]);
  if (!issued || Date.now() - issued > TOKEN_TTL_MS) return false;
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(sign(ip(req), String(req.headers['user-agent'] || ''), issued));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const PUZZLE = fs.readFileSync(path.join(__dirname, 'puzzle.html'));
const GJS = fs.readFileSync(path.join(__dirname, 'g.js'));
const LANDING = fs.readFileSync(path.join(__dirname, 'landing.html'));
const LANDING_VALOMIX = fs.readFileSync(path.join(__dirname, 'landing-valomix.html'));
const GATE_PAGE = fs.readFileSync(path.join(__dirname, 'gate-page.html'));

function hasPassCookie(req) {
  const cookie = String(req.headers.cookie || '');
  const m = /(?:^|;\s*)vl_pass=([\w-]+\.[\w-]+)/.exec(cookie);
  if (!m) return false;
  const [sig, nonce] = m[1].split('.');
  const expect = crypto.createHmac('sha256', SECRET).update(nonce).digest('base64url');
  return sig === expect;
}

function issuePass() {
  const nonce = crypto.randomBytes(32).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(nonce).digest('base64url');
  return 'vl_pass=' + sig + '.' + nonce + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200' + (process.env.RENDER === 'true' ? '; Secure' : '');
}

function proxyToPanel(req, res) {
  const headers = Object.assign({}, req.headers);
  delete headers.cookie;
  headers.host = PUBLIC_HOST || 'valoseek.cc';
  headers['x-forwarded-proto'] = 'https';
  headers['x-forwarded-for'] = ip(req);
  headers.connection = 'close';
  const opts = {
    host: UPSTREAM,
    port: 443,
    servername: 'valoseek.cc',
    path: req.url,
    method: req.method,
    headers,
    rejectUnauthorized: false,
    timeout: 30000
  };
  const preq = https.request(opts, pres => {
    const h = Object.assign({}, pres.headers);
    res.writeHead(pres.statusCode || 502, h);
    pres.pipe(res);
  });
  preq.on('timeout', () => { preq.destroy(); try { res.writeHead(504); res.end('upstream timeout'); } catch (e) {} });
  preq.on('error', () => { try { res.writeHead(502); res.end('upstream error'); } catch (e) {} });
  req.pipe(preq);
}

function send(res, code, type, body, extra) {
  const headers = Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store' }, extra || {});
  res.writeHead(code, headers);
  res.end(body);
}
function readBody(req, cb, max) {
  let raw = '';
  req.on('data', (d) => { raw += d; if (raw.length > (max || 256 * 1024)) req.destroy(); });
  req.on('end', () => cb(raw));
}

function verifyRound(body) {
  if (!body || typeof body !== 'object') return { ok: false, why: 'body' };

  const shape = body.shape, slots = body.slots;
  if (KINDS.indexOf(shape) < 0) return { ok: false, why: 'shape' };
  if (!Array.isArray(slots) || slots.length !== 3 || slots.slice().sort().join() !== KINDS.slice().sort().join()) {
    return { ok: false, why: 'slots' };
  }

  const t = body.target || {}, p = body.position || {};
  const tx = Number(t.x), ty = Number(t.y), px = Number(p.x), py = Number(p.y);
  const inBox = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= W && y >= 0 && y <= H;
  if (!inBox(tx, ty) || !inBox(px, py)) return { ok: false, why: 'bounds' };

  const dur = Number(body.duration);
  if (!(dur >= 350 && dur <= 30000)) return { ok: false, why: 'duration' };

  const pathArr = Array.isArray(body.path) ? body.path : [];
  if (pathArr.length < 6) return { ok: false, why: 'path' };

  let moved = 0, turns = 0, prevDir = null;
  for (let i = 1; i < pathArr.length; i++) {
    const a = pathArr[i - 1], b = pathArr[i];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    const dx = Number(b[0]) - Number(a[0]), dy = Number(b[1]) - Number(a[1]);
    const step = Math.hypot(dx, dy);
    if (!Number.isFinite(step)) return { ok: false, why: 'path' };
    moved += step;
    if (step > 1) {
      const dir = Math.atan2(dy, dx);
      if (prevDir !== null) {
        let diff = Math.abs(dir - prevDir);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff > 0.12) turns++;
      }
      prevDir = dir;
    }
  }
  if (moved < 150) return { ok: false, why: 'moved' };
  if (turns < 2) return { ok: false, why: 'turns' };

  // release() logic from puzzle.html, recomputed here
  const match = PORTS[slots.indexOf(shape)];
  const wrong = PORTS.some((port) => port !== match && Math.hypot(tx - port.x, ty - port.y) <= WRONG_PORT_R);
  if (wrong) return { ok: false, why: 'wrong-port' };
  const hit = Math.hypot(px - match.x, py - match.y) <= RELEASE_PORT_R ||
              Math.hypot(tx - match.x, ty - match.y) <= RELEASE_TARGET_R;
  if (!hit) return { ok: false, why: 'miss' };

  // trajectory must actually end near the match port
  const last = pathArr[pathArr.length - 1];
  if (!Array.isArray(last) || Math.hypot(Number(last[0]) - match.x, Number(last[1]) - match.y) > 90) {
    return { ok: false, why: 'end' };
  }

  return { ok: true };
}

function pickLanding(req) {
  const src = String(req.headers.origin || '') + ' ' + String(req.headers.referer || '');
  return /valomix\.top/i.test(src) ? LANDING_VALOMIX : LANDING;
}

function sendLanding(req, res, u) {
  const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (!tokenOk(u.searchParams.get('t'), req)) {
    return send(res, 403, 'text/plain; charset=utf-8', 'forbidden', headers);
  }
  return send(res, 200, 'text/html; charset=utf-8', pickLanding(req), headers);
}

function verifiedResult(req, body) {
  const result = { ok: true, token: issueToken(req) };
  if (body.includeLanding === true) result.landing = pickLanding(req).toString('utf8');
  return JSON.stringify(result);
}

function handleOurs(req, res, u, p) {
  if (p === '/g.js' || p === '/gjs') {
    return send(res, 200, 'application/javascript; charset=utf-8', GJS, { 'Cache-Control': 'public, max-age=60' });
  }
  if (p === '/landing.html') {
    return sendLanding(req, res, u);
  }
  if (p === '/puzzle.html') {
    return send(res, 200, 'text/html; charset=utf-8', PUZZLE, {
      'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; img-src data:; frame-ancestors *"
    });
  }
  if (p === '/api/verify' && req.method === 'POST') {
    return readBody(req, (raw) => {
      if (!rate(req, 'verify', 20, 60000)) return send(res, 429, 'application/json', '{"ok":false,"error":"rate"}');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch (e) { return send(res, 400, 'application/json', '{"ok":false,"error":"json"}'); }
      const r = verifyRound(body);
      if (!r.ok) return send(res, 200, 'application/json', JSON.stringify({ ok: false, error: r.why }));
      res.setHeader('Set-Cookie', issuePass());
      return send(res, 200, 'application/json', verifiedResult(req, body));
    });
  }
  if (p === '/check') {
    return send(res, 200, 'application/json', JSON.stringify({ ok: tokenOk(u.searchParams.get('token'), req) }), {
      'Access-Control-Allow-Origin': '*'
    });
  }
  if (p === '/whoami') {
    return send(res, 200, 'application/json', JSON.stringify({ ip: ip(req), ua: String(req.headers['user-agent'] || '') }));
  }
  send(res, 404, 'text/plain', 'not found');
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
    });
    return res.end();
  }

  if (p === '/health') return send(res, 200, 'text/plain', 'ok');

  // --- proxy mode: everything not ours goes to the panel -----------------------
  if (UPSTREAM) {
    const isOurs =
      p === '/g.js' || p === '/puzzle.html' || p === '/api/verify' || p === '/check' || p === '/landing.html' || p === '/whoami';

    if (isOurs) {
      return handleOurs(req, res, u, p);
    }

    const pass = hasPassCookie(req);
    if (!pass) {
      // serve the gate page: puzzle first, zero landing bytes
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(GATE_PAGE);
    }
    return proxyToPanel(req, res);
  }

  if (p === '/g.js' || p === '/gjs') {
    return send(res, 200, 'application/javascript; charset=utf-8', GJS, { 'Cache-Control': 'public, max-age=60' });
  }

  if (p === '/' || p === '/puzzle.html') {
    return send(res, 200, 'text/html; charset=utf-8', PUZZLE, {
      'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; img-src data:; connect-src 'self'; frame-ancestors *"
    });
  }

  if (p === '/test.html' || p === '/pubtest') {
    const file = p === '/pubtest' ? 'public-test.html' : 'test.html';
    return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, file)));
  }

  if (p === '/gatepage') {
    return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'gate-page.html')));
  }

  if (p === '/landing.html') {
    return sendLanding(req, res, u);
  }

  if (p === '/go') {
    return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'pubtest-landing.html')));
  }

  if (p === '/api/verify' && req.method === 'POST') {
    return readBody(req, (raw) => {
      if (!rate(req, 'verify', 20, 60000)) return send(res, 429, 'application/json', '{"ok":false,"error":"rate"}');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch (e) { return send(res, 400, 'application/json', '{"ok":false,"error":"json"}'); }
      const r = verifyRound(body);
      if (!r.ok) return send(res, 200, 'application/json', JSON.stringify({ ok: false, error: r.why }));
      return send(res, 200, 'application/json', verifiedResult(req, body));
    });
  }

  if (p === '/check') {
    return send(res, 200, 'application/json', JSON.stringify({ ok: tokenOk(u.searchParams.get('token'), req) }), {
      'Access-Control-Allow-Origin': '*'
    });
  }

  if (p === '/whoami') {
    return send(res, 200, 'application/json', JSON.stringify({ ip: ip(req), ua: String(req.headers['user-agent'] || '') }));
  }

  send(res, 404, 'text/plain', 'not found');
});

server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log('gate on ' + server.address().port));
