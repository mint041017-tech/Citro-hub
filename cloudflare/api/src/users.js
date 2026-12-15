// Account helpers shared by all API modules (port of api/users.rs).
// Every function is async because DocStore lives on D1.

import { dayStr, yesterdayStr, jsString } from './core.js';

export const CICI_NAME = 'CiCi';
export const COOK_SHOP_MAX = 100;
export const COOK_FRIDGE_MAX = 200;

export async function allUsers(data) {
  const doc = await data.get('users');
  return doc && Array.isArray(doc.users) ? doc.users : [];
}

export async function findUser(data, name) {
  const users = await allUsers(data);
  return users.find((u) => u && u.name === name) || null;
}

export async function findUserByPhone(data, phone) {
  const users = await allUsers(data);
  return users.find((u) => u && u.phone === phone) || null;
}

export async function findUserByEmail(data, email) {
  const users = await allUsers(data);
  return users.find((u) => u && u.email === email) || null;
}

export async function avatarOf(data, name) {
  const user = await findUser(data, name);
  const av = user && typeof user.av === 'string' ? user.av : '';
  return av ? `/api/img/avatars/${av}` : null;
}

export function bdayOf(user) {
  if (!user) return null;
  const from = (key) => {
    const block = user[key];
    if (!block || typeof block !== 'object') return null;
    const month = Number.isInteger(block.month) ? block.month : null;
    const day = Number.isInteger(block.day) ? block.day : null;
    if (month === null || day === null) return null;
    return { month, day };
  };
  return from('bday') || from('birth') || null;
}

export function checkinStatus(user) {
  const today = dayStr();
  let last = '';
  if (user && user.checkinLast !== undefined && user.checkinLast !== null) {
    const value = user.checkinLast;
    last = typeof value === 'string' ? value : jsString(value);
  }
  const checked = last === today;
  const alive = checked || last === yesterdayStr();
  let streak = 0;
  if (alive) {
    const value = user && user.checkinStreak;
    if (Number.isInteger(value)) streak = value;
    else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
      streak = Number(value.trim());
    }
    if (!Number.isFinite(streak) || streak < 0) streak = 0;
    else streak = Math.trunc(streak);
  }
  return { date: today, last, checkedInToday: checked, streak };
}

export function validName(name) {
  if (typeof name !== 'string') return false;
  const chars = [...name];
  if (chars.length < 2 || chars.length > 16) return false;
  return chars.every(
    (c) =>
      c === '_' ||
      (c >= 'a' && c <= 'z') ||
      (c >= 'A' && c <= 'Z') ||
      (c >= '0' && c <= '9') ||
      (c >= '\u4e00' && c <= '\u9fa5'),
  );
}

export function validPhone(phone) {
  return typeof phone === 'string' && /^1[3-9]\d{9}$/.test(phone);
}

export function validEmail(email) {
  if (typeof email !== 'string') return false;
  const at = email.indexOf('@');
  if (at < 0) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length === 0 || /\s/.test(local) || domain.includes('@')) return false;
  const dot = domain.lastIndexOf('.');
  if (dot < 0) return false;
  const host = domain.slice(0, dot);
  const tld = domain.slice(dot + 1);
  return host.length > 0 && [...tld].length >= 2 && !/\s/.test(domain) && !host.includes('@');
}

// cleanText: normalize line endings, collapse horizontal whitespace, keep
// paragraph breaks (max two newlines), trim ends.
export function cleanText(raw) {
  const text = typeof raw === 'string' ? raw : '';
  const unified = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let collapsed = '';
  let inSpaces = false;
  for (const ch of unified) {
    const horizontal = ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v';
    if (horizontal) {
      if (!inSpaces) {
        collapsed += ' ';
        inSpaces = true;
      }
    } else {
      inSpaces = false;
      collapsed += ch;
    }
  }
  let tightened = '';
  for (const ch of collapsed) {
    if (ch === '\n') {
      tightened = tightened.replace(/ +$/, '');
      tightened += '\n';
    } else if (ch === ' ' && tightened.endsWith('\n')) {
      // drop spaces right after a newline
    } else {
      tightened += ch;
    }
  }
  let out = '';
  let newlines = 0;
  for (const ch of tightened) {
    if (ch === '\n') {
      newlines += 1;
      if (newlines <= 2) out += ch;
    } else {
      newlines = 0;
      out += ch;
    }
  }
  return out.trim();
}

