// Port of server-rust/src/api/astro.rs: natal/transit charts, interpretation,
// birth data and engine version.
//
// Workers has no child_process / filesystem / Python, so the Python engine is
// never available: every handler keeps the original auth, rate-limit, body
// limit, validation and cache logic, and then returns the exact 503 JSON shape
// the Rust handler produced when the engine was unavailable.

import { createHash } from 'node:crypto';
import { ApiError, dayStr, plain404 } from '../core.js';
import { findUser } from '../users.js';

const INTERPRET_DOC = 'astro-interprets';
const ASTRO_BODY_LIMIT = 16 * 1024;
const ENGINES_UNAVAILABLE_MESSAGE =
  '服务器还没装好星盘引擎（需要 Python + kerykeion），请联系管理员';

const decoder = new TextDecoder('utf-8');

/* ------------------------------ JS helpers ------------------------------ */

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objGet(value, key) {
  return isObj(value) && Object.prototype.hasOwnProperty.call(value, key)
    ? value[key]
    : undefined;
}

function isTruthy(value) {
  if (value === null || value === undefined || value === false || value === 0 || value === '') {
    return false;
  }
  if (typeof value === 'number' && Number.isNaN(value)) return true;
  return true;
}

function astroNumberStr(raw) {
  const text = raw.trim();
  if (text === '') return 0;
  if (text.startsWith('0x') || text.startsWith('0X')) {
    const hex = text.slice(2);
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
    const value = Number.parseInt(hex, 16);
    return Number.isFinite(value) ? value : null;
  }
  if (text.startsWith('0b') || text.startsWith('0B')) {
    const bin = text.slice(2);
    if (!/^[01]+$/.test(bin)) return null;
    const value = Number.parseInt(bin, 2);
    return Number.isFinite(value) ? value : null;
  }
  if (text.startsWith('0o') || text.startsWith('0O')) {
    const oct = text.slice(2);
    if (!/^[0-7]+$/.test(oct)) return null;
    const value = Number.parseInt(oct, 8);
    return Number.isFinite(value) ? value : null;
  }
  const value = Number(text);
  return Number.isNaN(value) ? null : value;
}

// JS `Number(v)` for parsed JSON; missing (undefined) -> null.
function astroNumber(value) {
  if (value === undefined) return null;
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') return astroNumberStr(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return astroNumber(value[0]);
    return null;
  }
  return null;
}

// Rust astro `js_string`: null/missing -> "", arrays join with ",", objects
// become "[object Object]".
function jsStringAstro(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => jsStringAstro(item)).join(',');
  return '[object Object]';
}

// JS `shortStr`: stringify, collapse whitespace, trim, truncate code points.
function shortStr(value, max) {
  const raw = jsStringAstro(value);
  const collapsed = raw
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '')
    .join(' ');
  return [...collapsed].slice(0, max).join('');
}

function clampNum(value, min, max) {
  const number = astroNumber(value);
  if (number === null) return null;
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return number;
}

function truthyOr(value, fallback) {
  return isTruthy(value) ? value : fallback;
}

function firstChars(text, max) {
  return [...text].slice(0, max).join('');
}

/* ------------------------------ Birth data ------------------------------ */

function validTz(tz) {
  return /^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(tz);
}

function sanitizeBirth(value) {
  if (value === null || typeof value !== 'object') return null;
  const year = clampNum(objGet(value, 'year'), 1800, 2200);
  if (year === null) return null;
  const month = clampNum(objGet(value, 'month'), 1, 12);
  if (month === null) return null;
  const day = clampNum(objGet(value, 'day'), 1, 31);
  if (day === null) return null;
  const hour = clampNum(objGet(value, 'hour'), 0, 23);
  if (hour === null) return null;
  const minute = clampNum(objGet(value, 'minute'), 0, 59);
  if (minute === null) return null;
  const lat = clampNum(objGet(value, 'lat'), -89.9, 89.9);
  if (lat === null) return null;
  const lng = clampNum(objGet(value, 'lng'), -180, 180);
  if (lng === null) return null;

  let tz = shortStr(objGet(value, 'tz'), 64);
  if (tz === '') tz = 'Asia/Shanghai';
  if (!validTz(tz)) return null;

  const rawName = shortStr(objGet(value, 'name'), 24);
  const rawCity = shortStr(objGet(value, 'city'), 32);
  return {
    name: rawName === '' ? '本人' : rawName,
    year: Math.round(year),
    month: Math.round(month),
    day: Math.round(day),
    hour: Math.round(hour),
    minute: Math.round(minute),
    lat,
    lng,
    tz,
    city: rawCity === '' ? '未知' : rawCity,
  };
}

