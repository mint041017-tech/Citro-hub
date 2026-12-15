// Card collection: sync, today, draw, grant.
// 1:1 port of server-rust/src/api/cards.rs (routes at cards.rs:48-54).
//
// The card catalogue lives on the client / OBS; the server only stores the
// account's owned ids, credits and per-day state, and picks the random card so
// that every client of one account sees the same result.

import { ApiError, dayStr, jsString } from '../core.js';
import { findUser } from '../users.js';

const CARDS_SCOPE = 'cards';
const CARDS_MAX = 80;
const GRANT_SCOPE = 'cards-grant';
const GRANT_MAX = 120;
const WINDOW_MS = 60_000;
// `readJsonOrEmpty(req)` without an explicit limit: 16 KB.
const BODY_MAX = 16_384;
// Every `cardIdList(.., 500)` call in the Node helpers.
const OWNED_MAX = 500;
const LOGIN_MSG = '请先登录后再操作';
const NO_USER_MSG = '账号不存在';
const TOO_MANY_MSG = '操作太频繁';

const decoder = new TextDecoder('utf-8');

export default [
  { method: 'ANY', path: '/api/cards/sync', handler: sync },
  { method: 'ANY', path: '/api/cards/today', handler: today },
  { method: 'ANY', path: '/api/cards/draw', handler: draw },
  { method: 'ANY', path: '/api/cards/grant', handler: grant },
];

/* ------------------------------- handlers ------------------------------- */

