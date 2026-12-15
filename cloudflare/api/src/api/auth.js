// Account endpoints: session, register/login, profile, logout, deletion, avatar.
// Ported 1:1 from server-rust/src/api/auth.rs (QR routes live in auth-qr.js).

import { createHash } from 'node:crypto';
import {
  ApiError,
  dayStr,
  firstTruthy,
  jsInt,
  jsString,
  jsTruthy,
} from '../core.js';
import {
  hashPassword,
  makeSalt,
  startSession,
  verifyPassword,
} from '../auth.js';
import {
  CICI_NAME,
  avatarOf,
  bdayOf,
  checkinStatus,
  findUser,
  findUserByEmail,
  findUserByPhone,
  migrateIdentity,
  removeUploaded,
  validEmail,
  validName,
  validPhone,
} from '../users.js';
import {
  deleteUpload,
  imageName,
  parseImageDataUrl,
  putUpload,
} from '../upload.js';

const MAX_BODY = 16 * 1024;
const AVATAR_BODY_MAX = 8 * 1024 * 1024;
const AVATAR_BYTES_MAX = 2 * 1024 * 1024;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const INTERPRET_DOC = 'astro-interprets';

/* ------------------------------- helpers ------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// Rust `Value::get(key)` semantics: only JSON objects expose string keys.
function getProp(obj, key) {
  return isPlainObject(obj) && has(obj, key) ? obj[key] : undefined;
}

/* ------------------------------ exported helpers ------------------------------ */

export function validateDisplayName(name) {
  if (!validName(name)) {
    throw ApiError.bad('昵称需 2-16 位，中英文/数字/下划线');
  }
  if (name.startsWith('游客') || name === CICI_NAME) {
    throw ApiError.bad('该昵称不可用，换一个吧');
  }
}

export async function updateUser(ctx, name, mutate) {
  await ctx.data.update('users', async (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.users)) {
      const user = doc.users.find(
        (item) => isPlainObject(item) && item.name === name,
      );
      if (user) await mutate(user);
    }
    return doc;
  });
}

export async function removeMedia(ctx, item) {
  if (!isPlainObject(item)) return;
  if (Array.isArray(item.imgs)) {
    for (const image of item.imgs) {
      if (typeof image === 'string') {
        await removeUploaded(ctx, 'posts', image);
      }
    }
  }
  if (typeof item.voice === 'string') {
    await removeUploaded(ctx, 'voice', item.voice);
  }
}

export async function removePushToken(ctx, uid, token) {
  const raw = typeof token === 'string' ? token : jsString(token);
  const value = raw.trim().toLowerCase();
  if (value === '') return;
  try {
    await ctx.data.update('push-devices', (doc) => {
      if (isPlainObject(doc) && isPlainObject(doc.devices)) {
        const device = doc.devices[value];
        if (isPlainObject(device) && device.uid === uid) {
          delete doc.devices[value];
        }
      }
      return doc;
    });
  } catch {
    /* mirrors Rust `let _ = ...update(...)` */
  }
}

export async function userPayload(ctx, user) {
  const name = jsString(getProp(user, 'name'));
  return {
    name,
    av: await avatarOf(ctx.data, name),
    bday: bdayOf(user),
    profileDone: getProp(user, 'profileDone') !== false,
  };
}

/* --------------------------- astro delete cascade --------------------------- */

function astroJsString(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => astroJsString(item)).join(',');
  }
  return '[object Object]';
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

function astroShortStr(value, max) {
  const raw = astroJsString(value);
  const collapsed = raw
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '')
    .join(' ');
  return [...collapsed].slice(0, max).join('');
}

function astroClampNum(value, min, max) {
  const number = astroNumber(value);
  if (number === null) return null;
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return number;
}

function astroValidTz(tz) {
  return /^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(tz);
}

