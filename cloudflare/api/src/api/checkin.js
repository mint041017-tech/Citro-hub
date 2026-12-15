// Daily check-in: status, bootstrap, history, actions, reflections.
// Ported 1:1 from server-rust/src/api/checkin.rs.

import {
  ApiError,
  dayStr,
  jsTruthy,
  nowMs,
  validDay,
  yesterdayStr,
} from '../core.js';
import { checkinStatus, findUser } from '../users.js';

const MAX_BODY = 16 * 1024;
const ACTION_TEXT_MAX = 60;
const REFLECTION_MAX = 120;
const STREAK_MAX = 100000;

const KINDS = [
  'career',
  'study',
  'heart',
  'social',
  'body',
  'action',
  'money',
  'rest',
  'idea',
  'tiny',
];
const ACTION_TYPES = [
  'task',
  'focus',
  'listen',
  'ledger',
  'note',
  'community',
  'manual',
];
const MOODS = ['same', 'different', 'unrated'];

const decoder = new TextDecoder('utf-8');

/* ------------------------------- helpers ------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getVal(obj, key) {
  if (!isPlainObject(obj)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function isRustWhitespace(ch) {
  return ch !== '\ufeff' && /\s/.test(ch);
}

// Rust `parse_int_str`: parseInt with leading whitespace/sign and digit prefix.
function parse_int_str(raw) {
  const chars = [...raw];
  let i = 0;
  while (i < chars.length && isRustWhitespace(chars[i])) i += 1;
  let negative = false;
  if (i < chars.length && (chars[i] === '-' || chars[i] === '+')) {
    negative = chars[i] === '-';
    i += 1;
  }
  let digits = '';
  while (i < chars.length && chars[i] >= '0' && chars[i] <= '9') {
    digits += chars[i];
    i += 1;
  }
  if (digits === '') return null;
  let big;
  try {
    big = BigInt(digits);
  } catch {
    return null;
  }
  if (big > 9223372036854775807n) return null;
  return negative ? -Number(big) : Number(big);
}

// Loose `String(value)` coercion (objects become "[object Object]").
function checkinJsString(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => (item === null || item === undefined ? '' : checkinJsString(item)))
      .join(',');
  }
  return '[object Object]';
}

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

// `Number(value)` for the JS coercions used by `checkinInt`.
function checkinJsNumber(value) {
  if (value === null) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    const lower = trimmed.toLowerCase();
    if (lower === 'inf' || lower === '+inf' || lower === 'infinity' || lower === '+infinity') {
      return Infinity;
    }
    if (lower === '-inf' || lower === '-infinity') return -Infinity;
    if (lower === 'nan' || lower === '+nan' || lower === '-nan') return NaN;
    if (!NUMBER_RE.test(trimmed)) return null;
    return Number(trimmed);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return checkinJsNumber(value[0]);
    return null;
  }
  if (typeof value === 'object') return null;
  return null;
}

// `parseInt(value, 10)` with NaN represented as null.
function jsParseInt(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.trunc(value);
  }
  if (typeof value === 'boolean') return null;
  if (typeof value === 'string') return parse_int_str(value);
  return parse_int_str(checkinJsString(value));
}

// `checkinText(v, max)` — collapse whitespace, trim, then truncate.
function checkinText(value, max) {
  let raw;
  if (value === undefined || value === null) raw = '';
  else if (typeof value === 'string') raw = value;
  else raw = checkinJsString(value);
  let out = '';
  let pendingSpace = false;
  for (const ch of raw) {
    if (/\s/.test(ch) || ch === '\ufeff') {
      pendingSpace = out.length > 0;
      continue;
    }
    if (pendingSpace) {
      out += ' ';
      pendingSpace = false;
    }
    out += ch;
  }
  const chars = [...out];
  return chars.slice(0, max).join('');
}

// `checkinInt(v, min, max, fallback)`.
function checkinInt(value, min, max, fallback) {
  if (value === undefined) return fallback;
  const number = checkinJsNumber(value);
  if (number === null || !Number.isFinite(number)) return fallback;
  const floored = Math.floor(number);
  const clamped = Math.min(Math.max(floored, min), max);
  return Math.trunc(clamped);
}

function validDate(raw) {
  if (typeof raw !== 'string' || raw.length !== 10) return false;
  if (raw[4] !== '-' || raw[7] !== '-') return false;
  for (let i = 0; i < 10; i += 1) {
    if (i === 4 || i === 7) continue;
    const code = raw.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return validDay(raw);
}

function validSignId(raw) {
  const chars = [...raw];
  if (chars.length < 2 || chars.length > 40) return false;
  return chars.every((ch) => /^[A-Za-z0-9_-]$/.test(ch));
}

function validCardId(raw) {
  const slash = raw.indexOf('/');
  if (slash < 0) return false;
  const head = raw.slice(0, slash);
  const tail = raw.slice(slash + 1);
  if (tail.length === 0 || tail.length > 4 || !/^[0-9]+$/.test(tail)) return false;
  const chars = [...head];
  if (chars.length < 1 || chars.length > 12) return false;
  for (const ch of chars) {
    if (/\s/.test(ch) || ch === '/' || ch === '\ufeff') return false;
  }
  return true;
}

function actionByKind(kind) {
  switch (kind) {
    case 'career':
      return 'task';
    case 'study':
      return 'focus';
    case 'action':
      return 'focus';
    case 'rest':
      return 'listen';
    case 'body':
      return 'listen';
    case 'money':
      return 'ledger';
    case 'social':
      return 'community';
    case 'heart':
      return 'note';
    case 'idea':
      return 'note';
    default:
      return 'manual';
  }
}

// `checkinSnapshot(b)`; null means "old client, do not create a record".
function checkinSnapshot(body) {
  if (!jsTruthy(body)) return null;
  const signId = checkinText(getVal(body, 'signId'), 40);
  if (!validSignId(signId)) return null;
  const signTitle = checkinText(getVal(body, 'signTitle'), 24);
  if (signTitle === '') return null;
  let kind = checkinText(getVal(body, 'kind'), 12);
  if (!KINDS.includes(kind)) kind = 'tiny';
  let cardId = checkinText(getVal(body, 'cardId'), 20);
  if (cardId !== '' && !validCardId(cardId)) cardId = '';
  let actionType = checkinText(getVal(body, 'actionType'), 12);
  if (!ACTION_TYPES.includes(actionType)) actionType = actionByKind(kind);
  return {
    signId,
    signTitle,
    levelIndex: checkinInt(getVal(body, 'levelIndex'), 0, 7, 0),
    kind,
    cardId: cardId === '' ? null : cardId,
    transferUsed: getVal(body, 'transferUsed') === true,
    actionText: checkinText(getVal(body, 'actionText'), ACTION_TEXT_MAX),
    actionType,
  };
}

function recordAt(doc, key) {
  const days = getVal(doc, 'days');
  if (!isPlainObject(days)) return undefined;
  return Object.prototype.hasOwnProperty.call(days, key) ? days[key] : undefined;
}

async function persistRecord(ctx, key, record) {
  await ctx.data.update('checkin-days', (doc) => {
    if (!isPlainObject(doc)) doc = {};
    let days = getVal(doc, 'days');
    if (!isPlainObject(days)) {
      days = {};
      doc.days = days;
    }
    days[key] = record;
    return doc;
  });
}

function revNumber(record) {
  const value = jsParseInt(getVal(record, 'rev'));
  return value === null ? 0 : value;
}

// `rec.rev || 0` — keeps a stored truthy value verbatim.
function revValue(record) {
  const value = getVal(record, 'rev');
  return jsTruthy(value) ? value : 0;
}

function integerValue(value) {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value)) return null;
  if (!Number.isInteger(value)) return null;
  if (Math.abs(value) <= 9223372036854775807) return value;
  return null;
}

function stringOrEmpty(value) {
  if (value === undefined || !jsTruthy(value)) return '';
  return checkinJsString(value);
}

function withStatus(status, date, today, rev) {
  const payload = { ...status };
  payload.date = date;
  payload.today = today;
  payload.rev = rev;
  return payload;
}

function keepIncoming(incoming) {
  if (incoming === undefined || incoming === null) return false;
  if (typeof incoming === 'string') return incoming.length > 0;
  if (typeof incoming === 'boolean') return incoming;
  return true;
}

async function readBody(ctx) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > MAX_BODY) throw ApiError.tooLarge('请求太大');
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

/* ------------------------------- handlers ------------------------------ */

