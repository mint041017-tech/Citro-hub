// Mini-game leaderboards and the in-memory "who is playing now" table.
// 1:1 port of server-rust/src/api/games.rs (which mirrors the Node handlers
// in trash/trash.js). `games` is a bare map keyed by game id; live presence
// lives in module memory (per Worker isolate), like the Rust process-wide map.

import { ApiError } from '../core.js';
import { allUsers } from '../users.js';

// Score-board keys the frontend can submit. Must cover every playable game,
// otherwise that game silently drops off the board with a 400.
const GAME_IDS = [
  '2048',
  'memory:easy',
  'memory:std',
  'memory:hard',
  'sudoku:easy',
  'sudoku:med',
  'sudoku:hard',
  'sudoku:exp',
  'sudoku:jigsaw-medium',
  'sudoku:jigsaw-hard',
  'sudoku:jigsaw-expert',
  'sudoku:snowflake-hard',
  'sudoku:snowflake-expert',
  'sudoku:overlap-2',
  'sudoku:overlap-3',
  'sudoku:overlap-4',
  'sudoku:overlap-5',
  'sudoku:overlap-8',
  'sudoku:overlap-13',
  'sudoku:windmill-hard',
  'sudoku:windmill-expert',
  'sudoku:evenodd-hard',
  'sudoku:evenodd-expert',
  'sudoku:diag-hard',
  'sudoku:diag-expert',
  'sudoku:ineq-hard',
  'sudoku:ineq-expert',
  'sudoku:killer-hard',
  'sudoku:killer-expert',
  'sudoku:cube3d-hard',
  'sudoku:cube3d-expert',
  'nono:easy',
  'nono:std',
  'nono:hard',
  'slide:easy',
  'slide:std',
  'slide:hard',
  'snake:easy',
  'snake:std',
  'snake:hard',
  'sheep',
  'jump',
  'peng',
  'brake',
  'idiom',
  'feihua',
  'liquid',
  'winter:story',
  'winter:endless',
  // Legacy jigsaw keys, kept for clients that have not refreshed yet.
  'jigsaw:easy',
  'jigsaw:normal',
  'jigsaw:hard',
  'knockwater',
];

// Live-presence keys use the frontend page names, a different namespace from
// the score-board keys — do not merge the two lists.
const LIVE_GAMES = [
  'g2048',
  'gmem',
  'gsudoku',
  'gnono',
  'gslide',
  'gsnake',
  'gsheep',
  'gjump',
  'gpeng',
  'gbrake',
  'gidiom',
  'gfeihua',
  'gliquid',
  'gjigsaw',
  'gknockwater',
  'gwinter',
];

const GAME_ID_SET = new Set(GAME_IDS);
const LIVE_GAME_SET = new Set(LIVE_GAMES);
const LIVE_TTL_MS = 20_000;
const LIVE_PROG_MAX = 60;
const LEGACY_JSON_MAX = 16 * 1024;

// game -> [{ key, entry: { name, av, progress, ts } }]
const liveTable = new Map();

const fatalDecoder = new TextDecoder('utf-8', { fatal: true });

export default [
  { method: 'POST', path: '/api/games/score', handler: score },
  { method: 'GET', path: '/api/games/board', handler: board },
  { method: 'POST', path: '/api/games/live', handler: live },
];

/* ------------------------------- handlers ------------------------------- */

