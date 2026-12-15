// Daily fortune draw: 8 signs / 6 slots, festival signs and reroll.
//
// Ported 1:1 from server-rust/src/api/draw.rs (routes at draw.rs:240-244,
// helpers at draw.rs:246-435, handlers at draw.rs:439-570). Data document:
// `zodiac-draws {draws:{"<zkey>|<YYYY-MM-DD>":{...}}}`.

import { ApiError, dayStr, jsTruthy } from '../core.js';

const DRAW_N = 8;
const DRAWS_DOC = 'zodiac-draws';
const DRAW_SLOTS = 6;
const MAX_BODY = 16 * 1024;

const decoder = new TextDecoder('utf-8');

/* 节日日期 -> 节日 id（与 Node `FESTIVAL_DATE_MAP` 一致，189 条）。 */
const FESTIVAL_BY_ID = {
  chunjie: ['2025-01-29', '2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23', '2032-02-11', '2033-01-31', '2034-02-19', '2035-02-08', '2036-01-28', '2037-02-15', '2038-02-04', '2039-01-24', '2040-02-12'],
  yuanxiao: ['2025-02-12', '2026-03-03', '2027-02-20', '2028-02-09', '2029-02-27', '2030-02-17', '2031-02-06', '2032-02-25', '2033-02-14', '2034-03-05', '2035-02-22', '2036-02-11', '2037-03-01', '2038-02-18', '2039-02-07', '2040-02-26'],
  longtaitou: ['2025-03-01', '2026-03-20', '2027-03-09', '2028-02-26', '2029-03-16', '2030-03-05', '2031-02-22', '2032-03-13', '2033-03-02', '2034-03-21', '2035-03-11', '2036-02-28', '2037-03-18', '2038-03-07', '2039-02-24', '2040-03-14'],
  qingming: ['2025-04-04', '2026-04-05', '2027-04-05', '2028-04-04', '2029-04-04', '2030-04-05', '2031-04-05', '2032-04-04', '2033-04-04', '2034-04-05', '2035-04-05', '2036-04-04', '2037-04-04', '2038-04-05', '2039-04-05', '2040-04-04'],
  duanwu: ['2025-05-31', '2026-06-19', '2027-06-09', '2028-05-28', '2029-06-16', '2030-06-05', '2031-06-24', '2032-06-12', '2033-06-01', '2034-06-20', '2035-06-10', '2036-05-30', '2037-06-18', '2038-06-07', '2039-05-27', '2040-06-14'],
  qixi: ['2025-08-29', '2026-08-19', '2027-08-08', '2028-08-26', '2029-08-16', '2030-08-05', '2031-08-24', '2032-08-12', '2033-08-01', '2034-08-20', '2035-08-10', '2036-08-28', '2037-08-17', '2038-08-07', '2039-08-26', '2040-08-14'],
  zhongyuan: ['2025-09-06', '2026-08-27', '2027-08-16', '2028-09-03', '2029-08-24', '2030-08-13', '2031-09-01', '2032-08-20', '2033-08-09', '2034-08-28', '2035-08-18', '2036-09-05', '2037-08-25', '2038-08-15', '2039-09-03', '2040-08-22'],
  zhongqiu: ['2025-10-06', '2026-09-25', '2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12', '2031-10-01', '2032-09-19', '2033-09-08', '2034-09-27', '2035-09-16', '2036-10-04', '2037-09-24', '2038-09-13', '2039-10-02', '2040-09-20'],
  chongyang: ['2025-10-29', '2026-10-18', '2027-10-08', '2028-10-26', '2029-10-16', '2030-10-05', '2031-10-24', '2032-10-12', '2033-10-01', '2034-10-20', '2035-10-09', '2036-10-27', '2037-10-17', '2038-10-07', '2039-10-26', '2040-10-14'],
  laba: ['2026-01-26', '2027-01-15', '2028-01-04', '2029-01-22', '2030-01-11', '2031-01-01', '2032-01-20', '2033-01-08', '2034-01-27', '2035-01-16', '2036-01-05', '2037-01-23', '2038-01-12', '2039-01-02', '2040-01-21'],
  xiaonian: ['2026-02-10', '2027-01-30', '2028-01-19', '2029-02-06', '2030-01-26', '2031-01-16', '2032-02-04', '2033-01-23', '2034-02-11', '2035-01-31', '2036-01-20', '2037-02-07', '2038-01-27', '2039-01-17', '2040-02-05'],
  chuxi: ['2026-02-16', '2027-02-05', '2028-01-25', '2029-02-12', '2030-02-02', '2031-01-22', '2032-02-10', '2033-01-30', '2034-02-18', '2035-02-07', '2036-01-27', '2037-02-14', '2038-02-03', '2039-01-23', '2040-02-11'],
};

