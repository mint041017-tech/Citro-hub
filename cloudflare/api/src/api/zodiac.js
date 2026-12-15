// Port of server-rust/src/api/zodiac.rs: locked zodiac sign, AI dataset,
// daily fortune proxy with D1-backed per-day cache.

import { ApiError, dayStr } from '../core.js';

const SIGN_STARS = {
  aries: 'baiyang',
  taurus: 'jinniu',
  gemini: 'shuangzi',
  cancer: 'juxie',
  leo: 'shizi',
  virgo: 'chunv',
  libra: 'tiancheng',
  scorpio: 'tianxie',
  sagittarius: 'sheshou',
  capricorn: 'mojie',
  aquarius: 'shuiping',
  pisces: 'shuangyu',
};

const MAX_BODY = 16 * 1024;
const FORT_DOC = 'zodiac-fortunes';
const UPSTREAM_TIMEOUT_MS = 15_000;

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

function jsNumberString(value) {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Math.abs(value) < 9e15) return String(value);
    return String(value);
  }
  return String(value);
}

// Rust zodiac `js_string`.
function jsStringZodiac(value) {
  if (value === undefined || value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return jsNumberString(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => (item === null || item === undefined ? '' : jsStringZodiac(item)))
      .join(',');
  }
  return '[object Object]';
}

// `String(v || '')`.
function textOrEmpty(value) {
  if (value === undefined) return '';
  if (!isTruthy(value)) return '';
  return jsStringZodiac(value);
}

function parseI64(value) {
  let negative = false;
  let rest = value;
  if (rest.startsWith('-')) {
    negative = true;
    rest = rest.slice(1);
  } else if (rest.startsWith('+')) {
    rest = rest.slice(1);
  }
  let digits = '';
  for (const ch of rest) {
    if (ch >= '0' && ch <= '9') digits += ch;
    else break;
  }
  if (digits === '') return null;
  let magnitude;
  try {
    const big = BigInt(digits);
    if (big > 9223372036854775807n) return null;
    magnitude = Number(big);
  } catch {
    return null;
  }
  return negative ? -magnitude : magnitude;
}

// Rust `parse_int_value`.
function parseIntValue(value) {
  if (value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trimStart();
    return parseI64(trimmed);
  }
  if (value === null || typeof value === 'boolean') return null;
  // Arrays/objects stringify to text starting with '[' or '{' -> no digits.
  return null;
}

function showapiStar(sign) {
  return Object.prototype.hasOwnProperty.call(SIGN_STARS, sign) ? SIGN_STARS[sign] : null;
}

function validZodiac(sign) {
  return showapiStar(sign) !== null;
}

function firstChars(text, max) {
  return [...text].slice(0, max).join('');
}

function zodiacKey(me, device) {
  if (me !== null && me !== undefined) return `u:${me}`;
  if (device === null || device === undefined || device === '') return null;
  return `d:${[...device].slice(0, 64).join('')}`;
}

function deviceId(value) {
  if (value === undefined) return null;
  if (value === null) return null;
  let text;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number') text = jsNumberString(value);
  else if (typeof value === 'boolean') text = value ? 'true' : 'false';
  else text = jsStringZodiac(value);
  return text === '' ? null : text;
}

function ensureObjectField(doc, key) {
  if (!isObj(doc[key])) doc[key] = {};
  return doc[key];
}

function s2p(value) {
  const star = parseIntValue(value);
  if (star !== null && star >= 1 && star <= 5) return 50 + star * 10;
  return null;
}

function nullable(value) {
  if (value !== undefined && isTruthy(value)) return value;
  return null;
}

function mapShowapiDay(day, sign, date) {
  if (!isObj(day)) return null;
  const generalExists = Object.prototype.hasOwnProperty.call(day, 'general_txt');
  if (!generalExists) return null;
  const general = day.general_txt;
  if (!isTruthy(general)) return null;
  let text = jsStringZodiac(general).trim();
  const notice = day.day_notice;
  if (notice !== undefined && isTruthy(notice)) {
    const noticeText = jsStringZodiac(notice).trim();
    if (text === '') text = noticeText;
    else text = `${text} ${noticeText}`;
  }
  if (text === '') return null;
  let tag = '今日开运';
  if (day.lucky_time !== undefined && isTruthy(day.lucky_time)) {
    tag = `开运 ${jsStringZodiac(day.lucky_time)}`;
  }
  const summary = day.summary_star;
  return {
    source: 'showapi',
    sign,
    day: date,
    score: s2p(summary),
    tag,
    text,
    love: s2p(day.love_star),
    work: s2p(day.work_star),
    wealth: s2p(day.money_star),
    health: s2p(summary),
    color: nullable(day.lucky_color),
    number: nullable(day.lucky_num),
    item: nullable(day.lucky_direction),
    ts: Date.now(),
  };
}

/* ------------------------------- Upstream ------------------------------- */

function monthUtc8(now) {
  const day = dayStr(now);
  const part = day.slice(5, 7);
  const month = Number.parseInt(part, 10);
  return Number.isFinite(month) ? month : 1;
}