async function score(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'games', 40, 60_000)) {
    throw ApiError.tooMany('提交太频繁，稍后再试');
  }
  const payload = await legacyJson(ctx);
  const game = jsStringOrEmpty(get(payload, 'game'));
  if (!GAME_ID_SET.has(game)) {
    throw ApiError.bad('未知游戏');
  }
  // `Number(undefined)` is NaN: a missing score is invalid, unlike `null`.
  const score = hasOwn(payload, 'score')
    ? Math.floor(jsNumber(payload.score))
    : NaN;
  if (!Number.isFinite(score) || score < 0 || score > 1e9) {
    throw ApiError.bad('成绩不合法');
  }

  // Logged-in players are keyed by nickname; guests by device id (gid) so a
  // shared guest nickname can never absorb someone else's score.
  let who;
  let gid;
  if (ctx.auth) {
    who = ctx.auth.name;
    gid = '';
  } else {
    who = jsTrim(jsStringOrEmpty(get(payload, 'name')));
    if (!validGuestName(who)) {
      throw ApiError.bad('请先登录或刷新页面再试');
    }
    const rawGid = jsTrim(jsStringOrEmpty(get(payload, 'gid')));
    gid = validGid(rawGid) ? rawGid : '';
  }

  let outcome = null;
  await ctx.data.update('games', (current) => {
    const result = applyScore(current, game, who, gid, score);
    outcome = result.outcome;
    return result.slot;
  });
  if (!outcome) throw ApiError.internal('服务器内部错误');

  return ctx.ok({
    ok: true,
    improved: outcome.improved,
    best: outcome.best,
    rank: outcome.rank,
    total: outcome.total,
  });
}

async function board(ctx) {
  const game = ctx.query('game');
  if (!GAME_ID_SET.has(game)) {
    throw ApiError.bad('未知游戏');
  }
  const doc = await ctx.data.get('games');
  const entries =
    isPlainObject(doc) && hasOwn(doc, game) && Array.isArray(doc[game])
      ? doc[game]
      : [];
  const order = entries.map((_, index) => index);
  order.sort((left, right) => cmpRank(entries[left], entries[right]));

  let who;
  let gid;
  if (ctx.auth) {
    who = ctx.auth.name;
    gid = '';
  } else {
    const name = jsTrim(ctx.query('name'));
    who = validGuestName(name) ? name : '';
    const rawGid = jsTrim(ctx.query('gid'));
    gid = validGid(rawGid) ? rawGid : '';
  }
  const isMine = (entry) => {
    if (gid === '') {
      return (
        who !== '' &&
        !jsTruthy(get(entry, 'gid')) &&
        get(entry, 'name') === who
      );
    }
    return get(entry, 'gid') === gid;
  };

  let mine = null;
  for (let position = 0; position < order.length; position += 1) {
    const entry = entries[order[position]];
    if (isMine(entry)) {
      mine = {
        rank: position + 1,
        score: get(entry, 'score') === undefined ? null : entry.score,
      };
      break;
    }
  }

  // One users snapshot replaces up to 50 repeated avatar_of lookups; the
  // document does not change during this request.
  const users = order.length > 0 ? await allUsers(ctx.data) : [];
  const rows = [];
  const limit = Math.min(50, order.length);
  for (let position = 0; position < limit; position += 1) {
    const entry = entries[order[position]];
    const name = jsStringOrEmpty(get(entry, 'name'));
    const row = { rank: position + 1 };
    if (hasOwn(entry, 'name')) row.name = entry.name;
    row.av = avatarFor(users, name);
    if (hasOwn(entry, 'score')) row.score = entry.score;
    if (hasOwn(entry, 'ts')) row.ts = entry.ts;
    row.you = isMine(entry);
    rows.push(row);
  }

  return ctx.ok({ ok: true, board: rows, me: mine });
}

