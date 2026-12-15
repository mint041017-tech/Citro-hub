// Push devices, in-app notifications and APNs fan-out.
// Ported 1:1 from server-rust/src/api/push.rs and server-rust/src/push_delivery.rs.
//
// Routes:
//   POST   /api/push/devices
//   DELETE /api/push/devices
//   GET    /api/notifications
//   POST   /api/notifications/read
//
// Shared data files keep the Node shapes: `push-devices`
// (`{devices: {token: {...}}}`) and `notif-read` (`{marks: {name: ms}}`).

import { ApiError } from '../core.js';

/// Node's `readJsonOrEmpty` default (`readBody(req)` limit).
const BODY_MAX = 16 * 1024;
const APNS_TIMEOUT_MS = 5000;
const APNS_TOKEN_TTL_SECS = 1800;
const THREAD_ID = 'citro-community';
const UTF8 = new TextEncoder();
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });

/* ---------------------------- JS/Rust helpers ---------------------------- */

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return plainObject(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

// Rust `Value::get(key)` only reads object members; missing -> undefined.
function field(obj, key) {
  if (!plainObject(obj)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

// Rust `js_truthy`.
function jsTruthy(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value.length > 0;
  return true;
}

// `String(value || '')` as implemented by push.rs `js_text`.
function jsText(value) {
  if (!jsTruthy(value)) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

// Plain `String(value)` for id concatenation (`undefined`/`null` included).
function jsId(value) {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

// Rust `js_number`.
function jsNumber(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    if (
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)
    ) {
      return NaN;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return jsNumber(value[0]);
    return NaN;
  }
  return NaN;
}

// Rust `number_value`: integral finite values stay integers.
function numberValue(value) {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value) && Math.abs(value) < 9_007_199_254_740_992) {
    return Math.trunc(value);
  }
  return value;
}

function utf16Len(text) {
  return text.length;
}

/// JS `String.prototype.slice(0, max)` on UTF-16 code units without
/// splitting a surrogate pair (mirrors push.rs `utf16_slice`).
function utf16Slice(text, max) {
  if (utf16Len(text) <= max) return text;
  let used = 0;
  let out = '';
  for (const ch of text) {
    const width = ch.length;
    if (used + width > max) break;
    used += width;
    out += ch;
  }
  return out;
}

async function readJsonOrEmpty(ctx, max) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > max) return null;
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(UTF8_FATAL.decode(bytes));
  } catch {
    return {};
  }
}

/* ----------------------------- Push devices ----------------------------- */

function normalizedToken(value) {
  const text = typeof value === 'string' ? value : jsText(value);
  return text.trim().toLowerCase();
}

/// `/^[a-f0-9]{64}$/i` after normalization.
function validToken(token) {
  return typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);
}

function validEnvironment(value) {
  if (value === 'production') return 'production';
  if (value === 'sandbox') return 'sandbox';
  return null;
}

/// Rebuild `{devices}` from whatever is on disk, dropping corrupt entries and
/// keeping the newest `updated` per token (Node's `normalizePushState`).
export function normalizePushState(doc) {
  const devices = {};
  const rawDevices = plainObject(doc) && plainObject(doc.devices) ? doc.devices : null;
  if (!rawDevices) return { devices };
  for (const raw of Object.values(rawDevices)) {
    if (!plainObject(raw)) continue;
    const token = jsText(field(raw, 'token')).trim().toLowerCase();
    if (!validToken(token)) continue;
    const uidRaw = field(raw, 'uid');
    if (uidRaw === undefined || !jsTruthy(uidRaw)) continue;
    const updatedRaw = field(raw, 'updated');
    let updated = updatedRaw === undefined ? 0 : jsNumber(updatedRaw);
    if (!Number.isFinite(updated)) updated = 0;
    if (hasOwn(devices, token)) {
      const existing = jsNumber(field(devices[token], 'updated'));
      if (Number.isFinite(existing) && existing >= updated) continue;
    }
    const environmentRaw = field(raw, 'environment');
    const environment =
      environmentRaw === 'production' || environmentRaw === 'sandbox'
        ? environmentRaw
        : 'production';
    devices[token] = {
      token,
      uid: jsId(uidRaw),
      session: jsText(field(raw, 'session')),
      environment,
      updated: numberValue(updated),
    };
  }
  return { devices };
}

