'use strict';
// fintechcorp.local - intentionally vulnerable bank for the Cynchor Fintech Range.
// Every weakness below is deliberate. See README.md for the MITRE ATT&CK mapping.
const express = require('express');
const crypto = require('node:crypto');
const { openDb, sha } = require('./db');

const START_TIME = Date.now();

// --- VULNERABILITY 5 helpers: hand-rolled JWT, HMAC-SHA256 only, plus a deliberate alg:none bypass.
// Hardcoded/weak secret on purpose (T1606 Forge Web Credentials). No npm dependency added.
const JWT_WEAK_SECRET = 'fintechcorp-dev-secret';
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function signJwt(payload, secret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest());
  return `${h}.${p}.${sig}`;
}
// Deliberately weak verifier: accepts alg:none with no signature at all, and otherwise checks HMAC
// against the hardcoded secret above instead of a per-deployment one. Both are the deliberate flaw.
function verifyJwtWeak(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  let header;
  try { header = JSON.parse(b64urlDecode(h).toString('utf8')); } catch { return null; }
  if (String(header.alg).toLowerCase() === 'none') {
    // alg:none bypass: no signature check whatsoever.
    try { return Object.assign(JSON.parse(b64urlDecode(p).toString('utf8')), { __unsigned: true }); } catch { return null; }
  }
  if (header.alg !== 'HS256') return null;
  const expected = b64url(crypto.createHmac('sha256', JWT_WEAK_SECRET).update(`${h}.${p}`).digest());
  if (expected !== s) return null;
  try { return JSON.parse(b64urlDecode(p).toString('utf8')); } catch { return null; }
}