function astroSanitizeBirth(value) {
  if (value === null || typeof value !== 'object') return null;
  const year = astroClampNum(getProp(value, 'year'), 1800, 2200);
  if (year === null) return null;
  const month = astroClampNum(getProp(value, 'month'), 1, 12);
  if (month === null) return null;
  const day = astroClampNum(getProp(value, 'day'), 1, 31);
  if (day === null) return null;
  const hour = astroClampNum(getProp(value, 'hour'), 0, 23);
  if (hour === null) return null;
  const minute = astroClampNum(getProp(value, 'minute'), 0, 59);
  if (minute === null) return null;
  const lat = astroClampNum(getProp(value, 'lat'), -89.9, 89.9);
  if (lat === null) return null;
  const lng = astroClampNum(getProp(value, 'lng'), -180, 180);
  if (lng === null) return null;

  let tz = astroShortStr(getProp(value, 'tz'), 64);
  if (tz === '') tz = 'Asia/Shanghai';
  if (!astroValidTz(tz)) return null;

  const rawName = astroShortStr(getProp(value, 'name'), 24);
  const rawCity = astroShortStr(getProp(value, 'city'), 32);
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

function astroJsNum(n) {
  if (n === 0) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  return String(n);
}

function astroInterpretKey(birth, scope) {
  const lat = Math.round(birth.lat * 100) / 100;
  const lng = Math.round(birth.lng * 100) / 100;
  let body =
    `"y":${birth.year},"m":${birth.month},"d":${birth.day},` +
    `"h":${birth.hour},"mi":${birth.minute},` +
    `"lat":${astroJsNum(lat)},"lng":${astroJsNum(lng)},"tz":"${birth.tz}"`;
  if (scope === 'transit') {
    body += `,"scope":"transit:${dayStr()}"`;
  }
  const digest = createHash('sha1')
    .update(new TextEncoder().encode(`{${body}}`))
    .digest('hex');
  return digest;
}

// Rust `api::astro::forget_interpretations` (delete-account cascade).
async function forgetInterpretations(ctx, birth) {
  const clean = astroSanitizeBirth(birth);
  if (!clean) return;
  const keys = ['natal', 'transit'].map((scope) =>
    astroInterpretKey(clean, scope),
  );
  const doc = await ctx.data.get(INTERPRET_DOC);
  const items = isPlainObject(doc) ? doc.items : undefined;
  let present = false;
  if (isPlainObject(items)) {
    for (const key of keys) {
      if (has(items, key)) {
        present = true;
        break;
      }
    }
  }
  if (!present) return;
  await ctx.data.update(INTERPRET_DOC, (current) => {
    if (isPlainObject(current) && isPlainObject(current.items)) {
      for (const key of keys) delete current.items[key];
    }
    return current;
  });
}

/* ------------------------------- handlers ------------------------------ */

async function handleMe(ctx) {
  const session = ctx.auth;
  const user = session ? await findUser(ctx.data, session.name) : null;
  const postsDoc = await ctx.data.get('posts');
  const count = Array.isArray(postsDoc) ? postsDoc.length : 0;

  if (session && user) {
    return ctx.ok({
      token: session.token,
      user: {
        name: session.name,
        av: await avatarOf(ctx.data, session.name),
        bday: bdayOf(user),
        profileDone: getProp(user, 'profileDone') !== false,
        checkin: checkinStatus(user),
      },
      count,
    });
  }
  return ctx.ok({ token: null, user: null, count });
}

async function handleRegister(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'auth', 8, 60_000)) {
    throw ApiError.tooMany('尝试太频繁，稍后再试');
  }
  const body = await ctx.jsonOrEmpty(MAX_BODY);
  const password = jsString(getProp(body, 'password'));
  const phone = jsString(getProp(body, 'phone')).replace(/[^0-9]/g, '');
  const email = jsString(getProp(body, 'email')).trim().toLowerCase();
  const name = jsString(getProp(body, 'name')).trim();

  if (phone === '' && email === '') {
    throw ApiError.bad('请填写手机号或邮箱');
  }
  if (phone !== '' && !validPhone(phone)) {
    throw ApiError.bad('请填写正确的 11 位手机号');
  }
  if (email !== '' && !validEmail(email)) {
    throw ApiError.bad('请填写正确的邮箱地址');
  }
  if (!validName(name)) {
    throw ApiError.bad('昵称需 2-16 位，中英文/数字/下划线');
  }
  if (name.startsWith('游客') || name === CICI_NAME) {
    throw ApiError.bad('该昵称不可用，换一个吧');
  }
  if (password.length < 6 || password.length > 32) {
    throw ApiError.bad('密码需 6-32 位');
  }
  if (phone !== '' && (await findUserByPhone(ctx.data, phone))) {
    throw ApiError.conflict('这个手机号已经注册过啦，直接登录吧');
  }
  if (email !== '' && (await findUserByEmail(ctx.data, email))) {
    throw ApiError.conflict('这个邮箱已经注册过啦，直接登录吧');
  }
  if (await findUser(ctx.data, name)) {
    throw ApiError.conflict('这个昵称已经被人占啦');
  }

  const salt = makeSalt();
  const hash = await hashPassword(password, salt);

  // Re-check after the (slow) hash: a concurrent register may have won.
  if (phone !== '' && (await findUserByPhone(ctx.data, phone))) {
    throw ApiError.conflict('这个手机号已经注册过啦，直接登录吧');
  }
  if (email !== '' && (await findUserByEmail(ctx.data, email))) {
    throw ApiError.conflict('这个邮箱已经注册过啦，直接登录吧');
  }
  if (await findUser(ctx.data, name)) {
    throw ApiError.conflict('这个昵称已经被人占啦');
  }

  const user = {
    name,
    salt,
    hash,
    createdAt: Date.now(),
    profileDone: false,
  };
  if (phone !== '') user.phone = phone;
  if (email !== '') user.email = email;

  await ctx.data.update('users', (doc) => {
    if (!isPlainObject(doc)) doc = { users: [] };
    if (Array.isArray(doc.users)) doc.users.push(user);
    return doc;
  });

  const token = await startSession(ctx, name);
  const response = ctx.ok({
    token,
    user: { name, av: null, bday: null, profileDone: false },
  });
  return ctx.withCookie(response, token);
}

