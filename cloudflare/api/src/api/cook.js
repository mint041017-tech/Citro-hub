// Cooking: my recipes, public square, recipe save/delete.
// Ported 1:1 from server-rust/src/api/cook.rs.
//
// Shared helper functions from cook.rs are exported here so the sibling
// cook-shop.js module can implement POST /api/cook/img, /api/cook/shopping and
// /api/cook/fridge without duplicating the pure helpers.

import { ApiError, base36, dayStr, newId } from '../core.js';
import { avatarOf, removeUploaded } from '../users.js';

export const COOK_NAME_MAX = 40;
export const COOK_TAG_MAX = 12;
export const COOK_TAGS_MAX = 8;
export const COOK_ING_MAX = 40;
export const COOK_STEP_MAX = 40;
export const COOK_STEP_LEN = 1000;
export const COOK_DIARY_MAX = 100;
export const COOK_MAX_PER_USER = 200;
export const COOK_SHOP_MAX = 100;
export const COOK_FRIDGE_MAX = 200;
export const COOK_SQUARE_MAX = 300;
export const COOK_TEXT_MAX = 200;
export const COOK_MAX_TS = 4102444800000; // 2100-01-01

export const COOK_CUISINES = [
  '中式',
  '意式',
  '日式',
  '韩式',
  '泰式',
  '墨西哥菜',
  '美式',
  '法式',
  '西班牙菜',
  '印度菜',
  '希腊菜',
  '越南菜',
  '地中海菜',
  '中东菜',
  '土耳其菜',
  '英式',
  '德式',
  '巴西菜',
  '加勒比菜',
];

export const COOK_DISH_TYPES = [
  '凉菜',
  '早餐',
  '面食',
  '米饭',
  '主菜',
  '肉类',
  '海鲜',
  '素菜',
  '沙拉',
  '配菜',
  '蘸酱与酱汁',
  '汤类',
  '小吃',
  '烘焙',
  '甜点',
  '饮品',
  '其他',
];

export const COOK_ING_GROUPS = ['main', 'aux', 'season'];

export const COOK_UNITS = [
  '个',
  '包',
  '瓶',
  '罐',
  '把',
  '克',
  '斤',
  '毫升',
  '升',
  '杯',
  '少许',
  '适量',
];