const FESTIVAL_NAMES = {
  chunjie: '春节',
  yuanxiao: '元宵节',
  longtaitou: '龙抬头',
  qingming: '清明节',
  duanwu: '端午节',
  qixi: '七夕节',
  zhongyuan: '中元节',
  zhongqiu: '中秋节',
  chongyang: '重阳节',
  laba: '腊八节',
  xiaonian: '小年',
  chuxi: '除夕',
};

const FESTIVAL_DATES = Object.create(null);
for (const [id, dates] of Object.entries(FESTIVAL_BY_ID)) {
  for (const date of dates) FESTIVAL_DATES[date] = id;
}

/* ------------------------------- helpers ------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Rust `Value::get(&str)`: objects only, missing key -> None.
function own(obj, key) {
  if (!isPlainObject(obj)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function isObjectLike(value) {
  return value !== null && typeof value === 'object';
}

function randInt(max) {
  return Math.floor(Math.random() * max);
}

async function readPayload(ctx) {
  // `json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}))`:
  // oversized, empty or invalid bodies all degrade to `{}`.
  const bytes = await ctx.bodyBytes();
  if (bytes.length > MAX_BODY) return {};
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

// `js_string` from draw.rs (JS `String(value)` semantics for JSON values).
function deviceText(value) {
  if (value === null || value === undefined) return null;
  let text;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
  else text = String(value);
  return text.length === 0 ? null : text;
}

// `zodiacKeyOf(me, deviceId)`: 登录优先，其次设备号截断到 64 字符。
function zodiacKey(me, device) {
  if (me) return `u:${me.name}`;
  if (typeof device !== 'string' || device.length === 0) return null;
  return `d:${[...device].slice(0, 64).join('')}`;
}

function festivalIdToday() {
  const today = dayStr();
  const id = FESTIVAL_DATES[today];
  return typeof id === 'string' ? id : null;
}

function festivalName(id) {
  return Object.prototype.hasOwnProperty.call(FESTIVAL_NAMES, id)
    ? FESTIVAL_NAMES[id]
    : id;
}

async function existingDraw(ctx, ck) {
  const doc = await ctx.data.get(DRAWS_DOC);
  const draws = own(doc, 'draws');
  if (!isPlainObject(draws)) return null;
  if (!Object.prototype.hasOwnProperty.call(draws, ck)) return null;
  const hit = draws[ck];
  return hit === undefined ? null : hit;
}

function hasIdx(hit) {
  if (!isPlainObject(hit)) return false;
  return (
    Object.prototype.hasOwnProperty.call(hit, 'idx') &&
    hit.idx !== null &&
    hit.idx !== undefined
  );
}

function validSlot(slot) {
  return (
    typeof slot === 'number' &&
    Number.isInteger(slot) &&
    slot >= 0 &&
    slot < DRAW_SLOTS
  );
}

async function persistSlot(ctx, ck, slot) {
  await ctx.data.update(DRAWS_DOC, (doc) => {
    if (!isPlainObject(doc)) doc = {};
    if (!isPlainObject(doc.draws)) doc.draws = {};
    if (Object.prototype.hasOwnProperty.call(doc.draws, ck)) {
      const record = doc.draws[ck];
      if (isPlainObject(record)) record.slot = slot;
    }
    return doc;
  });
}

async function persistDraw(ctx, ck, record) {
  await ctx.data.update(DRAWS_DOC, (doc) => {
    if (!isPlainObject(doc)) doc = {};
    if (!isPlainObject(doc.draws)) doc.draws = {};
    doc.draws[ck] = record;
    return doc;
  });
}

/* 节日日：已抽记录迁移为节日签，返回固定节日 id；当日首次 first=true。 */
async function lockFestivalDraw(ctx, ck, zkey) {
  const festival = festivalIdToday();
  if (!festival) return null;
  const date = dayStr();
  const hit = await existingDraw(ctx, ck);
  const had =
    hit !== null &&
    (hasIdx(hit) || (isPlainObject(hit) && jsTruthy(own(hit, 'festival'))));
  const same =
    isPlainObject(hit) &&
    typeof own(hit, 'festival') === 'string' &&
    hit.festival === festival;
  if (hit === null || !same) {
    const record = {
      festival,
      ts: Date.now(),
      key: zkey,
    };
    if (hasIdx(hit)) record.prevIdx = hit.idx;
    await persistDraw(ctx, ck, record);
  }
  return {
    idx: null,
    festival,
    festivalName: festivalName(festival),
    first: !had,
    date,
  };
}