// `POST /api/cards/sync` — merge a client's owned ids (and, on first install,
// its credits / daily counters) into the account.
async function sync(ctx) {
  if (ctx.method !== 'POST') return notFound();
  const me = requireMe(ctx);
  if (await ctx.rate.limited(ctx.ip, CARDS_SCOPE, CARDS_MAX, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);
  const body = await readJsonOrEmpty(ctx);
  const day = dayStr();
  const cards = cardsOf(user);
  const migrate = get(body, 'migrate') === true;

  let merged = cardIdList(get(cards, 'owned'), OWNED_MAX);
  for (const id of cardIdList(get(body, 'owned'), OWNED_MAX)) {
    if (!merged.includes(id)) merged.push(id);
  }
  merged = merged.slice(0, OWNED_MAX);
  cards.owned = merged;

  // Credits are merged only on the first migration; afterwards the server
  // wins so an old device cannot push already-spent credits back up.
  if (migrate) {
    const mine = Math.min(jsParseInt(get(cards, 'credits')), 999);
    const theirs = Math.min(jsParseInt(get(body, 'credits')), 999);
    cards.credits = Math.max(mine, theirs);
  }

  // Today's card is first-come-first-served; rerolls only happen in
  // /api/cards/today, never here.
  const keepsToday =
    isDay(get(cards, 'todayDate'), day) &&
    cardIdValid(jsString(get(cards, 'todayCard')));
  if (!keepsToday) {
    const incoming = rustTrim(jsString(get(body, 'today')));
    if (cardIdValid(incoming)) {
      cards.todayDate = day;
      cards.todayCard = incoming;
      cardAddOwned(cards, incoming);
    }
  }

  if (migrate) {
    const rounds = Math.max(
      gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameRounds')),
      Math.min(jsParseInt(get(body, 'gameRounds')), 1_000_000),
    );
    const draws = Math.max(
      gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameDraws')),
      Math.min(jsParseInt(get(body, 'gameDraws')), 1_000_000),
    );
    cards.gameDate = day;
    cards.gameRounds = rounds;
    cards.gameDraws = draws;
    const flags = get(body, 'flags');
    for (const [flag, key] of [
      ['post', 'postDate'],
      ['recipe', 'recipeDate'],
      ['chat', 'chatDate'],
    ]) {
      if (get(flags, flag) === true) cards[key] = day;
    }
  }

  await setCards(ctx, me.name, cards);
  return ctx.ok({ ok: true, state: cardState(cards) });
}

// `POST /api/cards/today` — today's card, drawn once per day unless rerolled.
async function today(ctx) {
  if (ctx.method !== 'POST') return notFound();
  const me = requireMe(ctx);
  if (await ctx.rate.limited(ctx.ip, CARDS_SCOPE, CARDS_MAX, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);
  const body = await readJsonOrEmpty(ctx);
  const candidates = cardIdList(get(body, 'candidates'), OWNED_MAX);
  if (candidates.length === 0) throw ApiError.bad('卡面目录为空');
  const day = dayStr();
  const cards = cardsOf(user);
  let current = null;
  if (isDay(get(cards, 'todayDate'), day)) {
    const card = jsString(get(cards, 'todayCard'));
    if (cardIdValid(card)) current = card;
  }
  const reroll = get(body, 'reroll') === true;
  if (current !== null && !reroll) {
    return ctx.ok({ ok: true, card: current, state: cardState(cards) });
  }
  const owned = cardIdList(get(cards, 'owned'), OWNED_MAX);
  const exclude = reroll ? current : null;
  const chosen = cardPick(candidates, owned, exclude);
  if (chosen === null) throw ApiError.bad('没有可抽的卡面');
  cards.todayDate = day;
  cards.todayCard = chosen;
  cardAddOwned(cards, chosen);
  await setCards(ctx, me.name, cards);
  return ctx.ok({ ok: true, card: chosen, state: cardState(cards) });
}

// `POST /api/cards/draw` — spend one credit on a random unowned card.
async function draw(ctx) {
  if (ctx.method !== 'POST') return notFound();
  const me = requireMe(ctx);
  if (await ctx.rate.limited(ctx.ip, CARDS_SCOPE, CARDS_MAX, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);
  const body = await readJsonOrEmpty(ctx);
  const candidates = cardIdList(get(body, 'candidates'), OWNED_MAX);
  if (candidates.length === 0) throw ApiError.bad('卡面目录为空');
  const cards = cardsOf(user);
  const before = cardState(cards);
  const credits = Number.isInteger(before.credits) ? before.credits : 0;
  if (credits <= 0) throw ApiError.bad('还没有抽卡机会');
  const owned = cardIdList(get(cards, 'owned'), OWNED_MAX);
  const chosen = cardPick(candidates, owned, null);
  if (chosen === null) throw ApiError.bad('没有可抽的卡面');
  cards.credits = credits - 1;
  cardAddOwned(cards, chosen);
  await setCards(ctx, me.name, cards);
  return ctx.ok({ ok: true, card: chosen, state: cardState(cards) });
}

// `POST /api/cards/grant` — grant a credit for a gameplay / daily action.
async function grant(ctx) {
  if (ctx.method !== 'POST') return notFound();
  const me = requireMe(ctx);
  if (await ctx.rate.limited(ctx.ip, GRANT_SCOPE, GRANT_MAX, WINDOW_MS)) {
    throw ApiError.tooMany(TOO_MANY_MSG);
  }
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.notFound(NO_USER_MSG);
  const body = await readJsonOrEmpty(ctx);
  const source = jsString(get(body, 'source'));
  const day = dayStr();
  const cards = cardsOf(user);
  let granted = false;

  if (source === 'gameRound') {
    let rounds = gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameRounds'));
    let draws = gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameDraws'));
    rounds = Math.min(rounds + 1, 1_000_000);
    // Every 7th finished round earns a credit, at most twice a day.
    if (rounds % 7 === 0 && draws < 2) {
      draws += 1;
      cards.credits = bumpCredits(cards);
      granted = true;
    }
    cards.gameDate = day;
    cards.gameRounds = rounds;
    cards.gameDraws = draws;
  } else if (source === 'post' || source === 'recipe' || source === 'chat') {
    const key = `${source}Date`;
    if (!isDay(get(cards, key), day)) {
      cards[key] = day;
      cards.credits = bumpCredits(cards);
      granted = true;
    }
  } else {
    throw ApiError.bad('未知的抽卡机会来源');
  }

  await setCards(ctx, me.name, cards);
  return ctx.ok({ ok: true, granted, state: cardState(cards) });
}

/* ------------------------------ Node helpers ------------------------------ */

function requireMe(ctx) {
  if (!ctx.auth) throw ApiError.unauthorized(LOGIN_MSG);
  return ctx.auth;
}

// `u.cards` when it is a plain object, otherwise a fresh `{}` (`cardEnsure`).
function cardsOf(user) {
  const cards = get(user, 'cards');
  return isPlainObject(cards) ? { ...cards } : {};
}

async function setCards(ctx, name, cards) {
  const stored = { ...cards };
  await ctx.data.update('users', (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.users)) {
      const user = doc.users.find((u) => isPlainObject(u) && u.name === name);
      if (user) user.cards = stored;
    }
    return doc;
  });
}

// `cardState(u)` for the stored `cards` object.
function cardState(cards) {
  const day = dayStr();
  let todayCard = null;
  if (isDay(get(cards, 'todayDate'), day)) {
    const card = jsString(get(cards, 'todayCard'));
    if (cardIdValid(card)) todayCard = card;
  }
  const rounds = gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameRounds'));
  const draws = gameCounter(get(cards, 'gameDate'), day, get(cards, 'gameDraws'));
  return {
    date: day,
    owned: cardIdList(get(cards, 'owned'), OWNED_MAX),
    credits: Math.min(999, Math.max(0, jsParseInt(get(cards, 'credits')))),
    today: todayCard,
    gameRounds: rounds,
    gameDraws: draws,
    flags: {
      post: isDay(get(cards, 'postDate'), day),
      recipe: isDay(get(cards, 'recipeDate'), day),
      chat: isDay(get(cards, 'chatDate'), day),
    },
  };
}

// `c.gameDate === d ? Math.max(0, parseInt(c.x, 10) || 0) : 0`.
function gameCounter(gameDate, day, value) {
  if (isDay(gameDate, day)) return Math.max(0, jsParseInt(value));
  return 0;
}

// `Math.min(999, Math.max(0, parseInt(c.credits, 10) || 0) + 1)`.
function bumpCredits(cards) {
  const credits = jsParseInt(get(cards, 'credits'));
  return Math.min(999, Math.max(0, credits) + 1);
}

// `cardIdList(value, max)`.
function cardIdList(value, max) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const raw of value) {
    if (out.length >= max) break;
    const id = rustTrim(jsString(raw));
    if (!cardIdValid(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

// `cardAddOwned(c, id)`.
function cardAddOwned(cards, id) {
  const owned = cardIdList(get(cards, 'owned'), OWNED_MAX);
  if (!owned.includes(id) && owned.length < OWNED_MAX) owned.push(id);
  cards.owned = owned;
}

// `cardPick(candidates, owned, exclude)`: prefer unowned cards, fall back to
// any card that is not the excluded one.
function cardPick(candidates, owned, exclude) {
  const keep = (id) => (exclude === null ? true : id !== exclude);
  const ownedSet = new Set(owned);
  const fresh = candidates.filter((id) => !ownedSet.has(id) && keep(id));
  const pool = fresh.length > 0 ? fresh : candidates.filter(keep);
  if (pool.length === 0) return null;
  return pool[randomIndex(pool.length)];
}

// Uniform integer in [0, n) from crypto.getRandomValues (rejection sampling).
function randomIndex(n) {
  if (n <= 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % n;
}

// `CARD_ID_RE = /^[\p{L}\p{N}_-]{1,20}\/\d{1,6}$/u` (split at the first `/`).
function cardIdValid(id) {
  if (typeof id !== 'string') return false;
  const slash = id.indexOf('/');
  if (slash < 0) return false;
  const group = id.slice(0, slash);
  const number = id.slice(slash + 1);
  const letters = [...group].length;
  if (letters === 0 || letters > 20) return false;
  for (const ch of group) {
    if (ch === '_' || ch === '-') continue;
    if (!/^[\p{Alphabetic}\p{N}]$/u.test(ch)) return false;
  }
  return /^[0-9]{1,6}$/.test(number);
}

// `c.todayDate === d` style comparison (strict equality with the day string).
function isDay(value, day) {
  return typeof value === 'string' && value === day;
}

// `parseInt(value, 10) || 0`.
function jsParseInt(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.trunc(value);
  }
  if (typeof value === 'string') return parseIntPrefix(value);
  return 0;
}

function parseIntPrefix(raw) {
  const trimmed = raw.replace(RUST_TRIM_START_RE, '');
  let sign = 1;
  let rest = trimmed;
  if (rest.startsWith('-')) {
    sign = -1;
    rest = rest.slice(1);
  } else if (rest.startsWith('+')) {
    rest = rest.slice(1);
  }
  let value = 0;
  let found = false;
  for (const ch of rest) {
    if (ch < '0' || ch > '9') break;
    found = true;
    // Rust saturates at i64; every consumer clamps far below that, so cap
    // accumulation to keep the result finite and exact within safe integers.
    value = Math.min(value * 10 + (ch.charCodeAt(0) - 48), 1e15);
  }
  if (!found) return 0;
  return sign * value;
}

// `readJsonOrEmpty(req, max)` followed by the caller's `|| {}`: an oversized
// or unparsable body degrades to an empty object instead of a 413.
async function readJsonOrEmpty(ctx) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > BODY_MAX) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

// Node's catch-all for a known path with an unsupported method:
// `cors(res, 404, 'text/plain', 'Not Found')` (trash.js:5817).
function notFound() {
  const headers = new Headers();
  headers.set('content-type', 'text/plain; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response('Not Found', { status: 404, headers });
}

/* ---------------------------- coercion helpers ---------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function get(value, key) {
  if (!isPlainObject(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

const RUST_WS =
  '\\t\\n\\u000b\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const RUST_TRIM_START_RE = new RegExp(`^[${RUST_WS}]+`);
const RUST_TRIM_RE = new RegExp(`^[${RUST_WS}]+|[${RUST_WS}]+$`, 'g');

function rustTrim(text) {
  return text.replace(RUST_TRIM_RE, '');
}
