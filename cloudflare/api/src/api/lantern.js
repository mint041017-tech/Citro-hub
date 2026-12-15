// Mid-Autumn lantern riddles (灯谜 + emoji 附加题).
// Ported 1:1 from server-rust/src/api/lantern.rs.

import {
  ApiError,
  dayStrOf,
  jsTruthy,
  nextDayStr,
  nowMs,
  parseDay,
} from '../core.js';

// 中秋档期（与 Node `LANTERN_WINDOW` 一致）。
const ZQ_DATES = [
  '2025-10-06',
  '2026-09-25',
  '2027-09-15',
  '2028-10-03',
  '2029-09-22',
];

const MAX_BODY = 16 * 1024;

const RIDDLES = [
  { id: 1, q: '十五的月亮（打一成语）', a: ['正大光明'] },
  { id: 2, q: '中秋赏菊（打一成语）', a: ['花好月圆'] },
  { id: 3, q: '举头望明月（打一中药名）', a: ['当归'] },
  { id: 4, q: '广寒宫中伴嫦娥（打一动物）', a: ['玉兔'] },
  { id: 5, q: '圆圆甜饼香又甜，中秋家家都尝鲜（打一食物）', a: ['月饼'] },
  { id: 6, q: '夜空挂银盘，十五圆又满（打一天体）', a: ['月亮'] },
  { id: 7, q: '云盖中秋月（打一字）', a: ['育'] },
  { id: 8, q: '中秋去旅游（打一成语）', a: ['喜出望外'] },
  { id: 9, q: '八月十五的月亮（打一山西地名）', a: ['太原'] },
  { id: 10, q: '嫦娥的居所（打一神话地名）', a: ['广寒宫'] },
  { id: 11, q: '中秋桂下叙家常（打一成语）', a: ['花前月下'] },
  { id: 12, q: '十五天（打一字）', a: ['胖'] },
  { id: 13, q: '掬水月在手（打一成语）', a: ['掌上明珠'] },
  { id: 14, q: '八月十五分月饼（打一成语）', a: ['平分秋色'] },
  { id: 15, q: '中秋国庆传捷报（打一成语）', a: ['节节胜利'] },
  { id: 16, q: '中秋结伴去出游（打一旅游名词）', a: ['观光团'] },
  { id: 17, q: '中秋过后又重阳（打一俗语）', a: ['一节接一节'] },
  { id: 18, q: '嫦娥奔月（打一成语）', a: ['远走高飞'] },
  { id: 19, q: '中秋家家庆团圆（打一成语）', a: ['普天同庆'] },
  { id: 20, q: '月有阴晴圆缺（打一财经名词）', a: ['盈亏'] },
  { id: 21, q: '一轮明月照窗前（打一礼貌用语）', a: ['光临寒舍'] },
  { id: 22, q: '广寒宫的桂树（打一成语）', a: ['高不可攀'] },
  { id: 23, q: '一轮明月挂疏林（打一字）', a: ['梦'] },
  { id: 24, q: '广寒宫中奏仙乐（打一成语）', a: ['不同凡响'] },
  { id: 25, q: '明月松间照（打一成语）', a: ['黑白分明'] },
  { id: 26, q: '中秋前后巧相逢（打一字）', a: ['种'] },
  { id: 27, q: '中秋大丰收（打一江苏城市）', a: ['常熟'] },
  { id: 28, q: '明月照我还（打一成语）', a: ['回光返照'] },
  { id: 29, q: '闰八月（打一成语）', a: ['多事之秋'] },
  { id: 30, q: '举杯邀月成三人（打一成语）', a: ['举一反三'] },
];