async function live(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'gameslive', 60, 60_000)) {
    throw ApiError.tooMany('上报太频繁，稍后再试');
  }
  const payload = await legacyJson(ctx);
  const game = jsStringOrEmpty(get(payload, 'game'));
  if (!LIVE_GAME_SET.has(game)) {
    throw ApiError.bad('未知游戏');
  }

  let id;
  let who;
  let av;
  if (ctx.auth) {
    id = `u:${ctx.auth.name}`;
    who = ctx.auth.name;
    const users = await allUsers(ctx.data);
    av = avatarFor(users, who);
  } else {
    const name = jsTrim(jsStringOrEmpty(get(payload, 'name')));
    who = validGuestName(name) ? name : '';
    const rawGid = jsTrim(jsStringOrEmpty(get(payload, 'gid')));
    if (validGid(rawGid)) id = `g:${rawGid}`;
    else if (who === '') id = '';
    else id = `n:${who}`;
    av = null;
  }

  const now = Date.now();
  const leave = jsTruthy(get(payload, 'leave'));
  const progress = slice16(
    jsStringOrEmpty(get(payload, 'progress')),
    LIVE_PROG_MAX,
  );

  pruneLive(now);
  let entries = liveTable.get(game);
  if (!entries) {
    entries = [];
    liveTable.set(game, entries);
  }
  if (id !== '') {
    if (leave) {
      entries = entries.filter((item) => item.key !== id);
      liveTable.set(game, entries);
    } else {
      const entry = {
        name: who === '' ? '游客' : who,
        av,
        progress,
        ts: now,
      };
      const position = entries.findIndex((item) => item.key === id);
      if (position >= 0) entries[position] = { key: id, entry };
      else entries.push({ key: id, entry });
    }
  }

  const list = entries.map((item) => ({
    name: item.entry.name,
    av: item.entry.av,
    progress: item.entry.progress,
    ts: item.entry.ts,
    you: item.key === id,
  }));
  return ctx.ok({ ok: true, now: Date.now(), list });
}

/* ------------------------------- helpers -------------------------------- */

// Apply one score submission to the `games` document in place.
function applyScore(slot, game, who, gid, score) {
  if (!isPlainObject(slot)) slot = {};
  const store = slot;
  if (!hasOwn(store, game) || !Array.isArray(store[game])) {
    store[game] = [];
  }
  const entries = store[game];
  if (!Array.isArray(entries)) {
    return {
      slot: store,
      outcome: { improved: false, best: null, rank: null, total: 0 },
    };
  }

  const now = Date.now();
  let index = -1;
  if (gid === '') {
    index = entries.findIndex(
      (entry) =>
        !jsTruthy(get(entry, 'gid')) && get(entry, 'name') === who,
    );
  } else {
    index = entries.findIndex((entry) => get(entry, 'gid') === gid);
    if (index < 0) {
      // One-time migration: claim an old nickname-keyed record for this device
      // instead of throwing its score away.
      const claim = entries.findIndex(
        (entry) =>
          !jsTruthy(get(entry, 'gid')) && get(entry, 'name') === who,
      );
      if (claim >= 0) {
        const record = entries[claim];
        if (isPlainObject(record)) record.gid = gid;
      }
      index = claim;
    }
  }

  let improved = false;
  if (index >= 0) {
    const record = entries[index];
    if (isPlainObject(record)) {
      if (get(record, 'name') !== who) record.name = who;
      if (score > jsNumber(get(record, 'score'))) {
        record.score = Math.trunc(score);
        record.ts = now;
        improved = true;
      }
    }
  } else {
    const record = {
      name: who,
      score: Math.trunc(score),
      ts: now,
    };
    if (gid !== '') record.gid = gid;
    entries.push(record);
    improved = true;
    index = entries.length - 1;
  }

  const order = entries.map((_, position) => position);
  order.sort((left, right) => cmpRank(entries[left], entries[right]));
  const rankPosition = order.indexOf(index);
  const rank = rankPosition >= 0 ? rankPosition + 1 : null;
  const bestValue = get(entries[index], 'score');
  const best = bestValue === undefined ? null : bestValue;
  return {
    slot: store,
    outcome: { improved, best, rank, total: entries.length },
  };
}

// `b.score - a.score || (a.ts || 0) - (b.ts || 0)` — highest first, earliest
// submission wins ties.
function cmpRank(left, right) {
  const diff = jsNumber(get(right, 'score')) - jsNumber(get(left, 'score'));
  if (!Number.isNaN(diff) && diff !== 0) return diff > 0 ? 1 : -1;
  const tie = timestampOf(left) - timestampOf(right);
  if (!Number.isNaN(tie) && tie !== 0) return tie > 0 ? 1 : -1;
  return 0;
}