async function stats(ctx) {
  const me = ctx.requireAuth();
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  const date = dayStr();
  const key = `u:${me.name}|${date}`;
  const doc = await ctx.data.get('checkin-days');
  const record = recordAt(doc, key);
  const rev = record !== undefined ? revValue(record) : 0;
  const todays = record === undefined ? null : record;
  return ctx.ok(withStatus(checkinStatus(user), date, todays, rev));
}

async function bootstrap(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'checkin-bootstrap', 60, 60000)) {
    throw ApiError.tooMany('请求太频繁');
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  let count = parse_int_str(ctx.query('days'));
  if (count === null || count === 0) count = 35;
  count = Math.min(Math.max(count, 7), 62);
  const date = dayStr();
  const prefix = `u:${me.name}|`;
  const doc = await ctx.data.get('checkin-days');
  const days = getVal(doc, 'days');
  let list = [];
  if (isPlainObject(days)) {
    for (const key of Object.keys(days)) {
      if (!key.startsWith(prefix)) continue;
      const record = days[key];
      const day = getVal(record, 'date');
      if (typeof day !== 'string') continue;
      if (validDate(day) && day <= date) list.push(record);
    }
  }
  list.sort((a, b) => {
    const left = getVal(a, 'date') || '';
    const right = getVal(b, 'date') || '';
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
  const keep = count;
  if (list.length > keep) list = list.slice(list.length - keep);
  const todayKey = `u:${me.name}|${date}`;
  const today = recordAt(doc, todayKey);
  const payload = checkinStatus(user);
  payload.date = date;
  payload.days = list;
  payload.today = today === undefined ? null : today;
  return ctx.ok(payload);
}

async function history(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'checkin-history', 40, 60000)) {
    throw ApiError.tooMany('请求太频繁');
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  const before = ctx.query('before');
  if (before !== '' && !validDate(before)) throw ApiError.bad('日期无效');
  let count = parse_int_str(ctx.query('limit'));
  if (count === null || count === 0) count = 35;
  count = Math.min(Math.max(count, 1), 62);
  const date = dayStr();
  const prefix = `u:${me.name}|`;
  const doc = await ctx.data.get('checkin-days');
  const days = getVal(doc, 'days');
  let list = [];
  if (isPlainObject(days)) {
    for (const key of Object.keys(days)) {
      if (!key.startsWith(prefix)) continue;
      const record = days[key];
      const day = getVal(record, 'date');
      if (typeof day !== 'string') continue;
      if (!validDate(day) || day > date) continue;
      if (before !== '' && day >= before) continue;
      list.push(record);
    }
  }
  list.sort((a, b) => {
    const left = getVal(a, 'date') || '';
    const right = getVal(b, 'date') || '';
    if (left < right) return 1;
    if (left > right) return -1;
    return 0;
  });
  const total = list.length;
  const keep = count;
  list = list.slice(0, keep);
  return ctx.ok({ days: list, hasMore: total > keep });
}

async function create(ctx) {
  await ctx.bodyBytes();
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'checkin', 30, 60000)) {
    throw ApiError.tooMany('操作太频繁');
  }
  let user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  const payload = await readBody(ctx);

  const date = dayStr();
  const yesterday = yesterdayStr();
  const rawLast = getVal(user, 'checkinLast');
  let last = rawLast === undefined ? '' : checkinJsString(rawLast);
  const parsedStreak = jsParseInt(getVal(user, 'checkinStreak'));
  let streak = parsedStreak === null ? 0 : parsedStreak;
  let dirty = false;

  // 首次上云：用客户端已有的本地连续天数做迁移，避免老用户被清零。
  if (!jsTruthy(getVal(user, 'checkinLast'))) {
    const raw = getVal(payload, 'last');
    if (raw !== undefined && jsTruthy(raw)) {
      const candidate = checkinJsString(raw);
      if (candidate === date || candidate === yesterday) {
        last = candidate;
        const incoming = jsParseInt(getVal(payload, 'streak'));
        streak = Math.min(Math.max(incoming === null ? 0 : incoming, 1), STREAK_MAX);
        dirty = true;
      }
    }
  }
  if (last !== date) {
    streak = last === yesterday ? streak + 1 : 1;
    last = date;
    dirty = true;
  }
  if (dirty) {
    const name = me.name;
    await ctx.data.update('users', (doc) => {
      if (!isPlainObject(doc)) return doc;
      if (!Array.isArray(doc.users)) return doc;
      for (const entry of doc.users) {
        if (!isPlainObject(entry)) continue;
        if (entry.name !== name) continue;
        entry.checkinLast = last;
        entry.checkinStreak = streak;
      }
      return doc;
    });
    const fresh = await findUser(ctx.data, me.name);
    if (fresh) user = fresh;
  }

  // 当天记录快照：同一天重复请求只更新快照，不重复创建。
  const snapshot = checkinSnapshot(payload);
  const key = `u:${me.name}|${date}`;
  const doc = await ctx.data.get('checkin-days');
  let record = recordAt(doc, key);
  let changed = false;
  if (snapshot !== null) {
    const now = nowMs();
    if (record === undefined) {
      const fresh = {
        date,
        actionStatus: 'pending',
        linkedId: null,
        completedActionText: null,
        completedAt: null,
        reflectionMood: null,
        reflectionText: '',
        reflectionUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        ...snapshot,
      };
      record = fresh;
      changed = true;
    } else {
      if (!isPlainObject(record)) record = {};
      let dirtyRecord = false;
      for (const field of [
        'signId',
        'signTitle',
        'levelIndex',
        'kind',
        'cardId',
        'transferUsed',
      ]) {
        const incoming = snapshot[field];
        const current = getVal(record, field);
        if (incoming === current) continue;
        if (keepIncoming(incoming)) {
          record[field] = incoming;
          dirtyRecord = true;
        }
      }
      if (getVal(record, 'actionStatus') !== 'done') {
        const text = snapshot.actionText;
        if (jsTruthy(text) && getVal(record, 'actionText') !== text) {
          record.actionText = text;
          dirtyRecord = true;
        }
        const actionType = snapshot.actionType;
        if (jsTruthy(actionType) && getVal(record, 'actionType') !== actionType) {
          record.actionType = actionType;
          dirtyRecord = true;
        }
      }
      if (dirtyRecord) {
        record.updatedAt = now;
        record.rev = revNumber(record) + 1;
        changed = true;
      }
    }
  }
  if (changed && record !== undefined) {
    await persistRecord(ctx, key, record);
  }

  const rev = record !== undefined ? revValue(record) : 0;
  const todays = record === undefined ? null : record;
  return ctx.ok(withStatus(checkinStatus(user), date, todays, rev));
}