const registerDevice = async (ctx) => {
  const me = ctx.requireAuth();
  const body = await readJsonOrEmpty(ctx, BODY_MAX);

  const token = normalizedToken(field(body, 'token'));
  if (!validToken(token)) throw ApiError.bad('invalid APNs token');
  const environment = validEnvironment(field(body, 'environment'));
  if (environment === null) throw ApiError.bad('invalid APNs environment');
  const name = String(me.name || '').trim();
  if (name === '') throw ApiError.bad('invalid push account');
  const session = String(me.token || '');
  if (session === '') throw ApiError.bad('invalid push session');

  const now = Date.now();
  await ctx.data.update('push-devices', (doc) => {
    const next = normalizePushState(doc);
    next.devices[token] = {
      token,
      uid: name,
      session,
      environment,
      updated: numberValue(now),
    };
    return next;
  });

  return ctx.ok({ ok: true });
};

const removeDevice = async (ctx) => {
  const me = ctx.requireAuth();
  const body = await readJsonOrEmpty(ctx, BODY_MAX);
  const token = normalizedToken(field(body, 'token'));

  // Node compares the raw stored uid before normalisation, so a non-string uid
  // never matches.
  const current = await ctx.data.get('push-devices');
  const devices = plainObject(current) && plainObject(current.devices) ? current.devices : null;
  const stored = devices && hasOwn(devices, token) ? devices[token] : undefined;
  const storedUid = field(stored, 'uid');
  const owned = typeof storedUid === 'string' && storedUid === me.name;

  if (owned) {
    await ctx.data.update('push-devices', (doc) => {
      const next = normalizePushState(doc);
      delete next.devices[token];
      return next;
    });
  }

  return ctx.ok({ ok: true });
};

/* ----------------------------- Notifications ---------------------------- */