const EMOJI_RIDDLES = [
  { id: 1, emoji: '👀🚀🌈💃', a: ['眉飞色舞'] },
  { id: 2, emoji: '9️⃣🐂1️⃣🐱', a: ['九牛一毛'] },
  { id: 3, emoji: '🪑🗾👀🌌', a: ['坐井观天'] },
  { id: 4, emoji: '🖊️🛶🔍🗡️', a: ['刻舟求剑'] },
  { id: 5, emoji: '🐑➡️🐅👄', a: ['羊入虎口'] },
  { id: 6, emoji: '🖌️🐍➕🦶', a: ['画蛇添足'] },
  { id: 7, emoji: '👊🌿😲🐍', a: ['打草惊蛇'] },
  { id: 8, emoji: '❌🐑🧱🏠', a: ['亡羊补牢'] },
  { id: 9, emoji: '🐟👀👹🐷', a: ['鱼目混珠'] },
  { id: 10, emoji: '👀🍓⛔️🥵', a: ['望梅止渴'] },
  { id: 11, emoji: '🐔✈🐕🕺', a: ['鸡飞狗跳'] },
  { id: 12, emoji: '1️⃣👀🕰💘', a: ['一见钟情'] },
  { id: 13, emoji: '❤️❤️🤝👣', a: ['心心相印'] },
  { id: 14, emoji: '🚗💧🐎🐉', a: ['车水马龙'] },
  { id: 15, emoji: '👨🤸🐎🤯', a: ['人仰马翻'] },
  { id: 16, emoji: '🍜🔴👂🦅', a: ['面红耳赤'] },
  { id: 17, emoji: '🔙❤️≈🏹', a: ['归心似箭'] },
  { id: 18, emoji: '😠🔥🏹🔥', a: ['怒火中烧'] },
  { id: 19, emoji: '🚶🐎👀🌼', a: ['走马观花'] },
  { id: 20, emoji: '👋👂👤🔔', a: ['掩耳盗铃'] },
  { id: 21, emoji: '🍃👴😍🐉', a: ['叶公好龙'] },
  { id: 22, emoji: '🐔✈️🐕👯', a: ['鸡飞狗跳'] },
  { id: 23, emoji: '👓🕵️‍♂️🦣', a: ['盲人摸象'] },
  { id: 24, emoji: '💧➡️🛣️✅', a: ['水到渠成'] },
  { id: 25, emoji: '💨🌸❄️🌙', a: ['风花雪月'] },
  { id: 26, emoji: '💋❌🦷🥶', a: ['唇亡齿寒'] },
  { id: 27, emoji: '👨‍🦱⬆️🐎🌀', a: ['人仰马翻'] },
  { id: 28, emoji: '🥛🏹🐍👀', a: ['杯弓蛇影'] },
  { id: 29, emoji: '🕷️🧵🐎👣', a: ['蛛丝马迹'] },
  { id: 30, emoji: '🐉🐎💪', a: ['龙马精神'] },
];

const LANTERN_PUNCT = new Set([
  '　', '·', '・', '，', ',', '。', '.', '！', '!', '？', '?', '、', ';',
  '；', ':', '：', "'", '"', '“', '”', '‘', '’', '（', '）', '(', ')',
  '【', '】', '[', ']',
]);

const decoder = new TextDecoder('utf-8');