function applyAction(record, body, now) {
  let changed = false;
  const rawActionText = getVal(body, 'actionText');
  if (rawActionText !== undefined && rawActionText !== null) {
    const text = checkinText(rawActionText, ACTION_TEXT_MAX);
    if (getVal(record, 'actionText') !== text) {
      record.actionText = text;
      changed = true;
    }
  }
  const rawActionType = getVal(body, 'actionType');
  if (rawActionType !== undefined && rawActionType !== null) {
    const actionType = checkinText(rawActionType, 12);
    if (
      ACTION_TYPES.includes(actionType) &&
      getVal(record, 'actionType') !== actionType
    ) {
      record.actionType = actionType;
      changed = true;
    }
  }
  const rawLinkedId = getVal(body, 'linkedId');
  if (rawLinkedId !== undefined && rawLinkedId !== null) {
    const linkedId = checkinText(rawLinkedId, 64);
    const target = linkedId === '' ? null : linkedId;
    if (getVal(record, 'linkedId') !== target) {
      record.linkedId = target;
      changed = true;
    }
  }
  if (getVal(body, 'done') === true) {
    if (getVal(record, 'actionStatus') !== 'done') {
      record.actionStatus = 'done';
      record.completedAt = now;
      const rawText = getVal(body, 'actionText');
      let completed;
      if (rawText !== undefined && rawText !== null) {
        completed = checkinText(rawText, ACTION_TEXT_MAX);
      } else {
        const stored = getVal(record, 'actionText');
        completed = typeof stored === 'string' ? stored : '';
      }
      record.completedActionText = completed;
      changed = true;
    }
  } else if (getVal(record, 'actionStatus') !== 'pending') {
    record.actionStatus = 'pending';
    record.completedAt = null;
    record.completedActionText = null;
    changed = true;
  }
  if (changed) {
    record.updatedAt = now;
    record.rev = revNumber(record) + 1;
  }
  return changed;
}