/* ------------------------------- helpers -------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Mirrors serde_json's `Value::get(&str)`: only JSON objects have string keys.
export function cookGet(value, key) {
  if (!isPlainObject(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

// Cook document parts, mirroring `Cook::from_doc` / `Cook::write_to`.
export function cookFromDoc(doc) {
  const obj = isPlainObject(doc) ? doc : null;
  return {
    recipes: obj && Array.isArray(obj.recipes) ? cloneJson(obj.recipes) : [],
    shopping: obj && isPlainObject(obj.shopping) ? cloneJson(obj.shopping) : {},
    fridge: obj && isPlainObject(obj.fridge) ? cloneJson(obj.fridge) : {},
  };
}

export function cookToDoc(cook) {
  return {
    recipes: cook.recipes,
    shopping: cook.shopping,
    fridge: cook.fridge,
  };
}

const decoder = new TextDecoder('utf-8');

// Rust cook_json: JSON body reader where an empty body is a 400 "参数错误"
// (unlike the shared helper, JSON `null` is still valid JSON here).
export async function cookJson(ctx, max, tooLargeMsg) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length === 0) throw ApiError.bad('参数错误');
  if (bytes.length > max) throw ApiError.tooLarge(tooLargeMsg);
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw ApiError.bad('参数错误');
  }
}

export function storedList(map, name) {
  if (isPlainObject(map) && Object.prototype.hasOwnProperty.call(map, name)) {
    const value = map[name];
    if (Array.isArray(value)) return value;
  }
  return [];
}

export function jsTruthy(value) {
  if (
    value === null ||
    value === undefined ||
    value === false ||
    value === '' ||
    value === 0
  ) {
    return false;
  }
  return true;
}

export function jsTruthyOpt(value) {
  return value !== undefined && jsTruthy(value);
}

// Cook.rs `js_string` (NODE `String(v == null ? '' : v)` semantics, but null
// and undefined are empty strings rather than "null"/"undefined").
export function jsString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => jsString(item)).join(',');
  return '[object Object]';
}

export function jsStringOrEmpty(value) {
  if (value !== undefined && jsTruthy(value)) return jsString(value);
  return '';
}

export function jsTrim(text) {
  const raw = typeof text === 'string' ? text : jsString(text);
  let start = 0;
  let end = raw.length;
  while (start < end && /\s/.test(raw[start])) start += 1;
  while (end > start && /\s/.test(raw[end - 1])) end -= 1;
  return raw.slice(start, end);
}

export function slice16(text, max) {
  const raw = typeof text === 'string' ? text : jsString(text);
  if (raw.length <= max) return raw;
  let out = '';
  let width = 0;
  for (const ch of raw) {
    const step = ch.length;
    if (width + step > max) break;
    width += step;
    out += ch;
  }
  return out;
}

export function collapseSpace(raw) {
  const input = typeof raw === 'string' ? raw : jsString(raw);
  let out = '';
  let pendingSpace = false;
  for (const ch of input) {
    if (/\s/.test(ch)) {
      pendingSpace = true;
    } else {
      if (pendingSpace && out.length > 0) out += ' ';
      pendingSpace = false;
      out += ch;
    }
  }
  return out;
}

export function cookText(value, max) {
  const limit = max || COOK_TEXT_MAX;
  return slice16(collapseSpace(jsString(value)), limit);
}

export function cookTextMulti(value, max) {
  const limit = max || COOK_TEXT_MAX;
  const raw = jsString(value);

  let unified = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      unified += '\n';
    } else {
      unified += ch;
    }
  }

  let collapsed = '';
  let prevSpace = false;
  for (const ch of unified) {
    if (ch === ' ' || ch === '\t') {
      if (!prevSpace) collapsed += ' ';
      prevSpace = true;
    } else {
      collapsed += ch;
      prevSpace = false;
    }
  }

  let lines = '';
  let afterNewline = false;
  for (const ch of collapsed) {
    if (afterNewline && ch === ' ') continue;
    afterNewline = false;
    if (ch === '\n') {
      while (lines.endsWith(' ')) lines = lines.slice(0, -1);
      afterNewline = true;
    }
    lines += ch;
  }

  let squeezed = '';
  let newlines = 0;
  for (const ch of lines) {
    if (ch === '\n') {
      newlines += 1;
      if (newlines <= 2) squeezed += '\n';
    } else {
      newlines = 0;
      squeezed += ch;
    }
  }

  return slice16(jsTrim(squeezed), limit);
}

export function jsNumberFromStr(raw) {
  const text = jsTrim(raw);
  if (text === '') return 0;
  if (text.startsWith('0x') || text.startsWith('0X')) {
    const hex = text.slice(2);
    if (!/^[+-]?[0-9a-fA-F]+$/.test(hex)) return NaN;
    let sign = 1;
    let digits = hex;
    if (digits.startsWith('+') || digits.startsWith('-')) {
      if (digits.startsWith('-')) sign = -1;
      digits = digits.slice(1);
    }
    if (digits === '') return NaN;
    const parsed = parseInt(digits, 16);
    if (!Number.isFinite(parsed)) return NaN;
    return sign * parsed;
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const numeric =
      (code >= 48 && code <= 57) ||
      code === 43 ||
      code === 45 ||
      code === 46 ||
      code === 101 ||
      code === 69;
    if (!numeric) return NaN;
  }
  const value = Number(text);
  return Number.isNaN(value) ? NaN : value;
}

export function jsNumber(value) {
  if (value === null || value === undefined) return 0;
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

export function parseIntPrefix(raw) {
  const text = jsTrim(raw);
  let index = 0;
  let sign = 1;
  if (index < text.length && (text[index] === '+' || text[index] === '-')) {
    if (text[index] === '-') sign = -1;
    index += 1;
  }
  let value = 0;
  let digits = false;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code < 48 || code > 57) break;
    value = value * 10 + (code - 48);
    digits = true;
    index += 1;
  }
  return digits ? sign * value : null;
}

export function jsParseInt(value) {
  if (value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (typeof value === 'boolean' || value === null) return null;
  return parseIntPrefix(jsString(value));
}

export function cookNum(value, min, max) {
  const number = jsParseInt(value);
  if (number === null) return min;
  return Math.trunc(Math.min(max, Math.max(min, number)));
}

export function validDay(text) {
  if (typeof text !== 'string' || text.length !== 10) return false;
  for (let i = 0; i < 10; i += 1) {
    const code = text.charCodeAt(i);
    if (i === 4 || i === 7) {
      if (code !== 45) return false;
    } else if (code < 48 || code > 57) {
      return false;
    }
  }
  return true;
}

export function freshId(raw) {
  if (raw === '' || raw === null || raw === undefined) return newId();
  return raw;
}

export function cookId(recipes) {
  const list = Array.isArray(recipes) ? recipes : [];
  for (let i = 0; i < 8; i += 1) {
    const id = newId();
    const taken = list.some((rec) => cookGet(rec, 'id') === id);
    if (!taken) return id;
  }
  return `${newId()}${base36(Date.now())}`;
}

export function cookTags(value) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (out.length >= COOK_TAGS_MAX) break;
    const tag = cookText(item, COOK_TAG_MAX);
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

export function cookIngredients(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (out.length >= COOK_ING_MAX) break;
    const name = cookText(cookGet(item, 'name'), COOK_TEXT_MAX);
    if (name === '') continue;
    const rawGroup = cookGet(item, 'group');
    const group =
      typeof rawGroup === 'string' && COOK_ING_GROUPS.includes(rawGroup)
        ? rawGroup
        : 'main';
    out.push({
      name,
      amount: cookText(cookGet(item, 'amount'), 60),
      group,
    });
  }
  return out;
}

export function cookImgFile(url) {
  const prefix = '/api/img/cook/';
  if (typeof url !== 'string' || !url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  if (!rest.endsWith('.jpg')) return null;
  const file = rest.slice(0, rest.length - 4);
  if (file.length === 0) return null;
  for (let i = 0; i < file.length; i += 1) {
    const code = file.charCodeAt(i);
    const ok =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code === 45;
    if (!ok) return null;
  }
  return file;
}

export function cookImgPath(value) {
  const raw = jsStringOrEmpty(value);
  return cookImgFile(raw) !== null ? raw : '';
}

export function cookSteps(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const raw of value) {
    if (out.length >= COOK_STEP_MAX) break;
    let text;
    let img;
    let timer;
    if (isPlainObject(raw)) {
      text = cookTextMulti(cookGet(raw, 'text'), COOK_STEP_LEN);
      img = cookImgPath(cookGet(raw, 'img'));
      timer = cookNum(cookGet(raw, 'timer'), 0, 600);
    } else {
      text = cookTextMulti(raw, COOK_STEP_LEN);
      img = '';
      timer = 0;
    }
    if (text === '' && img === '') continue;
    out.push({ text, img, timer });
  }
  return out;
}

export function cookPick(list, value) {
  const picked = cookText(value, 20);
  return list.includes(picked) ? picked : '';
}

export function cookDiary(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  const start = Math.max(0, value.length - COOK_DIARY_MAX);
  for (let i = start; i < value.length; i += 1) {
    const entry = value[i];
    const tweaks = cookText(cookGet(entry, 'tweaks'), COOK_TEXT_MAX);
    const result = cookTextMulti(cookGet(entry, 'result'), 500);
    if (tweaks === '' && result === '') continue;
    const id = freshId(cookText(cookGet(entry, 'id'), 40));
    const rawDate = jsString(cookGet(entry, 'date'));
    const date = validDay(rawDate) ? rawDate : dayStr();
    const rating = cookNum(cookGet(entry, 'rating'), 0, 5);
    const rawTs = cookNum(cookGet(entry, 'ts'), 0, COOK_MAX_TS);
    out.push({
      id,
      date,
      tweaks,
      rating,
      result,
      ts: rawTs === 0 ? Date.now() : rawTs,
    });
  }
  return out;
}

export function cookShoppingClean(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (out.length >= COOK_SHOP_MAX) break;
    const text = cookText(cookGet(item, 'text'), 80);
    if (text === '') continue;
    out.push({
      id: freshId(cookText(cookGet(item, 'id'), 40)),
      text,
      done: jsTruthy(cookGet(item, 'done')),
    });
  }
  return out;
}

export function cookFridgeClean(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (out.length >= COOK_FRIDGE_MAX) break;
    const name = cookText(cookGet(item, 'name'), 40);
    if (name === '') continue;
    const rawUnit = jsStringOrEmpty(cookGet(item, 'unit'));
    const unit = COOK_UNITS.includes(rawUnit) ? rawUnit : '个';
    const qtyText = cookText(cookGet(item, 'qty'), 20);
    const qty = qtyText === '' ? '1' : qtyText;
    out.push({
      id: freshId(cookText(cookGet(item, 'id'), 40)),
      name,
      qty,
      unit,
      buyDate: cookDate(cookGet(item, 'buyDate')),
      expDate: cookDate(cookGet(item, 'expDate')),
    });
  }
  return out;
}

export function cookDate(value) {
  const raw = jsString(value);
  const trimmed = jsTrim(raw);
  return validDay(trimmed) ? trimmed : '';
}

function truthyOr(value, fallback) {
  return jsTruthy(value) ? value : fallback;
}

function insertPresent(map, key, value) {
  if (value !== undefined) map[key] = value;
}

function updatedAt(rec) {
  const value = cookGet(rec, 'updatedAt');
  if (value !== undefined && jsTruthy(value)) return jsNumber(value);
  return 0;
}

// `(b.updatedAt || 0) - (a.updatedAt || 0)` — newest first, stable.
export function cmpUpdated(a, b) {
  const diff = updatedAt(b) - updatedAt(a);
  if (Number.isNaN(diff) || diff === 0) return 0;
  return diff > 0 ? 1 : -1;
}

export function cookCommon(rec) {
  const out = {};
  insertPresent(out, 'id', cookGet(rec, 'id'));
  insertPresent(out, 'name', cookGet(rec, 'name'));
  insertPresent(out, 'emoji', cookGet(rec, 'emoji'));
  out.tags = truthyOr(cookGet(rec, 'tags'), []);
  out.cuisine = truthyOr(cookGet(rec, 'cuisine'), '');
  out.dishType = truthyOr(cookGet(rec, 'dishType'), '');
  out.cover = truthyOr(cookGet(rec, 'cover'), '');
  out.prepMin = truthyOr(cookGet(rec, 'prepMin'), 0);
  out.cookMin = truthyOr(cookGet(rec, 'cookMin'), 0);
  out.calories = truthyOr(cookGet(rec, 'calories'), 0);
  out.source = truthyOr(cookGet(rec, 'source'), '');
  out.servings = truthyOr(cookGet(rec, 'servings'), 0);
  out.ingredients = truthyOr(cookGet(rec, 'ingredients'), []);
  out.steps = truthyOr(cookGet(rec, 'steps'), []);
  out.note = truthyOr(cookGet(rec, 'note'), '');
  insertPresent(out, 'createdAt', cookGet(rec, 'createdAt'));
  insertPresent(out, 'updatedAt', cookGet(rec, 'updatedAt'));
  return out;
}

export async function cookPubMine(data, rec) {
  const out = cookCommon(rec);
  out.diary = truthyOr(cookGet(rec, 'diary'), []);
  const author = truthyOr(
    cookGet(rec, 'fromOwner'),
    truthyOr(cookGet(rec, 'uid'), ''),
  );
  out.owner = author;
  out.ownerAv = await avatarOf(data, jsString(author));
  out.fromOwner = truthyOr(cookGet(rec, 'fromOwner'), '');
  out.visibility =
    cookGet(rec, 'visibility') === 'public' ? 'public' : 'private';
  return out;
}

export async function cookPubSquare(data, rec, me) {
  const out = cookCommon(rec);
  insertPresent(out, 'owner', cookGet(rec, 'uid'));
  const uid = jsStringOrEmpty(cookGet(rec, 'uid'));
  out.ownerAv = await avatarOf(data, uid);
  out.mine = typeof me === 'string' && cookGet(rec, 'uid') === me;
  const diary = cookGet(rec, 'diary');
  out.cookCount = Array.isArray(diary) ? diary.length : 0;
  return out;
}

/* ----------------------------- mutation -------------------------------- */