/* ------------------------------- helpers ------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getOwn(obj, key) {
  if (!isPlainObject(obj)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function isRustWhitespace(ch) {
  return ch !== '\ufeff' && /\s/.test(ch);
}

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

function parseI64Strict(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  if (!/^[+-]?[0-9]+$/.test(raw)) return null;
  let big;
  try {
    big = BigInt(raw);
  } catch {
    return null;
  }
  if (big < -9223372036854775808n || big > 9223372036854775807n) return null;
  return Number(big);
}

function parseIntValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.trunc(value);
  }
  if (typeof value === 'boolean') return null;
  if (typeof value === 'string') return parse_int_str(value);
  // Arrays/objects serialize starting with `[` or `{`; no leading digits.
  return null;
}

function lanternJsString(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => (item === null || item === undefined ? '' : lanternJsString(item)))
      .join(',');
  }
  return '[object Object]';
}

// `lanternNorm(s)` — trim, lowercase and drop punctuation/whitespace.
function lanternNorm(raw) {
  let out = '';
  for (const ch of raw.trim().toLowerCase()) {
    if (/\s/.test(ch) || LANTERN_PUNCT.has(ch)) continue;
    out += ch;
  }
  return out;
}

function answerOk(answers, answer) {
  const normalized = lanternNorm(answer);
  if (normalized === '') return false;
  return answers.some((candidate) => lanternNorm(candidate) === normalized);
}

function dayBox(doc, date) {
  const days = getOwn(doc, 'days');
  if (!isPlainObject(days)) return undefined;
  return Object.prototype.hasOwnProperty.call(days, date) ? days[date] : undefined;
}

function solversOf(day, id) {
  if (!isPlainObject(day)) return [];
  const solves = getOwn(day, 'solves');
  if (!isPlainObject(solves)) return [];
  const key = String(id);
  if (!Object.prototype.hasOwnProperty.call(solves, key)) return [];
  const list = solves[key];
  if (!Array.isArray(list)) return [];
  return list.map((solver) => ({
    name: getOwn(solver, 'name') === undefined ? null : solver.name,
    ts: getOwn(solver, 'ts') === undefined ? null : solver.ts,
  }));
}

function emojiSolved(day, name) {
  if (!isPlainObject(day)) return [];
  const emoji = getOwn(day, 'emoji');
  if (!isPlainObject(emoji) || !Object.prototype.hasOwnProperty.call(emoji, name)) {
    return [];
  }
  const user = emoji[name];
  const solved = getOwn(user, 'solved');
  if (!Array.isArray(solved)) return [];
  const out = [];
  for (const id of solved) {
    const parsed = parseIntValue(id);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

function emojiCurrent(day, name) {
  if (!isPlainObject(day)) return null;
  const emoji = getOwn(day, 'emoji');
  if (!isPlainObject(emoji) || !Object.prototype.hasOwnProperty.call(emoji, name)) {
    return null;
  }
  const user = emoji[name];
  if (!isPlainObject(user)) return null;
  if (!Object.prototype.hasOwnProperty.call(user, 'current')) return null;
  return user.current;
}

function ensureObj(parent, key) {
  let slot = getOwn(parent, key);
  if (!isPlainObject(slot)) {
    slot = {};
    setOwn(parent, key, slot);
  }
  return slot;
}

async function writeEmoji(ctx, date, name, current, solved) {
  await ctx.data.update('lantern', (doc) => {
    if (!isPlainObject(doc)) doc = {};
    const days = ensureObj(doc, 'days');
    const day = ensureObj(days, date);
    const emoji = ensureObj(day, 'emoji');
    const user = ensureObj(emoji, name);
    setOwn(user, 'current', current);
    setOwn(
      user,
      'solved',
      solved.map((id) => id),
    );
    return doc;
  });
}

function roundHalfAway(value) {
  if (!Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  return sign * Math.floor(Math.abs(value) + 0.5);
}

function round1(raw) {
  return roundHalfAway(raw * 10) / 10;
}

// JSON number that prints `1` instead of `1.0` when the score is whole.
function scoreValue(raw) {
  const rounded = round1(raw);
  if (Math.abs(rounded - Math.trunc(rounded)) < Number.EPSILON) {
    return Math.trunc(rounded);
  }
  return rounded;
}

function boardOf(day, now) {
  const entries = [];
  if (isPlainObject(day)) {
    const solves = getOwn(day, 'solves');
    if (isPlainObject(solves)) {
      for (const name of Object.keys(solves)) {
        const solvers = solves[name];
        if (!Array.isArray(solvers)) continue;
        for (const solver of solvers) {
          const solverName = getOwn(solver, 'name');
          if (typeof solverName !== 'string') continue;
          const rawTs = getOwn(solver, 'ts');
          const ts =
            typeof rawTs === 'number' && Number.isInteger(rawTs) ? rawTs : 0;
          const existing = entries.find((entry) => entry.name === solverName);
          if (existing) {
            existing.score += 1;
            existing.solvedCount += 1;
            if (ts < existing.firstTs) existing.firstTs = ts;
          } else {
            entries.push({
              name: solverName,
              score: 1,
              firstTs: ts,
              solvedCount: 1,
              bonus: 0,
            });
          }
        }
      }
    }
    const emoji = getOwn(day, 'emoji');
    if (isPlainObject(emoji)) {
      for (const name of Object.keys(emoji)) {
        const user = emoji[name];
        const solved = getOwn(user, 'solved');
        const count = Array.isArray(solved) ? solved.length : 0;
        if (count === 0) continue;
        const bonus = count * 0.5;
        const existing = entries.find((entry) => entry.name === name);
        if (existing) {
          existing.bonus = count;
          existing.score = round1(existing.score + bonus);
        } else {
          entries.push({
            name,
            score: round1(bonus),
            firstTs: now,
            solvedCount: 0,
            bonus: count,
          });
        }
      }
    }
  }
  entries.sort((a, b) => {
    if (a.score > b.score) return -1;
    if (a.score < b.score) return 1;
    if (a.firstTs < b.firstTs) return -1;
    if (a.firstTs > b.firstTs) return 1;
    return 0;
  });
  return entries.map((entry) => ({
    name: entry.name,
    score: scoreValue(entry.score),
    firstTs: entry.firstTs,
    solvedCount: entry.solvedCount,
    bonus: entry.bonus,
  }));
}

/* -------------------------------- window ------------------------------- */