async function action(ctx) {
  await ctx.bodyBytes();
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'checkin-action', 40, 60000)) {
    throw ApiError.tooMany('操作太频繁');
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  const payload = await readBody(ctx);
  const date = stringOrEmpty(getVal(payload, 'date'));
  if (!validDate(date)) throw ApiError.bad('日期无效');
  const key = `u:${me.name}|${date}`;
  const doc = await ctx.data.get('checkin-days');
  let record = recordAt(doc, key);
  if (record === undefined) throw ApiError.notFound('这一天没有打卡记录');
  const revIn = integerValue(getVal(payload, 'rev'));
  if (revIn !== null && revIn !== revNumber(record)) {
    return ctx.json(
      { err: '记录已在别处更新', day: record, rev: revValue(record) },
      409,
    );
  }
  if (typeof getVal(payload, 'done') !== 'boolean') {
    throw ApiError.bad('缺少完成状态');
  }
  if (!isPlainObject(record)) record = {};
  const changed = applyAction(record, payload, nowMs());
  if (changed) await persistRecord(ctx, key, record);
  return ctx.ok({
    ok: true,
    day: record,
    rev: revValue(record),
    stats: checkinStatus(user),
  });
}

async function reflection(ctx) {
  await ctx.bodyBytes();
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'checkin-reflection', 40, 60000)) {
    throw ApiError.tooMany('操作太频繁');
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound('账号不存在');
  const payload = await readBody(ctx);
  const date = stringOrEmpty(getVal(payload, 'date'));
  if (!validDate(date)) throw ApiError.bad('日期无效');
  const key = `u:${me.name}|${date}`;
  const doc = await ctx.data.get('checkin-days');
  let record = recordAt(doc, key);
  if (record === undefined) throw ApiError.notFound('这一天没有打卡记录');
  const revIn = integerValue(getVal(payload, 'rev'));
  if (revIn !== null && revIn !== revNumber(record)) {
    return ctx.json(
      { err: '记录已在别处更新', day: record, rev: revValue(record) },
      409,
    );
  }
  let mood = stringOrEmpty(getVal(payload, 'mood'));
  if (!MOODS.includes(mood)) mood = 'unrated';
  const text = checkinText(getVal(payload, 'text'), REFLECTION_MAX);
  const now = nowMs();
  if (!isPlainObject(record)) record = {};
  record.reflectionMood = mood;
  record.reflectionText = text;
  record.reflectionUpdatedAt = now;
  record.updatedAt = now;
  record.rev = revNumber(record) + 1;
  await persistRecord(ctx, key, record);
  return ctx.ok({
    ok: true,
    day: record,
    rev: revValue(record),
    stats: checkinStatus(user),
  });
}

export default [
  { method: 'POST', path: '/api/checkin', handler: create },
  { method: 'GET', path: '/api/checkin/stats', handler: stats },
  { method: 'GET', path: '/api/checkin/bootstrap', handler: bootstrap },
  { method: 'GET', path: '/api/checkin/history', handler: history },
  { method: 'PUT', path: '/api/checkin/action', handler: action },
  { method: 'PUT', path: '/api/checkin/reflection', handler: reflection },
];
