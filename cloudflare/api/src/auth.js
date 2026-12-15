// Session/password primitives mirroring server-rust/src/auth.rs.
// Uses node:crypto for scrypt (nodejs_compat) and timing-safe comparisons.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  ApiError,
  DAY_MS,
  SESSION_DAYS,
  bytesToHex,
  cookieValue,
  jsString,
} from './core.js';

export const SESSION_COOKIE = 'trash_token';
const SCRYPT_LOG_N = 14;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_LEN = 64;

export function makeSalt() {
  return randomBytes(16).toString('hex');
}

export function makeToken() {
  return randomBytes(32).toString('hex');
}

export function newId() {
  return Date.now().toString(36) + randomBytes(6).toString('hex');
}

export function scryptHex(password, salt) {
  try {
    const out = scryptSync(password, salt, SCRYPT_LEN, {
      N: 1 << SCRYPT_LOG_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: 64 * 1024 * 1024,
    });
    return bytesToHex(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
  } catch (err) {
    console.error('scrypt failed', err && err.message);
    return null;
  }
}

export async function hashPassword(password, salt) {
  const out = scryptHex(password, salt);
  if (out === null) throw ApiError.internal('服务器内部错误');
  return out;
}

function constantTimeEq(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Unknown accounts still pay the scrypt cost (timing-uniform).
export async function verifyPassword(password, user) {
  const salt = user && typeof user.salt === 'string' ? user.salt : makeSalt();
  const computed = scryptHex(password, salt);
  if (computed === null) return false;
  const stored = user && typeof user.hash === 'string' ? user.hash : '';
  return constantTimeEq(computed, stored);
}

export function isHexToken(token) {
  return (
    typeof token === 'string' &&
    token.length > 0 &&
    token.length <= 128 &&
    /^[0-9a-fA-F]+$/.test(token)
  );
}

export function tokenFromHeaders(headers) {
  const cookie = cookieValue(headers, SESSION_COOKIE);
  if (cookie !== null && isHexToken(cookie)) return cookie;
  const raw = headers.get('x-trash-token');
  if (raw === null) return null;
  const header = raw.trim();
  if (header === '' || header.length > 128 || !/^[0-9a-fA-F]+$/.test(header)) return null;
  return header.toLowerCase();
}

// Returns { name, token } or null; expired entries are removed.
export async function resolveSession(ctx, token) {
  const doc = await ctx.data.get('sessions');
  const tokens = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.tokens : null;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return null;
  if (!Object.prototype.hasOwnProperty.call(tokens, token)) return null;
  const entry = tokens[token];
  const exp = Number(entry && entry.exp);
  if (!Number.isFinite(exp) || exp < Date.now()) {
    await ctx.data.update('sessions', (current) => {
      if (current && typeof current === 'object' && current.tokens) {
        delete current.tokens[token];
      }
    });
    return null;
  }
  const name = jsString(entry && entry.name);
  if (!name) return null;
  return { name, token };
}

export function requireAuth(ctx) {
  if (!ctx.auth) throw ApiError.unauthorized('请先登录后再操作');
  return ctx.auth;
}

export function cookieFlags(headers) {
  const protoHeader = headers.get('x-forwarded-proto') || '';
  const proto = protoHeader.split(',')[0].trim();
  const origin = headers.get('origin') || '';
  const sameSite = origin === '' || origin === 'https://citro.cn' ? 'Lax' : 'None';
  const secure = proto === 'https' || sameSite === 'None';
  return { sameSite, secure };
}

export function sessionCookie(headers, token) {
  const { sameSite, secure } = cookieFlags(headers);
  return (
    `trash_token=${token}; Path=/; HttpOnly; SameSite=${sameSite}; ` +
    `Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`
  );
}

export function clearedCookie(headers) {
  const { sameSite, secure } = cookieFlags(headers);
  return (
    `trash_token=; Path=/; HttpOnly; SameSite=${sameSite}; ` +
    `Max-Age=0${secure ? '; Secure' : ''}`
  );
}

export async function startSession(ctx, name) {
  const token = makeToken();
  const exp = Date.now() + SESSION_DAYS * DAY_MS;
  await ctx.data.update('sessions', (doc) => {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) doc = { tokens: {} };
    if (!doc.tokens || typeof doc.tokens !== 'object' || Array.isArray(doc.tokens)) doc.tokens = {};
    doc.tokens[token] = { name, exp };
    return doc;
  });
  return token;
}

// Exported for tests/other helpers; SHA-256 of a data URL payload isn't needed
// by the API, but `createHash` keeps node:crypto as the single hash source.
export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}