async function handleLogin(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'auth', 8, 60_000)) {
    throw ApiError.tooMany('尝试太频繁，稍后再试');
  }
  const body = await ctx.jsonOrEmpty(MAX_BODY);
  const account = firstTruthy(body, ['account', 'phone', 'email']).trim();
  const password = jsString(getProp(body, 'password'));

  let user;
  if (validEmail(account)) {
    user = await findUserByEmail(ctx.data, account.toLowerCase());
  } else {
    const phone = account.replace(/[^0-9]/g, '');
    user = validPhone(phone) ? await findUserByPhone(ctx.data, phone) : null;
  }

  const verified = await verifyPassword(password, user);
  if (!user || !verified) {
    throw ApiError.unauthorized('账号或密码不对');
  }
  if (isPlainObject(user) && has(user, 'bot') && user.bot !== false) {
    throw ApiError.forbidden('该账号不可登录');
  }
  const name = jsString(getProp(user, 'name'));
  const token = await startSession(ctx, name);
  const response = ctx.ok({ token, user: await userPayload(ctx, user) });
  return ctx.withCookie(response, token);
}

async function handleChangeName(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'auth', 8, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const body = await ctx.jsonOrEmpty(MAX_BODY);
  const name = jsString(getProp(body, 'name')).trim();
  validateDisplayName(name);

  if (name === me.name) {
    const user = await findUser(ctx.data, me.name);
    if (user && getProp(user, 'profileDone') === false) {
      await ctx.data.update('users', (doc) => {
        if (isPlainObject(doc) && Array.isArray(doc.users)) {
          for (const item of doc.users) {
            if (isPlainObject(item) && item.name === me.name) {
              item.profileDone = true;
            }
          }
        }
        return doc;
      });
    }
    return ctx.ok({
      user: {
        name: me.name,
        av: await avatarOf(ctx.data, me.name),
        bday: bdayOf(user),
        profileDone: true,
      },
    });
  }

  if (await findUser(ctx.data, name)) {
    throw ApiError.conflict('这个昵称已经被人占啦');
  }
  if (!(await findUser(ctx.data, me.name))) {
    throw ApiError.unauthorized('请先登录');
  }

  await migrateIdentity(ctx.data, me.name, name);
  const user = await findUser(ctx.data, name);
  return ctx.ok({
    user: {
      name,
      av: await avatarOf(ctx.data, name),
      bday: bdayOf(user),
      profileDone: true,
    },
  });
}

