// misc: home layout, todo, calendar, ledger, mbti, kei, moyu, history.
//
// Ported 1:1 from server-rust/src/api/misc.rs (routes at misc.rs:49-59,
// blob/list validation at misc.rs:339-536, moyu at misc.rs:173-257,
// history at misc.rs:261-335). The astro.py subprocess bridge cannot run in
// a Worker (no filesystem / child_process); see `runAstro` below.

import { ApiError, dayStr, jsString, jsTruthy } from '../core.js';
import { findUser } from '../users.js';

const LOGIN_MSG = '请先登录后再操作';
const NO_USER_MSG = '账号不存在';
const TOO_MANY_MSG = '操作太频繁';
const TOO_MANY_SOON = '操作太频繁，稍后再试';
const WINDOW_MS = 60_000;
// `readJsonOrEmpty(req)` without an explicit limit: 16 KB.
const BODY_MAX = 16 * 1024;

const decoder = new TextDecoder('utf-8');

const BLOB_SPECS = {
  layout: {
    key: 'layout',
    store: 'homeLayout',
    at: 'homeLayoutAt',
    scope: 'home-layout',
    bodyMax: 64 * 1024,
    jsonMax: 24_000,
    invalid: '布局数据无效',
    tooLarge: '布局数据过大',
    echoAt: false,
  },
  todo: {
    key: 'todo',
    store: 'todo',
    at: 'todoAt',
    scope: 'todo',
    bodyMax: 260 * 1024,
    jsonMax: 200_000,
    invalid: '待办数据无效',
    tooLarge: '待办数据过大',
    echoAt: false,
  },
  calendar: {
    key: 'calendar',
    store: 'calendar',
    at: 'calendarAt',
    scope: 'calendar',
    bodyMax: 260 * 1024,
    jsonMax: 200_000,
    invalid: '日历数据无效',
    tooLarge: '日历数据过大',
    echoAt: true,
  },
  ledger: {
    key: 'ledger',
    store: 'ledger',
    at: 'ledgerAt',
    scope: 'ledger',
    bodyMax: 1100 * 1024,
    jsonMax: 1_000_000,
    invalid: '账本数据无效',
    tooLarge: '账本数据过大',
    echoAt: true,
  },
};

const LIST_SPECS = {
  mbti: {
    key: 'history',
    store: 'mbtiHistory',
    at: 'mbtiAt',
    scope: 'mbti',
    bodyMax: 240 * 1024,
    cap: 30,
    invalid: '测试历史数据无效',
    tooLarge: '测试历史数据过大',
  },
  kei: {
    key: 'history',
    store: 'keiHistory',
    at: 'keiAt',
    scope: 'kei',
    bodyMax: 240 * 1024,
    cap: 20,
    invalid: '测试档案数据无效',
    tooLarge: '测试档案数据过大',
  },
};

/* ------------------------------ helpers ------------------------------ */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Rust `Value::get(&str)`: objects only, missing key -> None.
function own(obj, key) {
  if (!isPlainObject(obj)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

// Rust `is_object_like`: `typeof value === 'object' && value !== null`
// (arrays included).
function isObjectLike(value) {
  return value !== null && typeof value === 'object';
}

async function readJsonOrEmpty(ctx, max) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > max) return {};
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

// `value || null`
function orNull(value) {
  return jsTruthy(value) ? value : null;
}

// `value || 0`
function orZero(value) {
  return jsTruthy(value) ? value : 0;
}

// `value || fallback`
function orDefault(value, fallback) {
  return jsTruthy(value) ? value : fallback;
}

function jsLen(value) {
  const text = JSON.stringify(value);
  return typeof text === 'string' ? text.length : 0;
}

// `String.prototype.slice(0, max)` on UTF-16 code units, never splitting a
// surrogate pair (mirrors misc.rs `truncate`).
function truncateUtf16(text, max) {
  let out = '';
  let used = 0;
  for (const ch of text) {
    const width = ch.length;
    if (used + width > max) break;
    out += ch;
    used += width;
  }
  return out;
}

// Node's catch-all for a known path with an unsupported method:
// `cors(res, 404, 'text/plain', 'Not Found')` (misc.rs `not_found`).
function notFound() {
  const headers = new Headers();
  headers.set('content-type', 'text/plain; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response('Not Found', { status: 404, headers });
}

function requireLogin(ctx) {
  if (!ctx.auth) throw ApiError.unauthorized(LOGIN_MSG);
  return ctx.auth;
}

// `saveUsers()` after assigning a handful of fields on the account record.
async function setFields(ctx, name, fields) {
  await ctx.data.update('users', (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.users)) {
      const user = doc.users.find((u) => isPlainObject(u) && u.name === name);
      if (user) {
        for (const [key, value] of fields) user[key] = value;
      }
    }
    return doc;
  });
}

