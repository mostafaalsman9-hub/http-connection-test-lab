'use strict';
// HTTP Connection Test Lab - بدون أي مكتبات خارجية. يحتاج Node 22.13+ (node:sqlite).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DEFAULT_MAX_LOGS = Number(process.env.MAX_LOGS || 10000);
const MAX_DELAY_MS = 5000;
const MAX_BODY = 64 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'lab.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  seq INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0, fail INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0, peak INTEGER NOT NULL DEFAULT 0,
  sum_ms REAL NOT NULL DEFAULT 0, min_ms REAL, max_ms REAL
);
INSERT OR IGNORE INTO stats (id) VALUES (1);
CREATE TABLE IF NOT EXISTS logs (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL, ts INTEGER NOT NULL, ip TEXT,
  method TEXT NOT NULL, path TEXT, status INTEGER NOT NULL, ms REAL NOT NULL, ua TEXT
);
CREATE INDEX IF NOT EXISTS logs_ts ON logs (ts);
`);

// ---- المفاتيح ----
function metaGet(k) { const r = db.prepare('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; }
function metaSet(k, v) { db.prepare('INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v)); }
let API_KEY = process.env.API_KEY || metaGet('api_key');
if (!API_KEY) { API_KEY = 'lab_' + crypto.randomBytes(18).toString('hex'); metaSet('api_key', API_KEY); console.log('[lab] تم توليد مفتاح الاختبار (محفوظ في قاعدة البيانات):', API_KEY); }
const ADMIN_KEY = process.env.ADMIN_KEY || API_KEY;
function maxLogs() { const v = Number(metaGet('max_logs')); return Number.isFinite(v) && v >= 100 ? v : DEFAULT_MAX_LOGS; }

function safeEq(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function getKey(req, url) {
  const h = req.headers['x-api-key'];
  if (h) return String(h);
  const a = req.headers['authorization'];
  if (a && /^Bearer /i.test(a)) return a.slice(7).trim();
  return url.searchParams.get('key') || '';
}
function clientIp(req) {
  if (TRUST_PROXY) {
    const x = req.headers['x-forwarded-for'];
    if (x) return String(x).split(',')[0].trim();
  }
  return req.socket.remoteAddress || '';
}

// ---- تحديد محاولات المفتاح الخاطئ (حماية من التخمين) ----
const bad = new Map();
function tooManyBad(ip) {
  const now = Date.now(); const e = bad.get(ip);
  if (!e || now - e.t > 60000) return false;
  return e.n >= 20;
}
function noteBad(ip) {
  const now = Date.now(); const e = bad.get(ip);
  if (!e || now - e.t > 60000) bad.set(ip, { t: now, n: 1 }); else e.n++;
  if (bad.size > 5000) for (const [k, v] of bad) if (now - v.t > 60000) bad.delete(k);
}

// ---- الإحصائيات الحية ----
let active = 0;
let peakCache = db.prepare('SELECT peak FROM stats WHERE id=1').get().peak;
const stInc = db.prepare('UPDATE stats SET seq=seq+1,total=total+1,ok=ok+?,fail=fail+?,sum_ms=sum_ms+?,min_ms=CASE WHEN min_ms IS NULL OR ?<min_ms THEN ? ELSE min_ms END,max_ms=CASE WHEN max_ms IS NULL OR ?>max_ms THEN ? ELSE max_ms END WHERE id=1 RETURNING seq');
const logIns = db.prepare('INSERT INTO logs (seq,id,ts,ip,method,path,status,ms,ua) VALUES (?,?,?,?,?,?,?,?,?)');
const logTrim = db.prepare('DELETE FROM logs WHERE seq <= ?');

// تسجيل ذرّي: العدّاد + السجل + التقليم في معاملة واحدة
function recordRequest(r) {
  const okN = r.status < 400 ? 1 : 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const { seq } = stInc.get(okN, 1 - okN, r.ms, r.ms, r.ms, r.ms, r.ms);
    logIns.run(seq, r.id, r.ts, r.ip, r.method, r.path, r.status, r.ms, r.ua);
    logTrim.run(seq - maxLogs());
    db.exec('COMMIT');
    return seq;
  } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
}
function bumpPeak(n) {
  if (n > peakCache) { peakCache = n; db.prepare('UPDATE stats SET peak=MAX(peak,?) WHERE id=1').run(n); }
}
function bumpRejected() { db.prepare('UPDATE stats SET rejected=rejected+1 WHERE id=1').run(); }

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); });
    req.on('end', () => resolve(size));
    req.on('error', () => resolve(size));
    req.on('close', () => resolve(size));
  });
}

function send(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {}));
  res.end(body);
}

// ---- نقطة الاختبار: /api/ping ----
async function handlePing(req, res, url) {
  const t0 = process.hrtime.bigint();
  const arrival = Date.now();
  const ip = clientIp(req);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'x-api-key, authorization, content-type', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (tooManyBad(ip)) { return send(res, 429, { ok: false, error: 'too_many_bad_keys' }, cors); }
  const key = getKey(req, url);
  if (!key || !safeEq(key, API_KEY)) {
    noteBad(ip); bumpRejected();
    return send(res, 401, { ok: false, error: 'invalid_or_missing_api_key' }, cors);
  }
  active++; bumpPeak(active);
  try {
    const bodySize = await readBody(req);
    // محاكاة اختيارية (للاختبار فقط): ?delay=ms  و ?status=500
    let delay = parseInt(url.searchParams.get('delay') || '0', 10);
    if (!Number.isFinite(delay) || delay < 0) delay = 0;
    if (delay > MAX_DELAY_MS) delay = MAX_DELAY_MS;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    let status = parseInt(url.searchParams.get('status') || '200', 10);
    if (!(status >= 200 && status <= 599)) status = 200;
    const id = crypto.randomUUID();
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const rounded = Math.round(ms * 1000) / 1000;
    const seq = recordRequest({ id, ts: arrival, ip, method: req.method, path: url.pathname, status, ms: rounded, ua: String(req.headers['user-agent'] || '').slice(0, 200) });
    const payload = { ok: status < 400, seq, request_id: id, received_at: new Date(arrival).toISOString(), method: req.method, status, processing_ms: rounded, body_bytes: bodySize, active_connections: active };
    if (req.method === 'HEAD') { res.writeHead(status, Object.assign({ 'X-Request-Id': id, 'X-Seq': String(seq) }, cors)); return res.end(); }
    send(res, status === 204 || status === 304 ? 200 : status, payload, Object.assign({ 'X-Request-Id': id, 'X-Seq': String(seq) }, cors));
  } catch (e) {
    console.error('[lab] ping error', e);
    if (!res.headersSent) send(res, 500, { ok: false, error: 'internal_error' }, cors);
  } finally { active--; }
}

// ---- واجهات المراقبة ----
function publicStats() {
  const s = db.prepare('SELECT * FROM stats WHERE id=1').get();
  return {
    total: s.total, success: s.ok, failed: s.fail, rejected: s.rejected,
    active_connections: active, peak_concurrent: s.peak,
    avg_ms: s.total ? s.sum_ms / s.total : null, min_ms: s.min_ms, max_ms: s.max_ms,
    max_logs: maxLogs(), server_time: Date.now()
  };
}
function timeseries(minutes) {
  const m = Math.min(Math.max(minutes || 60, 5), 1440);
  const now = Date.now();
  const startBucket = Math.floor((now - m * 60000) / 60000);
  const rows = db.prepare('SELECT ts/60000 AS b, COUNT(*) AS n, SUM(status>=400) AS f, AVG(ms) AS a FROM logs WHERE ts >= ? GROUP BY b').all(startBucket * 60000);
  const map = new Map(rows.map((r) => [r.b, r]));
  const out = []; const endBucket = Math.floor(now / 60000);
  for (let b = startBucket; b <= endBucket; b++) { const r = map.get(b); out.push({ t: b * 60000, n: r ? r.n : 0, failed: r ? r.f : 0, avg_ms: r ? r.a : null }); }
  return out;
}
function needAdmin(req, res, url) {
  const ip = clientIp(req);
  if (tooManyBad(ip)) { send(res, 429, { ok: false, error: 'too_many_bad_keys' }); return false; }
  const k = getKey(req, url);
  if (!k || !safeEq(k, ADMIN_KEY)) { noteBad(ip); send(res, 401, { ok: false, error: 'admin_key_required' }); return false; }
  return true;
}

const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (_) { res.writeHead(400); return res.end(); }
  const p = url.pathname;
  try {
    if (p === '/api/ping' || p.startsWith('/api/ping/')) return await handlePing(req, res, url);
    if (p === '/api/health') return send(res, 200, { ok: true });
    if (p === '/api/stats' && req.method === 'GET') return send(res, 200, publicStats());
    if (p === '/api/timeseries' && req.method === 'GET') return send(res, 200, timeseries(parseInt(url.searchParams.get('minutes') || '60', 10)));
    if (p === '/api/logs' && req.method === 'GET') {
      if (!needAdmin(req, res, url)) return;
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 500);
      const rows = db.prepare('SELECT seq,id,ts,ip,method,status,ms FROM logs ORDER BY seq DESC LIMIT ?').all(limit);
      return send(res, 200, { logs: rows.map((r) => ({ seq: r.seq, request_id: r.id, received_at: new Date(r.ts).toISOString(), ip: r.ip, method: r.method, status: r.status, processing_ms: r.ms })) });
    }
    if (p === '/api/logs' && req.method === 'DELETE') {
      if (!needAdmin(req, res, url)) return;
      if (url.searchParams.get('confirm') !== 'yes') return send(res, 400, { ok: false, error: 'confirm_required', hint: 'أضف ?confirm=yes' });
      db.exec('BEGIN IMMEDIATE');
      db.exec('DELETE FROM logs');
      db.exec('UPDATE stats SET seq=0,total=0,ok=0,fail=0,rejected=0,peak=0,sum_ms=0,min_ms=NULL,max_ms=NULL WHERE id=1');
      db.exec('COMMIT'); peakCache = 0;
      return send(res, 200, { ok: true, cleared: true });
    }
    if (p === '/api/settings' && req.method === 'POST') {
      if (!needAdmin(req, res, url)) return;
      const v = parseInt(url.searchParams.get('max_logs') || '', 10);
      if (!(v >= 100 && v <= 1000000)) return send(res, 400, { ok: false, error: 'max_logs_must_be_100_to_1000000' });
      metaSet('max_logs', v);
      return send(res, 200, { ok: true, max_logs: v });
    }
    if (p === '/api/auth' && req.method === 'GET') {
      if (!needAdmin(req, res, url)) return;
      return send(res, 200, { ok: true });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && STATIC[p]) {
      const f = STATIC[p];
      const buf = fs.readFileSync(path.join(__dirname, 'public', f));
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }
    send(res, 404, { ok: false, error: 'not_found' });
  } catch (e) {
    console.error('[lab] error', e);
    if (!res.headersSent) send(res, 500, { ok: false, error: 'internal_error' });
  }
});
server.keepAliveTimeout = 65000;
server.listen(PORT, () => console.log(`[lab] يعمل على المنفذ ${PORT} | قاعدة البيانات: ${path.join(DATA_DIR, 'lab.db')}`));
function shutdown() { server.close(() => { try { db.close(); } catch (_) {} process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