function sanitizeObs(value, birth) {
  const fallback = { lat: birth.lat, lng: birth.lng, tz: birth.tz, city: birth.city };
  if (value === null || value === undefined || typeof value !== 'object') return fallback;
  const lat = clampNum(objGet(value, 'lat'), -89.9, 89.9);
  const lng = clampNum(objGet(value, 'lng'), -180, 180);
  const tz = shortStr(objGet(value, 'tz'), 64);
  const city = shortStr(objGet(value, 'city'), 32);
  return {
    lat: lat === null ? birth.lat : lat,
    lng: lng === null ? birth.lng : lng,
    tz: validTz(tz) ? tz : birth.tz,
    city: city === '' ? birth.city : city,
  };
}

function birthDateExists(birth) {
  const date = new Date(Date.UTC(birth.year, birth.month - 1, birth.day));
  return (
    date.getUTCFullYear() === birth.year &&
    date.getUTCMonth() === birth.month - 1 &&
    date.getUTCDate() === birth.day
  );
}

/* ------------------------------ Cache key ------------------------------- */

function jsNum(n) {
  if (n === 0) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  return String(n);
}

function sha1Hex(text) {
  return createHash('sha1').update(new TextEncoder().encode(text)).digest('hex');
}

function astroInterpretKey(birth, scope) {
  const lat = Math.round(birth.lat * 100) / 100;
  const lng = Math.round(birth.lng * 100) / 100;
  let body =
    `"y":${birth.year},"m":${birth.month},"d":${birth.day},` +
    `"h":${birth.hour},"mi":${birth.minute},` +
    `"lat":${jsNum(lat)},"lng":${jsNum(lng)},"tz":"${birth.tz}"`;
  if (scope === 'transit') {
    body += `,"scope":"transit:${dayStr()}"`;
  }
  return sha1Hex(`{${body}}`);
}

/* --------------------------- Engine candidates --------------------------- */

function envValue(ctx, key) {
  const raw = ctx.env ? ctx.env[key] : undefined;
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed === '' ? null : trimmed;
}

function scriptCandidates(ctx) {
  const out = [];
  const fromEnv = envValue(ctx, 'ASTRO_SCRIPT');
  if (fromEnv) out.push(fromEnv);
  out.push('../zodiac-ai/astro.py');
  out.push('/www/zodiac-ai/astro.py');
  out.push('astro.py');
  return out;
}

function pyCandidates(ctx) {
  const out = [];
  const fromEnv = envValue(ctx, 'ASTRO_PY');
  if (fromEnv) out.push(fromEnv);
  out.push('venv/bin/python3');
  out.push('../zodiac-ai/venv/bin/python3');
  out.push('../zodiac-ai/.venv/bin/python3');
  out.push('/www/zodiac-ai/venv/bin/python3');
  out.push('/www/zodiac-ai/.venv/bin/python3');
  out.push('python3');
  out.push('python');
  return out;
}

function scriptMissingMessage(ctx) {
  return firstChars(
    `没找到 astro.py。已在这些位置查找：${scriptCandidates(ctx).join(' / ')}`,
    400,
  );
}

/* ------------------------------ Body parsing ----------------------------- */

async function readJsonOrEmptyAstro(ctx) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > ASTRO_BODY_LIMIT) return null;
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

/* -------------------------------- Handlers ------------------------------- */

async function chart(ctx, mode) {
  ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'astro', 40, 60_000)) {
    throw ApiError.tooMany('查询太频繁，歇一会儿再来');
  }

  const payload = await readJsonOrEmptyAstro(ctx);
  if (payload === null || typeof payload !== 'object') {
    throw ApiError.bad('请求格式不正确');
  }

  const natal = objGet(payload, 'natal');
  const birthValue = isTruthy(natal) ? natal : payload;
  const birth = sanitizeBirth(birthValue);
  if (birth === null) {
    throw ApiError.bad('出生信息不完整或超出范围（日期/时间/经纬度）');
  }
  if (!birthDateExists(birth)) {
    throw ApiError.bad('出生日期不存在，请检查');
  }

  // The Python engine cannot run on Workers. Keep the Rust payload shape
  // logic above for validation parity, then report the engine as unavailable.
  if (mode === 'transit') {
    const obs = sanitizeObs(objGet(payload, 'obs'), birth);
    void obs;
  }

  return ctx.json({ ok: false, err: ENGINES_UNAVAILABLE_MESSAGE }, 503);
}