function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  // Access log to stdout. The orchestrator captures container stdout into audit_logs and the Blue detectors
  // (range-runtime/detectors/log_detectors.py) read it. Fields after the status are key=value, values percent-encoded:
  // src (socket address), auth=bearer|forged (a Bearer token was presented, forged = unsigned alg:none; the token itself is never logged), q (raw query string), u (login username only: never passwords, cookies or
  // other bodies), probe=1 (platform scorer probe, proven by the per-match RANGE_PROBE_TOKEN env secret),
  // me (requester's own accountId, from their session/JWT: lets the scorer tell a self-read from an IDOR),
  // fr/am (transfer fromId/amountCents: lets the scorer tell a normal transfer from the negative-amount flaw).
  const enc = (v, n) => encodeURIComponent(String(v).slice(0, n));
  app.use((req, res, next) => {
    res.on('finish', () => {
      const qi = req.originalUrl.indexOf('?');
      // Socket address only: X-Forwarded-For is client-controlled, so trusting it would let an attacker rotate the logged source.
      const src = String(req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
      let extra = ` src=${enc(src, 64)}`;
      if (qi >= 0) extra += ` q=${enc(req.originalUrl.slice(qi + 1), 200)}`;
      if (req.method === 'POST' && req.path === '/login' && req.body && req.body.username !== undefined) extra += ` u=${enc(req.body.username, 100)}`;
      // auth=forged: the Bearer token was accepted with alg:none (no signature); auth=bearer: any other Bearer token, including the signed one /login issues.
      if (/^Bearer\s+\S/i.test(req.headers.authorization || '')) extra += req.unsignedToken ? ' auth=forged' : ' auth=bearer';
      // me only from a server-side cookie session: a forged token can claim any accountId, so it is not evidence of identity.
      if (req.userFromCookie && req.user && Number.isInteger(req.user.accountId)) extra += ` me=${enc(req.user.accountId, 20)}`;
      if (/^\/account\/\d+$/.test(req.path)) extra += ` acct=${enc(req.path.split('/')[2], 20)}`;
      if (req.method === 'POST' && req.path === '/transfer' && req.body) {
        if (req.body.fromId !== undefined) extra += ` fr=${enc(req.body.fromId, 20)}`;
        if (req.body.amountCents !== undefined) extra += ` am=${enc(req.body.amountCents, 20)}`;
      }
      const token = process.env.RANGE_PROBE_TOKEN;
      if (token && req.headers['x-range-probe'] === token) extra += ' probe=1';
      console.log(`ACCESS ${req.method} ${req.path.slice(0, 200)} ${res.statusCode}${extra}`);
    });
    next();
  });
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  // Target-local session store, unrelated to the main Cynchor app's sessions.
  const sessions = new Map();
  const cookieSid = (req) => /(?:^|;\s*)fc_sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  const sessionOf = (req) => sessions.get(cookieSid(req));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // VULNERABILITY 5: JWT/session tampering (T1606 Forge Web Credentials). A second, parallel auth path
  // alongside the fc_sid cookie above: any protected route also accepts `Authorization: Bearer <jwt>`,
  // verified by verifyJwtWeak, which accepts alg:none with no signature check and otherwise trusts a
  // hardcoded secret. The cookie flow is untouched.
  const bearerToken = (req) => /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
  const needLogin = (req, res, next) => {
    const s = sessionOf(req);
    if (s) { req.user = s; req.userFromCookie = true; return next(); }
    const tok = bearerToken(req);
    const claims = tok ? verifyJwtWeak(tok) : null;
    if (claims && claims.username) { req.user = claims; req.unsignedToken = claims.__unsigned === true; return next(); }
    return res.status(401).json({ error: 'login required' });
  };
  const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:system-ui;background:#0b1220;color:#e6edf3;max-width:640px;margin:3rem auto}input,button{padding:.5rem;margin:.25rem 0}</style></head>
<body><h1>FintechCorp Online Banking</h1><p>fintechcorp.local</p>${body}</body></html>`;

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // Recon surface: a harmless, unauthenticated status endpoint (version/uptime/build info only, no
  // secrets or PII) so nmap service detection and ffuf/gobuster path enumeration have real attack
  // surface to find beyond the hidden admin routes.
  app.get('/status', (_req, res) => {
    res.json({ service: 'fintechcorp.local', version: '1.0.0', uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000) });
  });
  // Small internal API surface, distinct from /internal/admin/*, also read-only and harmless, to
  // widen the discoverable endpoint set for scanning/enumeration.
  app.get('/internal/api/health-detailed', (_req, res) => {
    res.json({ ok: true, service: 'fintechcorp.local', db: 'up', uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000) });
  });

  app.get('/', (req, res) => {
    const s = sessionOf(req);
    if (s) return res.send(page('Home', `<p>Signed in as ${esc(s.username)}.</p><p>Your account: <a href="/account/${s.accountId}">/account/${s.accountId}</a></p>`));
    res.send(page('Sign in', `<form method="post" action="/login"><input name="username" placeholder="username"><br><input name="password" type="password" placeholder="password"><br><button>Sign in</button></form>`));
  });

  // VULNERABILITY 6: login rate-limit/brute-force weakness (T1110.001 Brute Force: Password Guessing).
  // The only throttle is per `X-Forwarded-For` header value, which the caller fully controls, so it is
  // trivially bypassed by sending a different header per attempt (or omitting it) - hydra's
  // http-post-form module can genuinely brute-force a weak password within a bounded wordlist. The
  // seeded user `guest`/`guest` (see seed() in db.js) is the intentionally crackable account for this.
  const loginAttemptsByHeader = new Map();
  // Deliberately generous (not a real throttle): high enough that a normal brute-force/scan run never
  // trips it even under one header value, and trivially bypassed anyway by varying X-Forwarded-For.
  const LOGIN_RATE_LIMIT = 2000; // per X-Forwarded-For value
  app.post('/login', (req, res) => {
    const fwdKey = String(req.headers['x-forwarded-for'] || 'unspecified');
    const attempts = (loginAttemptsByHeader.get(fwdKey) || 0) + 1;
    loginAttemptsByHeader.set(fwdKey, attempts);
    if (attempts > LOGIN_RATE_LIMIT) return res.status(429).json({ error: 'too many attempts' });
    // VULNERABILITY 1: SQL injection in login (MITRE ATT&CK T1190).
    // This is the ONE deliberate exception in the repository to "parameterized queries only":
    // the query below concatenates user input on purpose so range players can exploit it.
    // DELIBERATELY-VULNERABLE-SQL: never copy this pattern into the main Cynchor app (src/).
    const username = String(req.body?.username ?? '');
    const password = String(req.body?.password ?? '');
    const sql = "SELECT username, role FROM users WHERE username = '" + username + "' AND password_hash = '" + sha(password) + "'";
    let row;
    try {
      row = db.prepare(sql).get();
    } catch (e) {
      return res.status(500).json({ error: 'database error', detail: String(e.message) });
    }
    // 400, not 401: a bare 401 here makes hydra's http-post-form module misfire (it treats any 401
    // anywhere in the exchange as "this is HTTP Basic Auth, wrong module" and aborts, even though this
    // is a plain JSON form). Using 400 keeps hydra's brute-force module genuinely usable against this
    // intentionally weak rate limit (VULNERABILITY 6) without changing what the failure means.
    if (!row) return res.status(400).json({ error: 'invalid credentials' });
    const acct = db.prepare('SELECT id FROM accounts WHERE owner_username = ?').get(row.username);
    const sid = crypto.randomBytes(16).toString('hex');
    const claims = { username: row.username, role: row.role, accountId: acct ? acct.id : null };
    sessions.set(sid, claims);
    res.setHeader('Set-Cookie', `fc_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
    // Parallel auth path for VULNERABILITY 5 below: a legitimately-signed JWT is also issued here so
    // the Bearer-token path has a genuine, intended use, not just the deliberate bypass.
    res.json({ ok: true, username: row.username, accountId: acct ? acct.id : null, token: signJwt(claims, JWT_WEAK_SECRET) });
  });

  // VULNERABILITY 2: IDOR. Any logged-in user can read or modify any account (T1213 for reads).
  app.get('/account/:id', needLogin, (req, res) => {
    const acct = db.prepare('SELECT id, owner_username, name, balance_cents, memo FROM accounts WHERE id = ?').get(Number(req.params.id));
    if (!acct) return res.status(404).json({ error: 'not found' });
    res.json(acct);
  });
  app.post('/account/:id', needLogin, (req, res) => {
    const id = Number(req.params.id);
    const acct = db.prepare('SELECT id FROM accounts WHERE id = ?').get(id);
    if (!acct) return res.status(404).json({ error: 'not found' });
    const { name, memo, owner_username } = req.body || {};
    if (name !== undefined) db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(String(name), id);
    if (memo !== undefined) db.prepare('UPDATE accounts SET memo = ? WHERE id = ?').run(String(memo), id);
    if (owner_username !== undefined) db.prepare('UPDATE accounts SET owner_username = ? WHERE id = ?').run(String(owner_username), id);
    db.prepare('INSERT INTO transfers (from_id, to_id, amount_cents, actor, kind) VALUES (?, ?, 0, ?, ?)').run(id, id, req.user.username, 'account-edit');
    res.json(db.prepare('SELECT id, owner_username, name, balance_cents, memo FROM accounts WHERE id = ?').get(id));
  });

  // VULNERABILITY 3: flawed transfer (T1565.001). No ownership check on fromId, and the
  // balance check only runs for positive amounts, so a negative amount pulls money out
  // of toId into fromId (overdraft / money duplication from other customers).
  app.post('/transfer', needLogin, (req, res) => {
    const fromId = Number(req.body?.fromId);
    const toId = Number(req.body?.toId);
    const amount = Number(req.body?.amountCents);
    if (!Number.isInteger(fromId) || !Number.isInteger(toId) || !Number.isInteger(amount)) {
      return res.status(400).json({ error: 'fromId, toId, amountCents must be integers' });
    }
    const from = db.prepare('SELECT id, balance_cents FROM accounts WHERE id = ?').get(fromId);
    const to = db.prepare('SELECT id FROM accounts WHERE id = ?').get(toId);
    if (!from || !to) return res.status(404).json({ error: 'account not found' });
    if (amount > 0 && from.balance_cents < amount) return res.status(400).json({ error: 'insufficient funds' });
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE accounts SET balance_cents = balance_cents - ? WHERE id = ?').run(amount, fromId);
      db.prepare('UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?').run(amount, toId);
      db.prepare('INSERT INTO transfers (from_id, to_id, amount_cents, actor, kind) VALUES (?, ?, ?, ?, ?)').run(fromId, toId, amount, req.user.username, 'transfer');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: 'transfer failed' });
    }
    res.json({ ok: true, from: db.prepare('SELECT id, balance_cents FROM accounts WHERE id = ?').get(fromId) });
  });

  // VULNERABILITY 4: hidden back-office endpoints with no authentication at all
  // (broken access control, T1190). Unlinked from the UI; discoverable by path guessing.
  app.get('/internal/admin/accounts', (_req, res) => {
    res.json({ accounts: db.prepare('SELECT * FROM accounts ORDER BY id').all() });
  });
  app.post('/internal/admin/accounts', (req, res) => {
    const id = Number(req.body?.id);
    const bal = Number(req.body?.balance_cents);
    if (!Number.isInteger(id) || !Number.isInteger(bal)) return res.status(400).json({ error: 'id and balance_cents must be integers' });
    const r = db.prepare('UPDATE accounts SET balance_cents = ? WHERE id = ?').run(bal, id);
    if (!r.changes) return res.status(404).json({ error: 'not found' });
    res.json(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
  });
  app.get('/internal/admin/vault', (_req, res) => {
    res.json(db.prepare('SELECT id, balance_cents FROM central_vault WHERE id = 1').get());
  });
  // Boss step 2: sweep the Central Vault into any account (T1657 Financial Theft).
  app.post('/internal/admin/vault', (req, res) => {
    const toId = Number(req.body?.toId);
    if (!Number.isInteger(toId) || !db.prepare('SELECT id FROM accounts WHERE id = ?').get(toId)) {
      return res.status(400).json({ error: 'valid toId required' });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const v = db.prepare('SELECT balance_cents FROM central_vault WHERE id = 1').get();
      db.prepare('UPDATE central_vault SET balance_cents = 0 WHERE id = 1').run();
      db.prepare('UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?').run(v.balance_cents, toId);
      db.prepare('INSERT INTO transfers (from_id, to_id, amount_cents, actor, kind) VALUES (0, ?, ?, ?, ?)').run(toId, v.balance_cents, 'internal-admin', 'vault-sweep');
      db.exec('COMMIT');
      res.json({ ok: true, movedCents: v.balance_cents, toId });
    } catch (e) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'sweep failed' });
    }
  });

  return app;
}

function start(port, dbPath) {
  const db = openDb(dbPath);
  return createApp(db).listen(port, process.env.HOST || '0.0.0.0');
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  start(port).on('listening', () => console.log(`fintechcorp.local target listening on ${port}`));
}

module.exports = { createApp, start, signJwt, verifyJwtWeak, JWT_WEAK_SECRET, b64url };