function putRecipe(cook, uid, source) {
  const name = cookText(cookGet(source, 'name'), COOK_NAME_MAX);
  if (name === '') throw ApiError.bad('食谱得有个名字');
  const recipeId = cookText(cookGet(source, 'id'), 40);
  let found = -1;
  if (recipeId !== '') {
    found = cook.recipes.findIndex((rec) => cookGet(rec, 'id') === recipeId);
  }
  if (found >= 0) {
    if (cookGet(cook.recipes[found], 'uid') !== uid) {
      throw ApiError.forbidden('只能编辑自己的食谱');
    }
  }

  const now = Date.now();
  let index = found;
  if (index < 0) {
    let mine = 0;
    for (const rec of cook.recipes) {
      if (cookGet(rec, 'uid') === uid) mine += 1;
    }
    if (mine >= COOK_MAX_PER_USER) {
      throw ApiError.bad('食谱最多 200 份，删掉一些再存吧');
    }
    const rec = { id: cookId(cook.recipes), uid };
    const fromOwner = cookText(cookGet(source, 'fromOwner'), 40);
    if (fromOwner !== '' && fromOwner !== uid) rec.fromOwner = fromOwner;
    cook.recipes.push(rec);
    index = cook.recipes.length - 1;
  }

  const rec = cook.recipes[index];
  if (!isPlainObject(rec)) throw ApiError.internal('服务器内部错误');

  rec.name = name;
  const emoji = cookText(cookGet(source, 'emoji'), 16);
  rec.emoji = emoji === '' ? '🍳' : emoji;
  rec.tags = cookTags(cookGet(source, 'tags'));
  rec.source = cookText(cookGet(source, 'source'), 500);
  rec.servings = cookNum(cookGet(source, 'servings'), 0, 99);
  rec.cuisine = cookPick(COOK_CUISINES, cookGet(source, 'cuisine'));
  rec.dishType = cookPick(COOK_DISH_TYPES, cookGet(source, 'dishType'));
  rec.cover = cookImgPath(cookGet(source, 'cover'));
  rec.prepMin = cookNum(cookGet(source, 'prepMin'), 0, 24 * 60);
  rec.cookMin = cookNum(cookGet(source, 'cookMin'), 0, 24 * 60);
  rec.calories = cookNum(cookGet(source, 'calories'), 0, 20000);
  rec.ingredients = cookIngredients(cookGet(source, 'ingredients'));
  rec.steps = cookSteps(cookGet(source, 'steps'));
  rec.note = cookTextMulti(cookGet(source, 'note'), 2000);
  rec.diary = cookDiary(cookGet(source, 'diary'));
  rec.visibility =
    cookGet(source, 'visibility') === 'public' ? 'public' : 'private';
  const created = cookNum(cookGet(source, 'createdAt'), 0, COOK_MAX_TS);
  rec.createdAt = created === 0 ? now : created;
  rec.updatedAt = now;
  return cloneJson(rec);
}