// Best-effort removal of an uploaded file referenced by public URL.
export async function removeUploaded(ctx, urlKind, url) {
  if (typeof url !== 'string') return;
  const parts = url.split('/');
  const name = parts[parts.length - 1] || '';
  if (!name || name.length > 96 || name.includes('..')) return;
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return;
  const dirMap = { avatars: 'avatars', posts: 'postimgs', cook: 'cookimgs', voice: 'voices' };
  const dir = dirMap[urlKind];
  if (!dir) return;
  try {
    await ctx.env.FILES.delete(`uploads/${dir}/${name}`);
  } catch (err) {
    console.warn('cannot delete upload', dir, name, err && err.message);
  }
}

function mergeUserList(map, oldName, newName, limit) {
  if (!Object.prototype.hasOwnProperty.call(map, oldName)) return;
  const previous = map[oldName];
  delete map[oldName];
  const merged = Array.isArray(map[newName]) ? [...map[newName]] : [];
  if (Array.isArray(previous)) merged.push(...previous);
  map[newName] = merged.slice(0, limit);
}

function renameMapKey(map, oldKey, newKey) {
  if (Object.prototype.hasOwnProperty.call(map, oldKey)) {
    const value = map[oldKey];
    delete map[oldKey];
    map[newKey] = value;
  }
}

function renamePrefixedKeys(map, oldPrefix, newPrefix) {
  const moved = [];
  for (const key of Object.keys(map)) {
    if (key.startsWith(oldPrefix)) {
      moved.push([newPrefix + key.slice(oldPrefix.length), map[key]]);
    }
  }
  for (const [key, value] of moved) map[key] = value;
  for (const key of Object.keys(map)) {
    if (key.startsWith(oldPrefix)) delete map[key];
  }
}