const listNotifications = async (ctx) => {
  const me = ctx.requireAuth();
  const name = me.name;

  const readDoc = await ctx.data.get('notif-read');
  let lastRead = 0;
  if (plainObject(readDoc) && plainObject(readDoc.marks) && hasOwn(readDoc.marks, name)) {
    const mark = jsNumber(readDoc.marks[name]);
    if (Number.isFinite(mark)) lastRead = mark;
  }

  const postsDoc = await ctx.data.get('posts');
  const entries = [];

  if (Array.isArray(postsDoc)) {
    for (const post of postsDoc) {
      if (!plainObject(post)) continue;
      const postIdRaw = field(post, 'id');
      const postId = postIdRaw === undefined ? null : postIdRaw;
      const ownerRaw = field(post, 'uid');
      const postOwner = typeof ownerRaw === 'string' ? ownerRaw : '';
      const postText = utf16Slice(jsText(field(post, 'text')), 40);

      const comments = field(post, 'comments');
      if (Array.isArray(comments)) {
        const myCids = new Set();
        for (const comment of comments) {
          if (field(comment, 'uid') === name) {
            myCids.add(jsId(field(comment, 'id')));
          }
        }
        for (const comment of comments) {
          if (field(comment, 'uid') === name) continue;
          const reply = field(comment, 'reply');
          let isReply = false;
          if (plainObject(reply)) {
            const replyId = field(reply, 'id');
            if (replyId !== undefined) isReply = myCids.has(jsId(replyId));
          }
          let kind;
          if (isReply) kind = 'reply';
          else if (postOwner === name) kind = 'comment';
          else continue;

          const anonRaw = field(comment, 'anon');
          const anon = anonRaw !== undefined && jsTruthy(anonRaw);
          const tsField = field(comment, 'ts');
          let ts;
          if (tsField !== undefined) {
            const parsed = jsNumber(tsField);
            if (Number.isFinite(parsed)) ts = parsed;
          }
          const unread = ts !== undefined && ts > lastRead;

          const entry = {};
          entry.id = `${jsId(postId)}-${jsId(field(comment, 'id'))}`;
          entry.postId = postId;
          entry.type = kind;
          const nickRaw = anon ? field(comment, 'nick') : field(comment, 'uid');
          if (nickRaw !== undefined) entry.nick = nickRaw;
          entry.anon = anon;
          const textField = field(comment, 'text');
          if (textField !== undefined) entry.text = textField;
          entry.postText = postText;
          if (tsField !== undefined) entry.ts = tsField;
          entry.unread = unread;
          entries.push({ ts: ts === undefined ? 0 : ts, unread, payload: entry });
        }
      }

      // Likes only notify the author of the post.
      if (postOwner === name) {
        const likeTsRaw = field(post, 'likeTs');
        const likeTs =
          likeTsRaw !== undefined && jsTruthy(likeTsRaw) ? likeTsRaw : undefined;
        if (likeTs !== undefined && plainObject(likeTs)) {
          const likers = field(post, 'likers');
          if (Array.isArray(likers)) {
            for (const liker of likers) {
              const likerName = jsId(liker);
              if (likerName === name) continue;
              if (!hasOwn(likeTs, likerName)) continue;
              const ts = jsNumber(likeTs[likerName]);
              if (!Number.isFinite(ts) || ts === 0) continue;
              const unread = ts > lastRead;
              const entry = {
                id: `${jsId(postId)}-like-${likerName}`,
                postId,
                type: 'like',
                nick: likerName,
                anon: false,
                text: '',
                postText,
                ts,
                unread,
              };
              entries.push({ ts, unread, payload: entry });
            }
          }
        }
      }
    }
  }

  entries.sort((left, right) => {
    if (right.ts > left.ts) return 1;
    if (right.ts < left.ts) return -1;
    return 0;
  });

  const total = entries.length;
  let unread = 0;
  for (const entry of entries) if (entry.unread) unread += 1;
  const notifications = entries.slice(0, 30).map((entry) => entry.payload);

  return ctx.ok({ notifications, unread, total });
};

const markRead = async (ctx) => {
  const me = ctx.requireAuth();
  const name = me.name;
  const now = Date.now();

  await ctx.data.update('notif-read', (doc) => {
    if (!plainObject(doc)) doc = {};
    if (!plainObject(doc.marks)) doc.marks = {};
    doc.marks[name] = now;
    return doc;
  });

  return ctx.ok({ ok: true });
};

/* ------------------------------ APNs delivery --------------------------- */

const tokenCache = new Map();
let keyCache = { pem: '', promise: null };