function windowFor(date) {
  const startMs = parseDay(date);
  if (startMs === null) return null;
  const next = nextDayStr(date);
  if (next === null) return null;
  const nextStart = parseDay(next);
  if (nextStart === null) return null;
  return {
    date,
    startMs,
    endMs: nextStart + 3 * 3600000,
    closedAfter: `${next} 03:00`,
  };
}

function currentWindow(now) {
  for (const date of ZQ_DATES) {
    const window = windowFor(date);
    if (!window) continue;
    if (now >= window.startMs && now < window.endMs) return window;
  }
  return null;
}

function openStateAt(now) {
  const window = currentWindow(now);
  const today = dayStrOf(now);
  return {
    date: window ? window.date : today,
    open: window !== null,
    closedAfter: window ? window.closedAfter : `${today} 03:00`,
    isMidAutumn: window !== null,
  };
}

function closedResponse(ctx, message) {
  return ctx.json({ err: message, closed: true }, 403);
}

async function lanternBody(ctx) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > MAX_BODY) return {};
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

function hasAnswer(raw) {
  if (raw === undefined || !jsTruthy(raw)) return false;
  return lanternJsString(raw).trim() !== '';
}

/* ------------------------------- handlers ------------------------------ */

async function status(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'lantern', 60, 60000)) {
    throw ApiError.tooMany('查询太频繁');
  }
  const now = nowMs();
  const open = openStateAt(now);
  if (!open.isMidAutumn) {
    return ctx.ok({
      date: open.date,
      open: false,
      midAutumn: false,
      riddles: [],
      board: [],
    });
  }
  const doc = await ctx.data.get('lantern');
  const day = dayBox(doc, open.date);
  const riddles = RIDDLES.map((riddle) => ({
    id: riddle.id,
    q: riddle.q,
    solvers: solversOf(day, riddle.id),
  }));
  const board = boardOf(day, now);

  const me = ctx.auth;
  let emojiState = null;
  const meSolved = [];
  let emojiBonus = 0;
  if (me) {
    const solves = getOwn(day, 'solves');
    let solveKeys = [];
    if (isPlainObject(solves)) {
      for (const key of Object.keys(solves)) {
        const id = parseI64Strict(key);
        if (id !== null) solveKeys.push(id);
      }
    }
    for (const id of solveKeys) {
      const solvedByMe = solversOf(day, id).some(
        (solver) => solver.name === me.name,
      );
      if (solvedByMe) meSolved.push(id);
    }
    const solved = emojiSolved(day, me.name);
    emojiBonus = solved.length;
    const current = emojiCurrent(day, me.name);
    let currentOut = null;
    if (current !== null) {
      const curId = parseIntValue(current);
      if (curId !== null) {
        const found = EMOJI_RIDDLES.find((riddle) => riddle.id === curId);
        if (found) currentOut = { id: found.id, emoji: found.emoji };
      }
    }
    const emojiScore = scoreValue(solved.length * 0.5);
    emojiState = {
      current: currentOut,
      solved,
      score: emojiScore,
      total: EMOJI_RIDDLES.length,
    };
  }
  let mePayload = null;
  if (me) {
    const score = scoreValue(meSolved.length + emojiBonus * 0.5);
    mePayload = {
      name: me.name,
      solved: meSolved,
      score,
    };
  }
  return ctx.ok({
    date: open.date,
    open: open.open,
    closedAfter: open.closedAfter,
    midAutumn: true,
    riddles,
    emoji: emojiState,
    me: mePayload,
    board,
  });
}