async function handleProfile(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'auth', 12, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const body = await ctx.jsonOrEmpty(MAX_BODY);
  let name = me.name;
  let user = await findUser(ctx.data, name);
  if (!user) throw ApiError.unauthorized('请先登录');

  if (isPlainObject(body) && typeof body.name === 'string') {
    const requested = body.name.trim();
    if (requested !== '') {
      validateDisplayName(requested);
      if (requested !== name) {
        if (await findUser(ctx.data, requested)) {
          throw ApiError.conflict('这个昵称已经被人占啦');
        }
        await migrateIdentity(ctx.data, name, requested);
        name = requested;
        const fresh = await findUser(ctx.data, name);
        if (!fresh) throw ApiError.unauthorized('请先登录');
        user = fresh;
      }
    }
  }

  const hasBday = isPlainObject(body) && has(body, 'bday');
  const bday = hasBday ? body.bday : undefined;
  if (hasBday && bday === null) {
    await updateUser(ctx, name, (u) => {
      delete u.bday;
    });
    user = (await findUser(ctx.data, name)) || user;
  } else if (hasBday && jsTruthy(bday)) {
    const month = jsInt(getProp(bday, 'month'));
    const day = jsInt(getProp(bday, 'day'));
    if (month === null || day === null) {
      throw ApiError.bad('生日日期不正确');
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      throw ApiError.bad('生日日期不正确');
    }
    if (day > DAYS_IN_MONTH[month - 1]) {
      throw ApiError.bad(`这个月没有 ${day} 号`);
    }
    await updateUser(ctx, name, (u) => {
      u.bday = { month, day };
    });
    user = (await findUser(ctx.data, name)) || user;
  }

  if (getProp(user, 'profileDone') !== true) {
    await updateUser(ctx, name, (u) => {
      u.profileDone = true;
    });
    user = (await findUser(ctx.data, name)) || user;
  }

  return ctx.ok({
    user: {
      name,
      av: await avatarOf(ctx.data, name),
      bday: bdayOf(user),
      profileDone: true,
    },
  });
}

async function handleLogout(ctx) {
  const session = ctx.auth;
  if (session) {
    const body = await ctx.jsonOrEmpty(MAX_BODY);
    await ctx.data.update('sessions', (doc) => {
      if (isPlainObject(doc) && isPlainObject(doc.tokens)) {
        delete doc.tokens[session.token];
      }
      return doc;
    });
    if (isPlainObject(body) && has(body, 'token')) {
      await removePushToken(ctx, session.name, jsString(body.token));
    }
  }
  const response = ctx.ok({ ok: true });
  return ctx.withClearedCookie(response);
}