async function handleInterpret(ctx) {
  if (ctx.method !== 'GET') {
    const response = ctx.json({ err: '仅支持 GET' }, 405);
    const headers = new Headers(response.headers);
    headers.set('allow', 'GET');
    return new Response(response.body, { status: 405, headers });
  }

  ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'astro_interpret', 30, 60_000)) {
    throw ApiError.tooMany('解读请求太频繁，稍后再试');
  }

  const raw = ctx.query('birth');
  const force = ctx.queryOrNull('force') === '1';
  const scope = ctx.queryOrNull('scope') === 'transit' ? 'transit' : 'natal';

  let birth = null;
  if (raw !== '') {
    let decoded;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      throw ApiError.bad('birth 参数不是合法 JSON：URI malformed');
    }
    let value;
    try {
      value = JSON.parse(decoded);
    } catch (err) {
      const detail = err && err.message ? err.message : '';
      throw ApiError.bad(`birth 参数不是合法 JSON：${detail}`);
    }
    birth = sanitizeBirth(value);
  }
  if (birth === null) {
    throw ApiError.bad(
      '缺少或非法的 birth（需含 year/month/day/hour/minute/lat/lng/tz）',
    );
  }

  const key = astroInterpretKey(birth, scope);
  if (!force) {
    const document = await ctx.data.get(INTERPRET_DOC);
    const items = objGet(document, 'items');
    const hit = objGet(items, key);
    if (hit !== undefined) {
      const interpretation = objGet(hit, 'interpretation');
      if (isTruthy(interpretation)) {
        return ctx.ok({
          ok: true,
          cached: true,
          key,
          scope,
          interpretation,
          summary: truthyOr(objGet(hit, 'summary'), null),
          source: truthyOr(objGet(hit, 'source'), 'local'),
          updated: truthyOr(objGet(hit, 'updated'), 0),
        });
      }
    }
  }

  // Engine unavailable: mirror `run_astro` failing to find astro.py.
  return ctx.json(
    {
      err: scriptMissingMessage(ctx),
      tried: scriptCandidates(ctx),
    },
    503,
  );
}

async function handleBirth(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'astro_birth', 30, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }

  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.unauthorized('账号不存在');

  if (ctx.method === 'GET') {
    const stored = isTruthy(objGet(user, 'birth')) ? user.birth : null;
    const updated = truthyOr(objGet(user, 'birthUpdated'), 0);
    return ctx.ok({ ok: true, birth: stored, updated });
  }

  if (ctx.method === 'DELETE') {
    if (isTruthy(objGet(user, 'birth'))) {
      const now = Date.now();
      const name = me.name;
      await ctx.data.update('users', (document) => {
        if (isObj(document) && Array.isArray(document.users)) {
          for (const entry of document.users) {
            if (isObj(entry) && entry.name === name) {
              delete entry.birth;
              entry.birthUpdated = now;
            }
          }
        }
        return document;
      });
    }
    return ctx.ok({ ok: true, birth: null });
  }

  if (ctx.method !== 'PUT' && ctx.method !== 'POST') {
    return ctx.json({ err: '支持 GET / PUT / POST / DELETE' }, 405);
  }

  const submitted = await readJsonOrEmptyAstro(ctx);
  const wrapped = objGet(submitted, 'birth');
  const candidate = isTruthy(wrapped) ? wrapped : submitted;
  const birth = sanitizeBirth(candidate);
  if (birth === null) {
    throw ApiError.bad('出生信息不完整或超出范围（日期/时间/经纬度/时区）');
  }

  const updated = Date.now();
  const birthJson = { ...birth };
  const name = me.name;
  await ctx.data.update('users', (document) => {
    if (isObj(document) && Array.isArray(document.users)) {
      for (const entry of document.users) {
        if (isObj(entry) && entry.name === name) {
          entry.birth = { ...birthJson };
          entry.birthUpdated = updated;
        }
      }
    }
    return document;
  });

  return ctx.ok({ ok: true, birth: birthJson, updated });
}

async function handleVersion(ctx) {
  if (ctx.method !== 'GET') return plain404();
  const scripts = scriptCandidates(ctx);
  return ctx.json(
    {
      ok: false,
      err: scriptMissingMessage(ctx),
      tried: scripts,
      py_candidates: pyCandidates(ctx),
      script_candidates: scripts,
    },
    503,
  );
}

/* --------------------------------- Routes -------------------------------- */

export default [
  { method: 'ANY', path: '/api/astro/natal', handler: async (ctx) => chart(ctx, 'natal') },
  { method: 'ANY', path: '/api/astro/transit', handler: async (ctx) => chart(ctx, 'transit') },
  { method: 'ANY', path: '/api/astro/interpret', handler: handleInterpret },
  { method: 'ANY', path: '/api/astro/birth', handler: handleBirth },
  { method: 'ANY', path: '/api/astro/version', handler: handleVersion },
];