async function answer(ctx) {
  await ctx.bodyBytes();
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'lantern-ans', 30, 60000)) {
    throw ApiError.tooMany('手速太快，歇一下');
  }
  const now = nowMs();
  const open = openStateAt(now);
  if (!open.isMidAutumn) {
    return closedResponse(ctx, '灯谜活动尚未开始或已结束');
  }
  if (!open.open) {
    return closedResponse(ctx, `灯谜已收卷（截止 ${open.closedAfter}）`);
  }
  const payload = await lanternBody(ctx);
  const id = parseIntValue(getOwn(payload, 'id'));
  const riddle =
    id === null
      ? null
      : RIDDLES.find((entry) => entry.id === id) || null;
  if (!riddle) throw ApiError.bad('没有这道灯谜');
  const answerRaw = getOwn(payload, 'answer');
  if (!hasAnswer(answerRaw)) throw ApiError.bad('写个答案再交');
  const answerText = lanternJsString(answerRaw);
  const doc = await ctx.data.get('lantern');
  const day = dayBox(doc, open.date);
  const already = solversOf(day, riddle.id).some(
    (solver) => solver.name === me.name,
  );
  if (already) {
    return ctx.json({ err: '这题你已经猜中过啦' }, 409);
  }
  if (!answerOk(riddle.a, answerText)) {
    return ctx.ok({ ok: false });
  }
  const date = open.date;
  const name = me.name;
  const stamp = nowMs();
  const updated = await ctx.data.update('lantern', (docCurrent) => {
    if (!isPlainObject(docCurrent)) docCurrent = {};
    const days = ensureObj(docCurrent, 'days');
    const dayObj = ensureObj(days, date);
    const solves = ensureObj(dayObj, 'solves');
    const key = String(riddle.id);
    let slot = getOwn(solves, key);
    if (!Array.isArray(slot)) {
      slot = [];
      setOwn(solves, key, slot);
    }
    slot.push({ name, ts: stamp });
    return docCurrent;
  });
  const solvers = solversOf(dayBox(updated, open.date), riddle.id);
  return ctx.ok({ ok: true, solvers });
}

async function emojiDraw(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'lantern-emoji', 20, 60000)) {
    throw ApiError.tooMany('抽太频繁了');
  }
  const now = nowMs();
  const open = openStateAt(now);
  if (!open.isMidAutumn) {
    return closedResponse(ctx, '活动尚未开始或已结束');
  }
  if (!open.open) {
    return closedResponse(ctx, `已收卷（截止 ${open.closedAfter}）`);
  }
  const doc = await ctx.data.get('lantern');
  const day = dayBox(doc, open.date);
  if (emojiCurrent(day, me.name) !== null) {
    return ctx.json({ err: '先答对当前这题' }, 409);
  }
  const solved = emojiSolved(day, me.name);
  const left = EMOJI_RIDDLES.filter((riddle) => !solved.includes(riddle.id));
  if (left.length === 0) {
    return ctx.ok({ ok: true, done: true, current: null });
  }
  const pick = left[Math.floor(Math.random() * left.length)];
  await writeEmoji(ctx, open.date, me.name, pick.id, solved);
  return ctx.ok({
    ok: true,
    current: { id: pick.id, emoji: pick.emoji },
  });
}

async function emojiAnswer(ctx) {
  await ctx.bodyBytes();
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'lantern-emoji', 30, 60000)) {
    throw ApiError.tooMany('手速太快');
  }
  const now = nowMs();
  const open = openStateAt(now);
  if (!open.isMidAutumn) {
    return closedResponse(ctx, '活动尚未开始或已结束');
  }
  if (!open.open) {
    return closedResponse(ctx, `已收卷（截止 ${open.closedAfter}）`);
  }
  const payload = await lanternBody(ctx);
  const doc = await ctx.data.get('lantern');
  const day = dayBox(doc, open.date);
  const current = emojiCurrent(day, me.name);
  if (current === null) throw ApiError.bad('先抽一题');
  const solved = emojiSolved(day, me.name);
  const curId = parseIntValue(current);
  const riddle =
    curId === null
      ? null
      : EMOJI_RIDDLES.find((entry) => entry.id === curId) || null;
  if (!riddle) {
    await writeEmoji(ctx, open.date, me.name, null, solved);
    throw ApiError.bad('题目丢失，重新抽一题');
  }
  const answerRaw = getOwn(payload, 'answer');
  if (!hasAnswer(answerRaw)) throw ApiError.bad('写个答案呀');
  const answerText = lanternJsString(answerRaw);
  if (!answerOk(riddle.a, answerText)) {
    return ctx.ok({ ok: false });
  }
  if (!solved.includes(riddle.id)) solved.push(riddle.id);
  const score = scoreValue(solved.length * 0.5);
  await writeEmoji(ctx, open.date, me.name, null, solved);
  return ctx.ok({
    ok: true,
    solved,
    score,
  });
}

export default [
  { method: 'GET', path: '/api/lantern', handler: status },
  { method: 'POST', path: '/api/lantern/answer', handler: answer },
  { method: 'POST', path: '/api/lantern/emoji/draw', handler: emojiDraw },
  { method: 'POST', path: '/api/lantern/emoji/answer', handler: emojiAnswer },
];