async function handleDeleteAccount(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'account-delete', 3, 3_600_000)) {
    throw ApiError.tooMany('操作太频繁，请稍后再试');
  }
  const body = await ctx.jsonOrEmpty(MAX_BODY);
  const password = jsString(getProp(body, 'password'));
  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.unauthorized('请先登录');
  if (!(await verifyPassword(password, user))) {
    throw ApiError.forbidden('密码不正确');
  }
  const name = me.name;

  if (typeof user.av === 'string') {
    await deleteUpload(ctx, 'avatars', user.av);
  }

  await ctx.data.update('push-devices', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.devices)) {
      for (const key of Object.keys(doc.devices)) {
        const device = doc.devices[key];
        if (isPlainObject(device) && device.uid === name) {
          delete doc.devices[key];
        }
      }
    }
    return doc;
  });

  const deleted = {
    posts: 0,
    comments: 0,
    notes: 0,
    recipes: 0,
    scores: 0,
  };

  await ctx.data.update('posts', async (doc) => {
    if (!Array.isArray(doc)) return doc;
    const kept = [];
    let postsDeleted = 0;
    let commentsDeleted = 0;
    for (const post of doc) {
      if (isPlainObject(post) && post.uid === name) {
        await removeMedia(ctx, post);
        if (Array.isArray(post.comments)) {
          for (const comment of post.comments) {
            await removeMedia(ctx, comment);
          }
        }
        postsDeleted += 1;
        continue;
      }
      let keptComments = [];
      if (isPlainObject(post) && Array.isArray(post.comments)) {
        for (const comment of post.comments) {
          if (isPlainObject(comment) && comment.uid === name) {
            await removeMedia(ctx, comment);
            commentsDeleted += 1;
          } else {
            if (
              isPlainObject(comment) &&
              isPlainObject(comment.reply) &&
              comment.reply.nick === name
            ) {
              comment.reply.nick = '已注销用户';
            }
            keptComments.push(comment);
          }
        }
      }
      if (isPlainObject(post)) {
        post.comments = keptComments;
        for (const field of ['likers', 'huggers']) {
          if (Array.isArray(post[field])) {
            post[field] = post[field].filter((v) => v !== name);
            post[field === 'likers' ? 'likes' : 'hugs'] = post[field].length;
          }
        }
        if (isPlainObject(post.likeTs)) delete post.likeTs[name];
      }
      kept.push(post);
    }
    deleted.posts = postsDeleted;
    deleted.comments = commentsDeleted;
    return kept;
  });

  await ctx.data.update('notes', (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.notes)) {
      const before = doc.notes.length;
      doc.notes = doc.notes.filter(
        (note) => !(isPlainObject(note) && note.uid === name),
      );
      deleted.notes = before - doc.notes.length;
    }
    return doc;
  });

  await ctx.data.update('cook', async (doc) => {
    let recipesDeleted = 0;
    if (isPlainObject(doc) && Array.isArray(doc.recipes)) {
      const kept = [];
      for (const recipe of doc.recipes) {
        if (isPlainObject(recipe) && recipe.uid === name) {
          if (typeof recipe.cover === 'string') {
            await removeUploaded(ctx, 'cook', recipe.cover);
          }
          if (Array.isArray(recipe.steps)) {
            for (const step of recipe.steps) {
              if (isPlainObject(step) && typeof step.img === 'string') {
                await removeUploaded(ctx, 'cook', step.img);
              }
            }
          }
          recipesDeleted += 1;
        } else {
          kept.push(recipe);
        }
      }
      doc.recipes = kept;
      for (const recipe of doc.recipes) {
        if (isPlainObject(recipe) && recipe.fromOwner === name) {
          recipe.fromOwner = '';
        }
      }
    }
    if (isPlainObject(doc) && isPlainObject(doc.shopping)) {
      delete doc.shopping[name];
    }
    if (isPlainObject(doc) && isPlainObject(doc.fridge)) {
      delete doc.fridge[name];
    }
    deleted.recipes = recipesDeleted;
    return doc;
  });

  await ctx.data.update('games', (doc) => {
    let removed = 0;
    if (isPlainObject(doc)) {
      for (const key of Object.keys(doc)) {
        const scores = doc[key];
        if (!Array.isArray(scores)) continue;
        const before = scores.length;
        doc[key] = scores.filter((row) => {
          if (!isPlainObject(row)) return true;
          const guest = has(row, 'gid') && row.gid !== null;
          return !(row.name === name && !guest);
        });
        removed += before - doc[key].length;
      }
    }
    deleted.scores = removed;
    return doc;
  });

  await ctx.data.update('notif-read', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.marks)) {
      delete doc.marks[name];
    }
    return doc;
  });

  await ctx.data.update('zodiac-signs', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.signs)) {
      delete doc.signs[`u:${name}`];
    }
    return doc;
  });

  const drawPrefix = `u:${name}|`;
  await ctx.data.update('zodiac-draws', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.draws)) {
      for (const key of Object.keys(doc.draws)) {
        if (key.startsWith(drawPrefix)) delete doc.draws[key];
      }
    }
    return doc;
  });

  await ctx.data.update('play', (doc) => {
    const key = `u:${name}`;
    if (isPlainObject(doc)) {
      if (Array.isArray(doc.records)) {
        doc.records = doc.records.filter(
          (record) => !(isPlainObject(record) && record.key === key),
        );
      }
      if (isPlainObject(doc.cooldowns)) delete doc.cooldowns[key];
      if (isPlainObject(doc.history)) delete doc.history[key];
    }
    return doc;
  });

  const birth = getProp(user, 'birth');
  if (birth !== undefined && birth !== null) {
    await forgetInterpretations(ctx, birth);
  }

  await ctx.data.update('lantern', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.days)) {
      for (const boxed of Object.values(doc.days)) {
        if (!isPlainObject(boxed)) continue;
        if (isPlainObject(boxed.solves)) {
          for (const listKey of Object.keys(boxed.solves)) {
            const list = boxed.solves[listKey];
            if (Array.isArray(list)) {
              boxed.solves[listKey] = list.filter(
                (row) => !(isPlainObject(row) && row.name === name),
              );
            }
          }
        }
        if (isPlainObject(boxed.emoji)) delete boxed.emoji[name];
      }
    }
    return doc;
  });

  await ctx.data.update('reports', (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.items)) {
      doc.items = doc.items.filter(
        (item) => !(isPlainObject(item) && item.reporter === name),
      );
      for (const item of doc.items) {
        if (isPlainObject(item) && item.targetUid === name) {
          item.targetUid = null;
          item.targetNick = '已注销用户';
          item.targetText = '';
        }
      }
    }
    return doc;
  });

  let checkins = 0;
  const checkinPrefix = `u:${name}|`;
  await ctx.data.update('checkin-days', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.days)) {
      const before = Object.keys(doc.days).length;
      for (const key of Object.keys(doc.days)) {
        if (key.startsWith(checkinPrefix)) delete doc.days[key];
      }
      checkins = before - Object.keys(doc.days).length;
    }
    return doc;
  });
  if (checkins > 0) deleted.checkins = checkins;

  await ctx.data.update('users', (doc) => {
    if (isPlainObject(doc) && Array.isArray(doc.users)) {
      doc.users = doc.users.filter(
        (u) => !(isPlainObject(u) && u.name === name),
      );
    }
    return doc;
  });

  await ctx.data.update('sessions', (doc) => {
    if (isPlainObject(doc) && isPlainObject(doc.tokens)) {
      for (const token of Object.keys(doc.tokens)) {
        const session = doc.tokens[token];
        if (isPlainObject(session) && session.name === name) {
          delete doc.tokens[token];
        }
      }
    }
    return doc;
  });

  const response = ctx.ok({ ok: true, deleted });
  return ctx.withClearedCookie(response);
}