function decodeBase64Utf8(raw) {
  try {
    const cleaned = String(raw).replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function normalizePrivateKey(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/\\n/g, '\n').trim();
  if (text === '') return '';
  if (!text.includes('BEGIN')) {
    const decoded = decodeBase64Utf8(text);
    if (decoded && decoded.includes('BEGIN')) {
      text = decoded.replace(/\\n/g, '\n').trim();
    }
  }
  return text;
}

function envString(env, key) {
  if (!env) return '';
  const value = env[key];
  if (value === undefined || value === null) return '';
  return String(value);
}

export function readApnsConfig(ctx) {
  const cfg = ctx.cfg || {};
  const env = ctx.env || {};
  const pick = (cfgValue, envKey, fallback = '') => {
    if (typeof cfgValue === 'string' && cfgValue !== '') return cfgValue;
    if (cfgValue !== undefined && cfgValue !== null && String(cfgValue) !== '') {
      return String(cfgValue);
    }
    const fromEnv = envString(env, envKey);
    if (fromEnv !== '') return fromEnv;
    return fallback;
  };
  const teamId = pick(cfg.apnsTeamId, 'APNS_TEAM_ID');
  const keyId = pick(cfg.apnsKeyId, 'APNS_KEY_ID');
  const bundleId = pick(cfg.apnsBundleId, 'APNS_BUNDLE_ID', 'com.chimu.crew');
  let privateKey = '';
  const direct = pick(cfg.apnsPrivateKey, 'APNS_PRIVATE_KEY');
  if (direct !== '') {
    privateKey = normalizePrivateKey(direct);
  } else {
    const b64 = envString(env, 'APNS_PRIVATE_KEY_B64') || (cfg.apnsPrivateKeyB64 ? String(cfg.apnsPrivateKeyB64) : '');
    if (b64.trim() !== '') privateKey = normalizePrivateKey(decodeBase64Utf8(b64));
  }
  const enabled =
    cfg.apnsEnabled === false
      ? false
      : cfg.apnsEnabled === true
        ? true
        : teamId !== '' && keyId !== '' && privateKey !== '';
  return { teamId, keyId, bundleId, privateKey, enabled };
}

function b64url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDer(pem) {
  if (typeof pem !== 'string' || !pem.includes('-----BEGIN')) {
    throw new Error('invalid PKCS#8 PEM');
  }
  let binary;
  try {
    const body = pem
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('-----'))
      .join('');
    if (body === '') throw new Error('empty PEM body');
    binary = atob(body);
  } catch {
    throw new Error('invalid base64 in PEM');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function importSigningKey(pem) {
  if (keyCache.pem === pem && keyCache.promise) return keyCache.promise;
  const promise = crypto.subtle.importKey(
    'pkcs8',
    pemToDer(pem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  keyCache = { pem, promise };
  promise.catch(() => {
    if (keyCache.pem === pem) keyCache = { pem: '', promise: null };
  });
  return promise;
}

/// `{alg,kid}.{iss,iat}` signed with ES256 in the fixed-width JOSE form.
async function signApnsToken(cfg, nowSec) {
  const header = `{"alg":"ES256","kid":${JSON.stringify(cfg.keyId)}}`;
  const claims = `{"iss":${JSON.stringify(cfg.teamId)},"iat":${nowSec}}`;
  const signingInput = `${b64url(UTF8.encode(header))}.${b64url(UTF8.encode(claims))}`;

  let key;
  try {
    key = await importSigningKey(cfg.privateKey);
  } catch (err) {
    throw new Error(`APNs private key invalid: ${err && err.message ? err.message : String(err)}`);
  }
  let signature;
  try {
    signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      UTF8.encode(signingInput),
    );
  } catch (err) {
    throw new Error(`APNs signing failed: ${err && err.message ? err.message : String(err)}`);
  }
  return `${signingInput}.${b64url(new Uint8Array(signature))}`;
}

async function providerToken(cfg) {
  const nowSec = Math.floor(Date.now() / 1000);
  const cacheKey = `${cfg.teamId}\u0000${cfg.keyId}\u0000${cfg.privateKey}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && nowSec - cached.issuedAt < APNS_TOKEN_TTL_SECS) {
    return cached.token;
  }
  const token = await signApnsToken(cfg, nowSec);
  tokenCache.set(cacheKey, { token, issuedAt: nowSec });
  return token;
}

/// Unique, trimmed targets: the post owner plus the replied-to author, minus the actor.
export function notificationTargets(owner, replyTo, actor) {
  const targets = [];
  const actorTrim = typeof actor === 'string' ? actor.trim() : '';
  for (const candidate of [owner, replyTo === null || replyTo === undefined ? '' : replyTo]) {
    const value = typeof candidate === 'string' ? candidate.trim() : '';
    if (value === '' || value === actorTrim) continue;
    if (!targets.includes(value)) targets.push(value);
  }
  return targets;
}

/// Live devices for `uid`: token must be bound to a session that still owns the name.
export function devicesForUser(state, uid, sessions, now) {
  const devices = [];
  const entries = plainObject(state) && plainObject(state.devices) ? state.devices : null;
  const tokens = plainObject(sessions) && plainObject(sessions.tokens) ? sessions.tokens : null;
  if (!entries || !tokens) return devices;

  for (const device of Object.values(entries)) {
    if (!plainObject(device)) continue;
    const tokenRaw = field(device, 'token');
    if (typeof tokenRaw !== 'string') continue;
    if (field(device, 'uid') !== uid || !validToken(tokenRaw)) continue;
    const sessionKey = field(device, 'session');
    if (typeof sessionKey !== 'string' || !hasOwn(tokens, sessionKey)) continue;
    const session = tokens[sessionKey];
    if (!plainObject(session)) continue;
    if (field(session, 'name') !== uid) continue;
    const expRaw = field(session, 'exp');
    const exp =
      typeof expRaw === 'number' && Number.isInteger(expRaw) ? expRaw : 0;
    if (exp < now) continue;
    const envRaw = field(device, 'environment');
    const environment = envRaw === 'sandbox' ? 'sandbox' : 'production';
    const updatedRaw = field(device, 'updated');
    const updated =
      typeof updatedRaw === 'number' && Number.isInteger(updatedRaw) ? updatedRaw : 0;
    devices.push({ token: tokenRaw, uid, environment, updated });
  }

  devices.sort((left, right) => (left.token < right.token ? -1 : left.token > right.token ? 1 : 0));
  return devices;
}

/// Drop a device only when APNs reports 410 and the stored record is unchanged.
export function applyApnsStatus(
  state,
  token,
  status,
  expectedUid,
  expectedEnvironment,
  expectedUpdated,
) {
  if (status !== 410) return null;
  const next = normalizePushState(state);
  const devices = next.devices;
  if (!hasOwn(devices, token)) return null;
  const current = devices[token];
  if (!plainObject(current)) return null;
  if (expectedUid !== undefined && expectedUid !== null) {
    const sameUid = field(current, 'uid') === expectedUid;
    const currentEnv = field(current, 'environment');
    const sameEnv =
      typeof currentEnv === 'string' && currentEnv === expectedEnvironment;
    const currentUpdated = field(current, 'updated');
    const sameUpdated =
      typeof currentUpdated === 'number' &&
      Number.isInteger(currentUpdated) &&
      currentUpdated === expectedUpdated;
    if (!sameUid || !sameEnv || !sameUpdated) return null;
  }
  delete devices[token];
  return next;
}

/// Collapse runs of spaces and clip to `max` UTF-16 units, like `push-notifications.js`.
function truncate(text, max) {
  const collapsed = String(text === undefined || text === null ? '' : text)
    .split(' ')
    .filter((part) => part.length > 0)
    .join(' ');
  const value = collapsed.trim();
  if (utf16Len(value) > max) {
    return `${utf16Slice(value, max)}…`;
  }
  return value;
}

function nonEmpty(value, fallback) {
  return value === '' ? fallback : value;
}

export function interactionPayload(kind, nick, text, postText) {
  const clipped = truncate(nick, 24);
  const name = clipped === '' ? '有人' : clipped;
  const subtitle = truncate(postText, 40);

  let title;
  let body;
  if (kind === 'reply') {
    title = `${name} 回复了你`;
    body = nonEmpty(truncate(text, 60), '给你发来了回复');
  } else if (kind === 'comment') {
    title = `${name} 评论了你的动态`;
    body = nonEmpty(truncate(text, 60), '给你写了评论');
  } else if (kind === 'like') {
    title = `${name} 赞了你的动态`;
    body = nonEmpty(truncate(text, 60), '送了你一个赞');
  } else {
    console.warn('apns unsupported notification type', kind);
    title = `${name} 评论了你的动态`;
    body = nonEmpty(truncate(text, 60), '给你写了评论');
  }

  const alert = { title, body };
  if (subtitle !== '') alert.subtitle = subtitle;

  return {
    aps: {
      alert,
      sound: 'default',
      'thread-id': THREAD_ID,
    },
  };
}

/// Send one alert payload to one token, mirroring `sendApns` in `apns.js`.
export async function sendApns(ctx, token, environment, payload) {
  const cfg = readApnsConfig(ctx);
  if (cfg.teamId === '' || cfg.keyId === '' || cfg.bundleId === '' || cfg.privateKey === '') {
    return { type: 'skipped', reason: 'APNs is not configured' };
  }

  let bearer;
  try {
    bearer = await providerToken(cfg);
  } catch (err) {
    return {
      type: 'skipped',
      reason: err && err.message ? err.message : String(err),
    };
  }

  const host = environment === 'sandbox' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APNS_TIMEOUT_MS);
  try {
    const response = await fetch(`https://${host}/3/device/${token}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${bearer}`,
        'apns-topic': cfg.bundleId,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const status = response.status;
    try {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel();
      }
    } catch {
      /* best effort */
    }
    return { type: 'status', status };
  } catch (err) {
    if (controller.signal.aborted || (err && err.name === 'AbortError')) {
      return { type: 'error', message: 'APNs request timed out' };
    }
    return {
      type: 'error',
      message: err && err.message ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function deliverCommunityPush(ctx, job) {
  const devicesDoc = await ctx.data.get('push-devices');
  const devices = normalizePushState(devicesDoc);
  const sessions = await ctx.data.get('sessions');
  const now = Date.now();
  const replyTo = job && job.replyTo !== undefined ? job.replyTo : null;
  const actor = job && job.actor !== undefined ? job.actor : '';
  const owner = job && job.owner !== undefined ? job.owner : '';
  const kind = job && job.kind !== undefined ? job.kind : 'comment';
  const nick = job && job.nick !== undefined ? job.nick : '';
  const text = job && job.text !== undefined ? job.text : '';
  const postText = job && job.postText !== undefined ? job.postText : '';

  for (const target of notificationTargets(owner, replyTo, actor)) {
    let pushKind;
    if (kind === 'like') pushKind = 'like';
    else if (kind === 'comment') pushKind = replyTo === target ? 'reply' : 'comment';
    else pushKind = kind;
    const payload = interactionPayload(pushKind, nick, text, postText);

    for (const device of devicesForUser(devices, target, sessions, now)) {
      const outcome = await sendApns(ctx, device.token, device.environment, payload);
      if (outcome.type === 'skipped') {
        console.warn('apns skipped', outcome.reason);
      } else if (outcome.type === 'status') {
        const status = outcome.status;
        if (status === 410) {
          const next = applyApnsStatus(
            devices,
            device.token,
            410,
            device.uid,
            device.environment,
            device.updated,
          );
          if (next) {
            try {
              await ctx.data.put('push-devices', next);
            } catch (err) {
              console.warn(
                'apns persist failed',
                err && err.message ? err.message : String(err),
              );
            }
          }
        } else if (status >= 400) {
          console.warn('apns HTTP error', status);
        }
      } else {
        console.warn('apns delivery failed', outcome.message);
      }
    }
  }
}

/// Fire-and-forget fan-out, matching Node's `queueCommunityPush`.
export function queueCommunityPush(ctx, job) {
  const cfg = readApnsConfig(ctx);
  if (!cfg.enabled || cfg.teamId === '' || cfg.keyId === '' || cfg.privateKey === '') {
    return undefined;
  }
  const task = deliverCommunityPush(ctx, job).catch((err) => {
    console.warn('apns delivery failed', err && err.stack ? err.stack : err);
  });
  if (typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(task);
    } catch {
      /* best effort */
    }
  }
  return task;
}

export default [
  { method: 'POST', path: '/api/push/devices', handler: registerDevice },
  { method: 'DELETE', path: '/api/push/devices', handler: removeDevice },
  { method: 'GET', path: '/api/notifications', handler: listNotifications },
  { method: 'POST', path: '/api/notifications/read', handler: markRead },
];
