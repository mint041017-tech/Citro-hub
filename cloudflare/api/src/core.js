// Shared HTTP, time, JSON and JS-semantics helpers for the Workers API.
// Mirrors server-rust/src/http.rs, time.rs and the JS `String(x || '')` helpers.

export const DAY_MS = 86_400_000;
export const SH_OFFSET_MS = 8 * 3_600_000;
export const BODY_LIMIT = 32 * 1024 * 1024;
export const JSON_CT = 'application/json; charset=utf-8';
export const SESSION_DAYS = 30;

export class ApiError extends Error {
  constructor(status, message) {
    super(String(message));
    this.name = 'ApiError';
    this.status = status;
    this.message = String(message);
  }

  static bad(message) {
    return new ApiError(400, message);
  }
  static unauthorized(message) {
    return new ApiError(401, message);
  }
  static forbidden(message) {
    return new ApiError(403, message);
  }
  static notFound(message) {
    return new ApiError(404, message);
  }
  static conflict(message) {
    return new ApiError(409, message);
  }
  static tooLarge(message) {
    return new ApiError(413, message);
  }
  static tooMany(message) {
    return new ApiError(429, message);
  }
  static internal(message) {
    return new ApiError(500, message);
  }
  static badGateway(message) {
    return new ApiError(502, message);
  }
}

export function json(value, status = 200) {
  const headers = new Headers();
  headers.set('content-type', JSON_CT);
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(value), { status, headers });
}

export function ok(value) {
  return json(value, 200);
}

export function plain(text, status = 200, contentType = 'text/plain; charset=utf-8') {
  const headers = new Headers();
  if (contentType) headers.set('content-type', contentType);
  return new Response(text, { status, headers });
}

// Rust `plain_404`: body "nope", no content-type, no CORS/cache headers.
export function plain404() {
  return new Response(new TextEncoder().encode('nope'), { status: 404 });
}

export function errorResponse(err) {
  if (err instanceof ApiError) return json({ err: err.message }, err.status);
  console.error('unhandled error', err && err.stack ? err.stack : err);
  return json({ err: '服务器内部错误' }, 500);
}

/* ------------------------------- time ------------------------------- */

export function nowMs() {
  return Date.now();
}

export function dayStrOf(ms) {
  return new Date(ms + SH_OFFSET_MS).toISOString().slice(0, 10);
}

export function dayStr(now = Date.now()) {
  return dayStrOf(now);
}

export function yesterdayStr(now = Date.now()) {
  return dayStrOf(now - DAY_MS);
}

// Returns the UTC epoch ms of Shanghai 00:00 for "YYYY-MM-DD", or null.
export function parseDay(value) {
  const s = typeof value === 'string' ? value : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, mo - 1, d) - SH_OFFSET_MS;
  const check = new Date(ms + SH_OFFSET_MS);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

export function validDay(value) {
  return parseDay(value) !== null;
}

export function nextDayStr(day) {
  const ms = parseDay(day);
  if (ms === null) return null;
  return dayStrOf(ms + DAY_MS);
}

/* -------------------------- JS loose semantics -------------------------- */

// Mirrors auth.rs `js_string`: JS String(x || '') with Rust-style JSON fallback.
export function jsString(value) {
  if (value === null || value === undefined || value === false || value === 0 || value === '') {
    return '';
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function jsTruthy(value) {
  if (value === null || value === undefined || value === false || value === 0 || value === '') {
    return false;
  }
  return true;
}

export function jsInt(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!/^[+-]?\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  return null;
}

export function firstTruthy(body, keys) {
  for (const key of keys) {
    const value = body && typeof body === 'object' ? body[key] : undefined;
    if (jsTruthy(value)) return jsString(value);
  }
  return '';
}

/* ------------------------------ cookies ------------------------------ */

export function cookieValue(headers, name) {
  const raw = headers.get('cookie');
  if (!raw) return null;
  for (const item of raw.split(';')) {
    const trimmed = item.trim();
    const idx = trimmed.indexOf('=');
    if (idx < 0) continue;
    const key = trimmed.slice(0, idx);
    if (key === name) return trimmed.slice(idx + 1).trim();
  }
  return null;
}

/* -------------------------------- IP -------------------------------- */

export function clientIp(headers) {
  // On Workers, cf-connecting-ip is the real client address set by the edge;
  // x-real-ip / x-forwarded-for would be client-supplied and spoofable.
  const cf = headers.get('cf-connecting-ip');
  if (cf && cf.trim() !== '') return cf.trim();
  const real = headers.get('x-real-ip');
  if (real && real.trim() !== '') return real.trim();
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded.split(',');
    const last = parts[parts.length - 1].trim();
    if (last) return last;
  }
  return 'unknown';
}

/* -------------------------------- CORS ------------------------------- */

const ALLOWED_ORIGINS = ['https://citro.cn', 'https://www.citro.cn', 'https://obs.citro.cn'];

export function allowedOrigin(origin) {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  if (origin.startsWith('http://') || origin.startsWith('https://')) {
    let rest = origin.startsWith('http://') ? origin.slice(7) : origin.slice(8);
    rest = rest.split('/')[0] || '';
    let host = rest;
    const colon = rest.lastIndexOf(':');
    if (colon >= 0) {
      const port = rest.slice(colon + 1);
      if (port !== '' && /^\d+$/.test(port)) host = rest.slice(0, colon);
    }
    if (host === 'localhost' || host === '127.0.0.1') return origin;
  }
  if (origin.startsWith('capacitor://localhost') || origin.startsWith('ionic://localhost')) {
    return origin;
  }
  return null;
}

export function applyCors(headers, origin) {
  headers.set('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
  headers.set('access-control-allow-headers', 'Content-Type,X-Trash-Token');
  headers.set('access-control-max-age', '86400');
  headers.set('vary', 'Origin');
  const ct = headers.get('content-type') || '';
  if (!ct.startsWith('text/event-stream')) {
    headers.set('cache-control', 'no-store');
  }
  if (origin) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-credentials', 'true');
  }
}

export function optionsResponse(origin) {
  const headers = new Headers();
  headers.set('content-type', 'text/plain; charset=utf-8');
  applyCors(headers, origin);
  return new Response(null, { status: 204, headers });
}

export function withCors(response, origin) {
  if (response.headers.has('access-control-allow-origin')) return response;
  const headers = new Headers(response.headers);
  applyCors(headers, origin);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function withCookie(response, cookie) {
  const headers = new Headers(response.headers);
  headers.append('set-cookie', cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/* ------------------------------ crypto ids --------------------------- */

export function bytesToHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(numBytes) {
  const bytes = new Uint8Array(numBytes);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function base36(value) {
  const n = Math.trunc(value);
  if (!Number.isFinite(n) || n <= 0) return '0';
  return n.toString(36);
}

export function newId(now = Date.now()) {
  return base36(now) + randomHex(6);
}