async function handleAvatar(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'avatar', 12, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const body = await ctx.jsonBody(AVATAR_BODY_MAX, '图片太大了', '参数错误');
  const raw = isPlainObject(body) && has(body, 'img') ? jsString(body.img) : null;
  const bytes = parseImageDataUrl(raw);
  if (!bytes) throw ApiError.bad('图片格式不正确');
  if (bytes.length > AVATAR_BYTES_MAX) {
    throw ApiError.bad('头像图片过大');
  }

  const user = await findUser(ctx.data, me.name);
  if (!user) throw ApiError.unauthorized('请先登录');

  const file = imageName();
  try {
    await putUpload(ctx, 'avatars', file, bytes);
  } catch (err) {
    console.error('avatar write failed', err && err.message);
    throw ApiError.internal('保存失败，请重试');
  }
  if (typeof user.av === 'string') {
    await deleteUpload(ctx, 'avatars', user.av);
  }
  await updateUser(ctx, me.name, (u) => {
    u.av = file;
  });

  return ctx.ok({
    user: {
      name: me.name,
      av: `/api/img/avatars/${file}`,
      bday: bdayOf(user),
      profileDone: getProp(user, 'profileDone') !== false,
    },
  });
}

export default [
  { method: 'GET', path: '/api/auth/me', handler: handleMe },
  {
    method: 'POST',
    path: '/api/auth/register',
    handler: handleRegister,
  },
  { method: 'POST', path: '/api/auth/login', handler: handleLogin },
  { method: 'POST', path: '/api/auth/name', handler: handleChangeName },
  { method: 'POST', path: '/api/auth/profile', handler: handleProfile },
  { method: 'POST', path: '/api/auth/logout', handler: handleLogout },
  { method: 'POST', path: '/api/auth/delete', handler: handleDeleteAccount },
  { method: 'POST', path: '/api/auth/avatar', handler: handleAvatar },
];