/* 已抽过的响应（GET 与 POST 共用）；顺手修复坏掉的 slot。 */
async function alreadyDrawn(ctx, ck, hit, date) {
  const idx =
    isPlainObject(hit) && Object.prototype.hasOwnProperty.call(hit, 'idx')
      ? hit.idx ?? null
      : null;
  const rawSlot = isPlainObject(hit) ? own(hit, 'slot') : undefined;
  let slot = rawSlot === undefined ? null : rawSlot;
  if (!validSlot(slot)) {
    const fresh = randInt(DRAW_SLOTS);
    await persistSlot(ctx, ck, fresh);
    slot = fresh;
  }
  const transfer = isPlainObject(hit) && jsTruthy(own(hit, 'transfer'));
  return ctx.ok({
    idx,
    slot,
    first: false,
    date,
    transfer,
  });
}

/* ------------------------------- handlers ------------------------------ */

async function readDraw(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'draw', 30, 60_000)) {
    throw ApiError.tooMany('查询太频繁');
  }
  const me = ctx.auth;
  const zkey = zodiacKey(me, ctx.queryOrNull('deviceId'));
  if (!zkey) throw ApiError.bad('缺少身份标识');
  const date = dayStr();
  const ck = `${zkey}|${date}`;
  const festival = await lockFestivalDraw(ctx, ck, zkey);
  if (festival) return ctx.ok(festival);
  const hit = await existingDraw(ctx, ck);
  if (hasIdx(hit)) return alreadyDrawn(ctx, ck, hit, date);
  return ctx.ok({ idx: null, slot: null, first: false, date });
}

async function draw(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'draw', 20, 60_000)) {
    throw ApiError.tooMany('操作太频繁');
  }
  const payload = await readPayload(ctx);
  const me = ctx.auth;
  const device = deviceText(own(payload, 'deviceId'));
  const zkey = zodiacKey(me, device);
  if (!zkey) throw ApiError.bad('缺少身份标识');
  const date = dayStr();
  const ck = `${zkey}|${date}`;
  const festival = await lockFestivalDraw(ctx, ck, zkey);
  if (festival) return ctx.ok(festival);
  const hit = await existingDraw(ctx, ck);
  if (hasIdx(hit)) return alreadyDrawn(ctx, ck, hit, date);
  const idx = randInt(DRAW_N);
  const slot = randInt(DRAW_SLOTS);
  const record = {
    idx,
    slot,
    ts: Date.now(),
    key: zkey,
  };
  await persistDraw(ctx, ck, record);
  return ctx.ok({ idx, slot, first: true, date });
}

async function reroll(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'drawreroll', 10, 60_000)) {
    throw ApiError.tooMany('操作太频繁');
  }
  const payload = await readPayload(ctx);
  const me = ctx.auth;
  const device = deviceText(own(payload, 'deviceId'));
  const zkey = zodiacKey(me, device);
  if (!zkey) throw ApiError.bad('缺少身份标识');
  const date = dayStr();
  const ck = `${zkey}|${date}`;
  const hit = await existingDraw(ctx, ck);
  if (!hasIdx(hit)) throw ApiError.bad('今天还没有抽签');
  const idx = hit.idx;
  if (isPlainObject(hit) && jsTruthy(own(hit, 'festival'))) {
    throw ApiError.bad('节日签不能转运');
  }
  if (isPlainObject(hit) && jsTruthy(own(hit, 'transfer'))) {
    return ctx.json(
      {
        err: '今天已经转运过了',
        idx,
        transfer: true,
      },
      409,
    );
  }
  const previous =
    typeof idx === 'number' && Number.isInteger(idx) ? idx : -1;
  if (previous !== 6 && previous !== 7) {
    throw ApiError.bad('只有下签才需要转运');
  }
  const next = randInt(6);
  const slot = randInt(DRAW_SLOTS);
  const record = {
    idx: next,
    slot,
    ts: Date.now(),
    key: zkey,
    transfer: true,
    prevIdx: previous,
  };
  await persistDraw(ctx, ck, record);
  return ctx.ok({
    ok: true,
    idx: next,
    slot,
    transfer: true,
    prevIdx: previous,
  });
}

export default [
  { method: 'GET', path: '/api/draw', handler: readDraw },
  { method: 'POST', path: '/api/draw', handler: draw },
  { method: 'POST', path: '/api/draw/reroll', handler: reroll },
];
