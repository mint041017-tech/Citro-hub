// QR login routes, ported from server-rust/src/api/auth.rs (qr_create,
// qr_confirm, qr_poll). Rust keeps the codes in an in-process mutex map; on
// Workers they live in the D1 document `qr-logins` as
// `{ codes: { [id]: { name: string|null, exp: epochMs } } }` so every isolate
// shares them.

import { ApiError, jsString, randomHex } from '../core.js';
import { startSession } from '../auth.js';
import { findUser } from '../users.js';
import { userPayload } from './auth.js';

const QR_TTL_MS = 5 * 60 * 1000;
const QR_BODY_MAX = 16 * 1024;
const QR_DOC = 'qr-logins';

// Rust `body.get("id")` + `js_string`: only JSON objects carry a key.
function bodyId(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  return jsString(body.id);
}

function codesOf(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {};
  if (!doc.codes || typeof doc.codes !== 'object' || Array.isArray(doc.codes)) doc.codes = {};
  return doc.codes;
}

function isLive(entry, now) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  return Number(entry.exp) >= now;
}

export default [
  {
    method: 'POST',
    path: '/api/auth/qr/create',
    handler: async (ctx) => {
      if (await ctx.rate.limited(ctx.ip, 'qr', 120, 60_000)) {
        throw ApiError.tooMany('操作太频繁，稍后再试');
      }
      const now = Date.now();
      const id = randomHex(24);
      await ctx.data.update(QR_DOC, (doc) => {
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) doc = {};
        const codes = codesOf(doc);
        for (const key of Object.keys(codes)) {
          if (!isLive(codes[key], now)) delete codes[key];
        }
        codes[id] = { name: null, exp: now + QR_TTL_MS };
        doc.codes = codes;
        return doc;
      });
      return ctx.ok({ id, expiresIn: QR_TTL_MS / 1000 });
    },
  },
  {
    method: 'POST',
    path: '/api/auth/qr/confirm',
    handler: async (ctx) => {
      const me = ctx.requireAuth();
      const body = await ctx.jsonOrEmpty(QR_BODY_MAX);
      const id = bodyId(body);
      const now = Date.now();
      let expired = false;
      await ctx.data.update(QR_DOC, (doc) => {
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) doc = {};
        const codes = codesOf(doc);
        const entry = Object.prototype.hasOwnProperty.call(codes, id) ? codes[id] : null;
        if (!isLive(entry, now)) {
          delete codes[id];
          expired = true;
          return doc;
        }
        entry.name = me.name;
        return doc;
      });
      if (expired) {
        throw ApiError.bad('二维码已过期，请在电脑端刷新后重试');
      }
      return ctx.ok({ ok: true, name: me.name });
    },
  },
  {
    method: 'POST',
    path: '/api/auth/qr/poll',
    handler: async (ctx) => {
      if (await ctx.rate.limited(ctx.ip, 'qr-poll', 600, 60_000)) {
        throw ApiError.tooMany('操作太频繁，稍后再试');
      }
      const body = await ctx.jsonOrEmpty(QR_BODY_MAX);
      const id = bodyId(body);
      const now = Date.now();
      let status = null;
      let confirmed = '';
      await ctx.data.update(QR_DOC, (doc) => {
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) doc = {};
        const codes = codesOf(doc);
        const entry = Object.prototype.hasOwnProperty.call(codes, id) ? codes[id] : null;
        if (!entry) {
          status = 'expired';
          return doc;
        }
        if (!isLive(entry, now)) {
          delete codes[id];
          status = 'expired';
          return doc;
        }
        if (entry.name === null || entry.name === undefined) {
          status = 'pending';
          return doc;
        }
        confirmed = jsString(entry.name);
        delete codes[id];
        status = 'confirmed';
        return doc;
      });
      if (status === 'expired') return ctx.ok({ status: 'expired' });
      if (status === 'pending') return ctx.ok({ status: 'pending' });

      const user = await findUser(ctx.data, confirmed);
      if (!user) throw ApiError.bad('账号不存在');
      const token = await startSession(ctx, confirmed);
      const payload = {
        status: 'confirmed',
        token,
        user: await userPayload(ctx, user),
      };
      return ctx.withCookie(ctx.ok(payload), token);
    },
  },
];