/* --------------------------- shared blob / list --------------------------- */

async function blob(ctx, me, spec) {
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);

  if (ctx.method === 'GET') {
    return ctx.ok({
      [spec.key]: orNull(user[spec.store]),
      at: orZero(user[spec.at]),
    });
  }

  if (await ctx.rate.limited(ctx.ip, spec.scope, 60, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }

  const parsed = await readJsonOrEmpty(ctx, spec.bodyMax);
  const value = own(parsed, spec.key);
  /* Arrays pass Node's `typeof === 'object'` check, so they pass here too. */
  if (!isObjectLike(value)) throw ApiError.bad(spec.invalid);
  if (jsLen(value) > spec.jsonMax) throw ApiError.bad(spec.tooLarge);

  const at = Date.now();
  await setFields(ctx, me.name, [
    [spec.store, value],
    [spec.at, at],
  ]);
  if (spec.echoAt) return ctx.ok({ ok: true, at });
  return ctx.ok({ ok: true });
}

async function list(ctx, me, spec) {
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);

  if (ctx.method === 'GET') {
    const history = Array.isArray(user[spec.store]) ? user[spec.store] : [];
    return ctx.ok({
      history,
      at: orZero(user[spec.at]),
    });
  }

  if (await ctx.rate.limited(ctx.ip, spec.scope, 60, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }

  const parsed = await readJsonOrEmpty(ctx, spec.bodyMax);
  const rows = own(parsed, spec.key);
  if (!Array.isArray(rows)) throw ApiError.bad(spec.invalid);

  const history = rows.filter((row) => isPlainObject(row)).slice(0, spec.cap);
  if (jsLen(history) > 200_000) throw ApiError.bad(spec.tooLarge);

  const at = Date.now();
  await setFields(ctx, me.name, [
    [spec.store, history],
    [spec.at, at],
  ]);
  return ctx.ok({ ok: true, at });
}

/* ------------------------------- handlers ------------------------------- */

async function homeLayout(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return blob(ctx, me, BLOB_SPECS.layout);
}

async function todo(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return blob(ctx, me, BLOB_SPECS.todo);
}

async function calendar(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return blob(ctx, me, BLOB_SPECS.calendar);
}

async function ledger(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return blob(ctx, me, BLOB_SPECS.ledger);
}

async function mbti(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return list(ctx, me, LIST_SPECS.mbti);
}

async function kei(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return notFound();
  const me = requireLogin(ctx);
  return list(ctx, me, LIST_SPECS.kei);
}

// `/^([01]\d|2[0-3]):[0-5]\d$/` — "HH:MM" in 24h time.
function isHHMM(text) {
  return typeof text === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text);
}