// Propagate a nickname change to every document that stores it.
export async function migrateIdentity(data, oldName, newName) {
  if (oldName === newName) return;
  const oldKey = `u:${oldName}`;
  const newKey = `u:${newName}`;
  const oldPrefix = `u:${oldName}|`;
  const newPrefix = `u:${newName}|`;

  if ((await data.get('users')) !== null) {
    await data.update('users', (doc) => {
      if (doc && Array.isArray(doc.users)) {
        for (const user of doc.users) {
          if (user && user.name === oldName) {
            user.name = newName;
            user.profileDone = true;
          }
        }
      }
      return doc;
    });
  }

  if ((await data.get('sessions')) !== null) {
    await data.update('sessions', (doc) => {
      if (doc && doc.tokens && typeof doc.tokens === 'object') {
        for (const session of Object.values(doc.tokens)) {
          if (session && session.name === oldName) session.name = newName;
        }
      }
      return doc;
    });
  }

  if ((await data.get('push-devices')) !== null) {
    await data.update('push-devices', (doc) => {
      if (doc && doc.devices && typeof doc.devices === 'object') {
        for (const device of Object.values(doc.devices)) {
          if (device && device.uid === oldName) device.uid = newName;
        }
      }
      return doc;
    });
  }

  if ((await data.get('notes')) !== null) {
    await data.update('notes', (doc) => {
      if (doc && Array.isArray(doc.notes)) {
        for (const note of doc.notes) {
          if (note && note.uid === oldName) note.uid = newName;
        }
      }
      return doc;
    });
  }

  if ((await data.get('cook')) !== null) {
    await data.update('cook', (doc) => {
      if (doc) {
        if (Array.isArray(doc.recipes)) {
          for (const recipe of doc.recipes) {
            if (!recipe) continue;
            if (recipe.uid === oldName) recipe.uid = newName;
            if (recipe.fromOwner === oldName) recipe.fromOwner = newName;
          }
        }
        if (doc.shopping && typeof doc.shopping === 'object') {
          mergeUserList(doc.shopping, oldName, newName, COOK_SHOP_MAX);
        }
        if (doc.fridge && typeof doc.fridge === 'object') {
          mergeUserList(doc.fridge, oldName, newName, COOK_FRIDGE_MAX);
        }
      }
      return doc;
    });
  }

  if ((await data.get('games')) !== null) {
    await data.update('games', (doc) => {
      if (doc && typeof doc === 'object') {
        for (const scores of Object.values(doc)) {
          if (!Array.isArray(scores)) continue;
          for (const row of scores) {
            if (!row || typeof row !== 'object') continue;
            const guest = Object.prototype.hasOwnProperty.call(row, 'gid') && row.gid !== null;
            if (!guest && row.name === oldName) row.name = newName;
          }
        }
      }
      return doc;
    });
  }

  if ((await data.get('lantern')) !== null) {
    await data.update('lantern', (doc) => {
      if (doc && doc.days && typeof doc.days === 'object') {
        for (const boxed of Object.values(doc.days)) {
          if (!boxed || typeof boxed !== 'object') continue;
          if (boxed.solves && typeof boxed.solves === 'object') {
            for (const list of Object.values(boxed.solves)) {
              if (!Array.isArray(list)) continue;
              for (const row of list) {
                if (row && row.name === oldName) row.name = newName;
              }
            }
          }
          if (boxed.emoji && typeof boxed.emoji === 'object') {
            renameMapKey(boxed.emoji, oldName, newName);
          }
        }
      }
      return doc;
    });
  }

  if ((await data.get('zodiac-draws')) !== null) {
    await data.update('zodiac-draws', (doc) => {
      if (doc && doc.draws && typeof doc.draws === 'object') {
        renamePrefixedKeys(doc.draws, oldPrefix, newPrefix);
      }
      return doc;
    });
  }

  if ((await data.get('zodiac-signs')) !== null) {
    await data.update('zodiac-signs', (doc) => {
      if (doc && doc.signs && typeof doc.signs === 'object') {
        renameMapKey(doc.signs, oldKey, newKey);
      }
      return doc;
    });
  }

  if ((await data.get('checkin-days')) !== null) {
    await data.update('checkin-days', (doc) => {
      if (doc && doc.days && typeof doc.days === 'object') {
        renamePrefixedKeys(doc.days, oldPrefix, newPrefix);
      }
      return doc;
    });
  }

  if ((await data.get('play')) !== null) {
    await data.update('play', (doc) => {
      if (doc) {
        if (Array.isArray(doc.records)) {
          for (const record of doc.records) {
            if (record && record.key === oldKey) {
              record.key = newKey;
              record.name = newName;
            }
          }
        }
        if (doc.cooldowns && typeof doc.cooldowns === 'object') {
          renameMapKey(doc.cooldowns, oldKey, newKey);
        }
        if (doc.history && typeof doc.history === 'object') {
          renameMapKey(doc.history, oldKey, newKey);
        }
      }
      return doc;
    });
  }

  if ((await data.get('reports')) !== null) {
    await data.update('reports', (doc) => {
      if (doc && Array.isArray(doc.items)) {
        for (const item of doc.items) {
          if (!item) continue;
          if (item.reporter === oldName) item.reporter = newName;
          if (item.targetUid === oldName) {
            item.targetUid = newName;
            if (item.targetNick === oldName) item.targetNick = newName;
          }
        }
      }
      return doc;
    });
  }

  if ((await data.get('notif-read')) !== null) {
    await data.update('notif-read', (doc) => {
      if (doc && doc.marks && typeof doc.marks === 'object') {
        renameMapKey(doc.marks, oldName, newName);
      }
      return doc;
    });
  }
}