function deleteRecipe(cook, uid, id) {
  const index = cook.recipes.findIndex((rec) => cookGet(rec, 'id') === id);
  if (index < 0) throw ApiError.notFound('食谱不存在');
  if (cookGet(cook.recipes[index], 'uid') !== uid) {
    throw ApiError.forbidden('只能删除自己的食谱');
  }
  const gone = cook.recipes.splice(index, 1)[0];

  const used = new Set();
  for (const rec of cook.recipes) {
    const cover = jsStringOrEmpty(cookGet(rec, 'cover'));
    if (cover !== '') used.add(cover);
    const steps = cookGet(rec, 'steps');
    if (Array.isArray(steps)) {
      for (const step of steps) {
        const img = jsStringOrEmpty(cookGet(step, 'img'));
        if (img !== '') used.add(img);
      }
    }
  }

  const candidates = [];
  const goneCover = jsStringOrEmpty(cookGet(gone, 'cover'));
  if (goneCover !== '') candidates.push(goneCover);
  const goneSteps = cookGet(gone, 'steps');
  if (Array.isArray(goneSteps)) {
    for (const step of goneSteps) {
      const img = jsStringOrEmpty(cookGet(step, 'img'));
      if (img !== '') candidates.push(img);
    }
  }

  const orphaned = [];
  for (const url of candidates) {
    if (used.has(url)) continue;
    if (cookImgFile(url) !== null) orphaned.push(url);
  }
  return orphaned;
}