async function fetchFortune(ctx, sign) {
  const star = showapiStar(sign);
  if (star === null) return null;
  const now = Date.now();
  const date = dayStr(now);
  const month = monthUtc8(now);
  const url =
    `https://route.showapi.com/872-1?appKey=${encodeURIComponent(ctx.cfg.showapiKey)}` +
    `&star=${encodeURIComponent(star)}&month=${month}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  let response;
  let payload;
  try {
    response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const raw = await response.text();
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  if (!isObj(payload)) return null;
  const code = objGet(payload, 'showapi_res_code');
  if (code !== 0 || typeof code !== 'number') return null;
  const body = objGet(payload, 'showapi_res_body');
  if (!isObj(body)) return null;
  const ret = objGet(body, 'ret_code');
  if (ret !== 0 || typeof ret !== 'number') return null;
  const day = objGet(body, 'day');
  if (day === undefined) return null;
  return mapShowapiDay(day, sign, date);
}

/* ------------------------------- Handlers ------------------------------- */

async function handleReadSign(ctx) {
  const me = ctx.auth ? ctx.auth.name : null;
  const device = ctx.queryOrNull('deviceId');
  const zkey = zodiacKey(me, device);
  if (zkey === null) {
    return ctx.json({ sign: null }, 400);
  }
  const doc = await ctx.data.get('zodiac-signs');
  const raw = objGet(objGet(doc, 'signs'), zkey);
  const sign = raw === undefined ? null : raw;
  const keyType = me !== null ? 'account' : 'device';
  return ctx.ok({ sign, keyType });
}

async function handleLockSign(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'zodiac-lock', 10, 60_000)) {
    throw ApiError.tooMany('操作太频繁');
  }

  const bytes = await ctx.bodyBytes();
  let payload = {};
  if (bytes.length > 0 && bytes.length <= MAX_BODY) {
    try {
      payload = JSON.parse(decoder.decode(bytes));
    } catch {
      payload = {};
    }
  } else if (bytes.length > MAX_BODY) {
    payload = {};
  }

  const sign = textOrEmpty(objGet(payload, 'sign')).trim().toLowerCase();
  if (!validZodiac(sign)) throw ApiError.bad('星座参数不正确');

  const me = ctx.auth ? ctx.auth.name : null;
  const device = deviceId(objGet(payload, 'deviceId'));
  const zkey = zodiacKey(me, device);
  if (zkey === null) throw ApiError.bad('缺少身份标识');

  const signedIn = me !== null;
  const deviceSlot = device !== null ? `d:${[...device].slice(0, 64).join('')}` : null;

  let conflict = null;
  await ctx.data.update('zodiac-signs', (current) => {
    let doc = current;
    if (!isObj(doc)) doc = {};
    const signs = ensureObjectField(doc, 'signs');
    const existing = signs[zkey];
    if (typeof existing === 'string' && existing !== sign) {
      conflict = existing;
      return doc;
    }
    signs[zkey] = sign;
    if (signedIn && deviceSlot !== null) {
      const currentValue = signs[deviceSlot];
      const existingSlot = typeof currentValue === 'string' ? currentValue : null;
      if (existingSlot === null || existingSlot === sign) {
        signs[deviceSlot] = sign;
      }
    }
    return doc;
  });

  if (conflict !== null) {
    return ctx.json({ err: '星座已锁定，不可更改', sign: conflict }, 403);
  }
  return ctx.ok({ ok: true, sign });
}

async function handleAiDataset(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'zodiac-ai', 30, 60_000)) {
    throw ApiError.tooMany('查询太频繁');
  }
  // Workers has no filesystem and the repository ships no zodiac-ai.json, so
  // `resolve_ai_path`/`read_to_string` fail exactly like a missing file in Rust.
  return ctx.json({ err: 'AI 运势数据暂不可用' }, 503);
}

async function handleFortune(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'zodiac-fort', 30, 60_000)) {
    throw ApiError.tooMany('查询太频繁');
  }
  const sign = ctx.query('sign').trim().toLowerCase();
  if (!validZodiac(sign)) throw ApiError.bad('星座参数不正确');

  const date = dayStr();
  const cacheKey = `${date}:${sign}`;
  const doc = await ctx.data.get(FORT_DOC);
  const cachedRaw = objGet(objGet(doc, 'days'), cacheKey);
  const hit = cachedRaw === undefined ? null : cachedRaw;
  if (isObj(hit) && typeof hit.text === 'string' && hit.text !== '') {
    return ctx.ok({ fortune: hit, cached: true, date });
  }

  const data = await fetchFortune(ctx, sign);
  if (data === null) {
    return ctx.json({ err: '运势接口暂不可用，请稍后再试' }, 502);
  }

  await ctx.data.update(FORT_DOC, (current) => {
    let docNext = current;
    if (!isObj(docNext)) docNext = {};
    const days = ensureObjectField(docNext, 'days');
    days[cacheKey] = data;
    return docNext;
  });

  return ctx.ok({ fortune: data, cached: false, date });
}

/* --------------------------------- Routes -------------------------------- */

export default [
  { method: 'GET', path: '/api/zodiac', handler: handleReadSign },
  { method: 'POST', path: '/api/zodiac', handler: handleLockSign },
  { method: 'GET', path: '/api/zodiac/ai', handler: handleAiDataset },
  { method: 'GET', path: '/api/zodiac/fortune', handler: handleFortune },
];