function timestampOf(entry) {
  const ts = get(entry, 'ts');
  return jsTruthy(ts) ? jsNumber(ts) : 0;
}

function pruneLive(now) {
  for (const [game, entries] of liveTable) {
    const kept = entries.filter((item) => now - item.entry.ts <= LIVE_TTL_MS);
    if (kept.length === 0) liveTable.delete(game);
    else liveTable.set(game, kept);
  }
}

// Scores accept the legacy `readJsonOrEmpty` contract: oversized or malformed
// bodies degrade to `{}` instead of failing the request.
async function legacyJson(ctx) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > LEGACY_JSON_MAX || bytes.length === 0) return {};
  try {
    return JSON.parse(fatalDecoder.decode(bytes));
  } catch {
    return {};
  }
}

function validGuestName(name) {
  if (typeof name !== 'string' || !name.startsWith('游客·')) return false;
  if ([...name].length > 12) return false;
  const rest = [...name.slice(3)];
  if (rest.length < 2 || rest.length > 5) return false;
  return rest.every((ch) => ch >= '\u4e00' && ch <= '\u9fa5');
}

function validGid(gid) {
  return (
    typeof gid === 'string' &&
    gid.length >= 12 &&
    gid.length <= 40 &&
    /^[a-z0-9]+$/.test(gid)
  );
}

function avatarFor(users, name) {
  const user = users.find((u) => isPlainObject(u) && u.name === name);
  if (!user) return null;
  const av = typeof user.av === 'string' ? user.av : '';
  return av ? `/api/img/avatars/${av}` : null;
}

/* --------------------------- JS coercions ------------------------------- */

const RUST_WS =
  '\\t\\n\\u000b\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const JS_TRIM_RE = new RegExp(`^[${RUST_WS}\\ufeff]+|[${RUST_WS}\\ufeff]+$`, 'g');

function jsTrim(text) {
  return text.replace(JS_TRIM_RE, '');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value, key) {
  return isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, key);
}

function get(value, key) {
  if (!isPlainObject(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

function jsString(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => jsString(item)).join(',');
  return '[object Object]';
}

function jsStringOrEmpty(value) {
  return jsTruthy(value) ? jsString(value) : '';
}

function jsTruthy(value) {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  if (typeof value === 'string') return value.length > 0;
  return true;
}

function jsNumber(value) {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return jsNumberFromStr(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return jsNumber(value[0]);
    return NaN;
  }
  return NaN;
}

function jsNumberFromStr(raw) {
  const text = jsTrim(raw);
  if (text === '') return 0;
  if (text.startsWith('0x') || text.startsWith('0X')) {
    return parseHexI64(text.slice(2));
  }
  if (!/^[0-9+\-.eE]+$/.test(text)) return NaN;
  const parsed = Number(text);
  return Number.isNaN(parsed) ? NaN : parsed;
}

function parseHexI64(hex) {
  if (hex.length === 0) return NaN;
  let sign = 1n;
  let rest = hex;
  if (rest.startsWith('+')) rest = rest.slice(1);
  else if (rest.startsWith('-')) {
    sign = -1n;
    rest = rest.slice(1);
  }
  if (!/^[0-9a-fA-F]+$/.test(rest)) return NaN;
  const big = sign * BigInt(`0x${rest}`);
  if (big > 9223372036854775807n || big < -9223372036854775808n) return NaN;
  return Number(big);
}

// `String.prototype.slice(0, max)` counts UTF-16 units, so a surrogate pair at
// the boundary must be dropped rather than split.
function slice16(text, max) {
  let out = '';
  let width = 0;
  for (const ch of text) {
    const step = ch.length;
    if (width + step > max) break;
    width += step;
    out += ch;
  }
  return out;
}