/* ------------------------------- routes --------------------------------- */

export default [
  {
    method: 'GET',
    path: '/api/cook',
    handler: async (ctx) => {
      const me = ctx.requireAuth();
      const doc = await ctx.data.get('cook');
      const cook = cookFromDoc(doc);

      const mine = cook.recipes.filter(
        (rec) => cookGet(rec, 'uid') === me.name,
      );
      mine.sort(cmpUpdated);
      const recipes = [];
      for (const rec of mine) {
        recipes.push(await cookPubMine(ctx.data, rec));
      }

      const shopping = storedList(cook.shopping, me.name);
      const fridge = storedList(cook.fridge, me.name);
      return ctx.ok({ ok: true, recipes, shopping, fridge });
    },
  },
  {
    method: 'GET',
    path: '/api/cook/square',
    handler: async (ctx) => {
      const me = ctx.requireAuth();
      const doc = await ctx.data.get('cook');
      const cook = cookFromDoc(doc);

      const open = cook.recipes.filter(
        (rec) => cookGet(rec, 'visibility') === 'public',
      );
      open.sort(cmpUpdated);
      const recipes = [];
      for (const rec of open.slice(0, COOK_SQUARE_MAX)) {
        recipes.push(await cookPubSquare(ctx.data, rec, me.name));
      }
      return ctx.ok({ ok: true, recipes });
    },
  },
  {
    method: 'POST',
    path: '/api/cook/recipe',
    handler: async (ctx) => {
      const me = ctx.requireAuth();
      if (await ctx.rate.limited(ctx.ip, 'cook', 60, 60000)) {
        throw ApiError.tooMany('操作太频繁，稍后再试');
      }
      const payload = await cookJson(ctx, 256 * 1024, '内容太大了');
      const rawSource = cookGet(payload, 'recipe');
      const source = rawSource === undefined ? null : rawSource;

      let failure = null;
      let record = null;
      await ctx.data.update('cook', (current) => {
        const cook = cookFromDoc(current);
        try {
          record = putRecipe(cook, me.name, source);
        } catch (err) {
          failure = err;
          return current;
        }
        return cookToDoc(cook);
      });
      if (failure) throw failure;
      return ctx.ok({
        ok: true,
        recipe: await cookPubMine(ctx.data, record),
      });
    },
  },
  {
    method: 'POST',
    path: '/api/cook/recipe/delete',
    handler: async (ctx) => {
      const me = ctx.requireAuth();
      if (await ctx.rate.limited(ctx.ip, 'cook', 60, 60000)) {
        throw ApiError.tooMany('操作太频繁，稍后再试');
      }
      const payload = await cookJson(ctx, 8 * 1024, '内容太大了');
      const id = jsStringOrEmpty(cookGet(payload, 'id'));

      let failure = null;
      let orphaned = [];
      await ctx.data.update('cook', (current) => {
        const cook = cookFromDoc(current);
        try {
          orphaned = deleteRecipe(cook, me.name, id);
        } catch (err) {
          failure = err;
          return current;
        }
        return cookToDoc(cook);
      });
      if (failure) throw failure;
      for (const url of orphaned) {
        await removeUploaded(ctx, 'cook', url);
      }
      return ctx.ok({ ok: true });
    },
  },
];