// `GET|PUT|POST /api/moyu/config` — work/break schedule.
async function moyuConfig(ctx) {
  const me = requireLogin(ctx);
  if (await ctx.rate.limited(ctx.ip, 'moyu_cfg', 30, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_SOON);
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.unauthorized(NO_USER_MSG);

  if (ctx.method === 'GET') {
    return ctx.ok({
      ok: true,
      config: orNull(user.moyuConfig),
      updated: orZero(user.moyuUpdated),
    });
  }
  if (ctx.method !== 'PUT' && ctx.method !== 'POST') {
    throw new ApiError(405, '支持 GET / PUT / POST');
  }

  const body = await readJsonOrEmpty(ctx, BODY_MAX);
  const rawConfig = own(body, 'config');
  const cfg = isPlainObject(rawConfig) ? rawConfig : null;

  const rawRest = cfg ? cfg.rest : undefined;
  if (!Array.isArray(rawRest)) throw ApiError.bad('摸鱼配置格式不正确');
  const rest = rawRest
    .map((value) => Number(value))
    .filter((day) => day >= 0 && day <= 6);

  const start = jsString(cfg ? cfg.start : undefined);
  const end = jsString(cfg ? cfg.end : undefined);
  if (!isHHMM(start) || !isHHMM(end)) {
    throw ApiError.bad('摸鱼配置格式不正确');
  }

  /* Lunch break is optional, but when present it must be a valid window. */
  const rawBreakStart = cfg ? cfg.breakStart : undefined;
  const rawBreakEnd = cfg ? cfg.breakEnd : undefined;
  let breakStart = null;
  let breakEnd = null;
  if (jsTruthy(rawBreakStart) || jsTruthy(rawBreakEnd)) {
    const bs = jsString(rawBreakStart);
    const be = jsString(rawBreakEnd);
    if (!isHHMM(bs) || !isHHMM(be) || bs >= be) {
      throw ApiError.bad('中途休息时间不正确');
    }
    breakStart = bs;
    breakEnd = be;
  }

  const config = { rest, start, end, breakStart, breakEnd };
  const updated = Date.now();
  await setFields(ctx, me.name, [
    ['moyuConfig', config],
    ['moyuUpdated', updated],
  ]);
  return ctx.ok({ ok: true, config, updated });
}

/* ---------------------------- astro subprocess ---------------------------- */

// Candidate list from misc.rs `script_candidates()`. The Worker has no
// filesystem, so `runAstro` always reports the same "astro.py missing" error
// the server reports when the script is absent (truncated to 400 UTF-16 units
// by the handler, exactly like misc.rs:330-333).
function astroScriptCandidates(ctx) {
  const candidates = [];
  const raw = ctx.env && ctx.env.ASTRO_SCRIPT;
  if (typeof raw === 'string' && raw.trim() !== '') candidates.push(raw.trim());
  candidates.push('../zodiac-ai/astro.py');
  candidates.push('/www/zodiac-ai/astro.py');
  candidates.push('astro.py');
  return candidates;
}

async function runAstro(ctx, mode, payload) {
  // Workers cannot spawn Python (`astro.py`) or inspect the filesystem.
  // Cache hits are still served 1:1; a cache miss fails like a host with no
  // astro.py installed.
  void mode;
  void payload;
  throw new Error(
    `没找到 astro.py。已在这些位置查找：${astroScriptCandidates(ctx).join(' / ')}`,
  );
}

// `GET /api/history/today?force=1` — "this day in history", cached per day.
// Public (no login); 10 refreshes per minute per IP when the cache misses.
async function historyToday(ctx) {
  if (ctx.method !== 'GET') return notFound();
  const force = ctx.query('force') === '1';
  const today = dayStr();

  if (!force) {
    const cached = await ctx.data.get('history-today');
    if (
      isPlainObject(cached) &&
      cached.date === today &&
      Array.isArray(cached.items) &&
      cached.items.length > 0
    ) {
      return ctx.ok({
        ok: true,
        cached: true,
        date: cached.date,
        items: cached.items,
        source: orDefault(cached.source, 'ai'),
        ts: orZero(cached.ts),
      });
    }
  }

  if (await ctx.rate.limited(ctx.ip, 'history', 10, WINDOW_MS)) {
    throw ApiError.tooMany('刷新太快啦，稍后再试');
  }

  const month = Number.parseInt(today.slice(5, 7), 10) || 0;
  const dayOfMonth = Number.parseInt(today.slice(8, 10), 10) || 0;

  let result;
  try {
    result = await runAstro(ctx, 'history', { month, day: dayOfMonth });
  } catch (err) {
    const message = err && typeof err.message === 'string' ? err.message : String(err);
    throw new ApiError(503, truncateUtf16(message, 400));
  }

  const itemsField = own(result, 'items');
  const usable =
    jsTruthy(own(result, 'ok')) &&
    Array.isArray(itemsField) &&
    itemsField.length > 0;
  if (!usable) {
    let message = jsString(own(result, 'err'));
    if (message === '') message = '历史上的今天生成失败';
    throw ApiError.badGateway(message);
  }

  const items = itemsField;
  const source = orDefault(own(result, 'source'), 'ai');
  const ts = Date.now();
  await ctx.data.put('history-today', {
    date: today,
    items,
    source,
    ts,
  });
  return ctx.ok({
    ok: true,
    cached: false,
    date: today,
    items,
    source,
    ts,
  });
}

export default [
  { method: 'ANY', path: '/api/home/layout', handler: homeLayout },
  { method: 'ANY', path: '/api/todo', handler: todo },
  { method: 'ANY', path: '/api/calendar', handler: calendar },
  { method: 'ANY', path: '/api/ledger', handler: ledger },
  { method: 'ANY', path: '/api/mbti', handler: mbti },
  { method: 'ANY', path: '/api/kei', handler: kei },
  { method: 'ANY', path: '/api/moyu/config', handler: moyuConfig },
  { method: 'ANY', path: '/api/history/today', handler: historyToday },
];
