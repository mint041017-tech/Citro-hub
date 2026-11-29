#!/usr/bin/env node
// Authenticated feature-flow comparison. Each side registers its own account and
// runs the same stateful sequence; every step compares status + normalized body.
// Ids are tokenized per side (they are random), everything else must match.
//
// Usage: node devtools/parity/flows2.mjs --a http://127.0.0.1:10103 --b http://127.0.0.1:10203
// Exit code: 0 all equal; 1 differences; 2 usage/connection error.

const IGNORED = new Set([
  'id',
  'cid',
  'createdAt',
  'updatedAt',
  'token',
  'exp',
  'date',
  'ts',
  'time',
  'now',
  'at',
  'lastAt',
  'savedAt',
  'rev',
  'updated',
]);
const ID_KEYS = new Set(['id', 'uid', 'cid', 'postId', 'commentId', 'recipeId']);

// A 1x1 JPEG, long enough to pass the >= 64 byte guard on both sides.
const TINY_JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkS' +
  'Ew8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
  'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--a' || argv[i] === '--b') {
      out[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

function scrub(text) {
  return String(text)
    .replace(/parity[AB]/g, 'parity')
    .replace(/139\d{8}/g, '<phone>');
}

class Normalizer {
  constructor() {
    this.ids = new Map();
  }

  token(value) {
    if (!this.ids.has(value)) this.ids.set(value, `<id:${this.ids.size}>`);
    return this.ids.get(value);
  }

  walk(value, key) {
    if (Array.isArray(value)) return value.map((item) => this.walk(item, key));
    if (value && typeof value === 'object') {
      const out = {};
      for (const name of Object.keys(value).sort()) {
        if (IGNORED.has(name)) continue;
        out[name] = this.walk(value[name], name);
      }
      return out;
    }
    if (typeof value === 'string') {
      if (key && ID_KEYS.has(key)) return this.token(value);
      if (value.startsWith('没找到 astro.py。已在这些位置查找：')) return '没找到 astro.py。已在这些位置查找：<dirs>';
      if (value.endsWith('astro.py')) return '<astro.py>';
      if (value.includes('zodiac-ai')) return value.slice(value.indexOf('zodiac-ai'));
      return scrub(value);
    }
    return value;
  }
}

function diff(a, b, at = '') {
  if (a === b) return null;
  if (typeof a !== typeof b) return `${at || 'body'}: type ${typeof a} vs ${typeof b}`;
  if (a === null || b === null) return `${at || 'body'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return `${at}: array vs object`;
    if (a.length !== b.length) return `${at}.length: ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i += 1) {
      const found = diff(a[i], b[i], `${at}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (typeof a === 'object') {
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const found = diff(a[key], b[key], at ? `${at}.${key}` : key);
      if (found) return found;
    }
    return null;
  }
  return `${at || 'body'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

class Client {
  constructor(base) {
    this.base = base.replace(/\/$/, '');
    this.cookie = '';
  }

  async call(method, path, body) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(this.base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      if (pair.startsWith('trash_token=')) {
        const value = pair.slice('trash_token='.length);
        this.cookie = value ? `trash_token=${value}` : '';
      }
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, json, text };
  }
}

function dayString(offset = 0) {
  const day = new Date(Date.now() + 8 * 3600 * 1000 + offset * 86400 * 1000);
  return day.toISOString().slice(0, 10);
}

async function run(base, suffix) {
  const cli = new Client(base);
  const norm = new Normalizer();
  const steps = [];
  const record = (name, result, loose) => {
    const statusClass = result.status < 300 ? 'ok' : result.status < 500 ? '4xx' : '5xx';
    const keys =
      result.json && typeof result.json === 'object' ? Object.keys(result.json).sort().join(',') : '';
    steps.push({ name, loose: !!loose, statusClass, keys, status: result.status, json: norm.walk(result.json, '') });
    return result.json;
  };
  const user = `parity${suffix}`;
  const phone = suffix === 'A' ? '13900000101' : '13900000102';
  const password = 'secret123';
  const today = dayString();

  await cli.call('POST', '/api/auth/register', { name: user, phone, password });
  record('me', await cli.call('GET', '/api/auth/me'));

  // ---- community -----------------------------------------------------------
  const feed = record('posts list', await cli.call('GET', '/api/posts'));
  const target = feed && Array.isArray(feed.posts) && feed.posts[0] ? feed.posts[0].id : null;
  const created = record(
    'post create',
    await cli.call('POST', '/api/posts', { text: `hello from ${user}`, images: [] })
  );
  const mine = created && created.post ? created.post.id : null;
  record('posts list after create', await cli.call('GET', '/api/posts'));
  record('post like', await cli.call('POST', `/api/posts/${mine}/like`, {}));
  record('post like again', await cli.call('POST', `/api/posts/${mine}/like`, {}));
  record('post hug', await cli.call('POST', `/api/posts/${mine}/hug`, {}));
  record('comment create', await cli.call('POST', `/api/posts/${mine}/comment`, { text: 'nice' }));
  const comments = record('comments list', await cli.call('GET', `/api/posts/${mine}/comments`));
  const cid = comments && Array.isArray(comments.comments) && comments.comments[0]
    ? comments.comments[0].id
    : null;
  if (cid) record('comment delete', await cli.call('DELETE', `/api/posts/${mine}/comments/${cid}`));
  record('comment on missing post', await cli.call('POST', '/api/posts/nope/comment', { text: 'x' }));
  record('report post', await cli.call('POST', '/api/report', {
    type: 'post',
    postId: target,
    reason: 'spam',
  }));
  record('post delete', await cli.call('DELETE', `/api/posts/${mine}`));
  record('post delete again', await cli.call('DELETE', `/api/posts/${mine}`));

  record('notes list', await cli.call('GET', '/api/notes'));
  const note = record('note create', await cli.call('POST', '/api/notes', {
    title: 'parity note',
    content: 'body',
  }));
  const noteId = note && note.note ? note.note.id : null;
  if (noteId) {
    record('note update', await cli.call('POST', `/api/notes/${noteId}`, {
      title: 'parity note 2',
      content: 'body 2',
    }));
    record('note delete', await cli.call('DELETE', `/api/notes/${noteId}`));
  }
  record('notes list after delete', await cli.call('GET', '/api/notes'));

  // ---- checkin -------------------------------------------------------------
  record('checkin stats', await cli.call('GET', '/api/checkin/stats'));
  record('checkin create', await cli.call('POST', '/api/checkin', {
    date: today,
    mood: 'good',
    text: 'parity checkin',
  }));
  record('checkin stats after', await cli.call('GET', '/api/checkin/stats'));
  record('checkin bootstrap', await cli.call('GET', `/api/checkin/bootstrap?date=${today}`));
  record('checkin history', await cli.call('GET', '/api/checkin/history'));
  record('checkin action', await cli.call('PUT', '/api/checkin/action', {
    date: today,
    rev: 1,
    actionStatus: 'done',
  }));
  record('checkin reflection', await cli.call('PUT', '/api/checkin/reflection', {
    date: today,
    rev: 2,
    mood: 'calm',
    text: 'ok',
  }));

  // ---- lantern / zodiac / draw --------------------------------------------
  record('lantern status', await cli.call('GET', '/api/lantern'));
  record('lantern answer', await cli.call('POST', '/api/lantern/answer', { answer: 'x' }));
  record('lantern emoji draw', await cli.call('POST', '/api/lantern/emoji/draw', {}), true);
  record('lantern emoji answer', await cli.call('POST', '/api/lantern/emoji/answer', { answer: 'x' }));
  record('zodiac read', await cli.call('GET', '/api/zodiac'));
  record('zodiac lock', await cli.call('POST', '/api/zodiac', { sign: 'aries' }));
  record('zodiac relock', await cli.call('POST', '/api/zodiac', { sign: 'taurus' }));
  record('zodiac read after', await cli.call('GET', '/api/zodiac'));
  record('zodiac fortune', await cli.call('GET', '/api/zodiac/fortune'));
  record('draw read', await cli.call('GET', '/api/draw'), true);
  record('draw post', await cli.call('POST', '/api/draw', {}), true);
  record('draw reroll', await cli.call('POST', '/api/draw/reroll', {}), true);

  // ---- cook ----------------------------------------------------------------
  record('cook mine', await cli.call('GET', '/api/cook'));
  record('cook square', await cli.call('GET', '/api/cook/square'));
  record('cook img', await cli.call('POST', '/api/cook/img', { image: TINY_JPEG }));
  record('cook recipe save', await cli.call('POST', '/api/cook/recipe', {
    name: 'parity dish',
    ingredients: ['egg'],
    steps: [{ text: 'stir' }],
    visibility: 'private',
  }));
  record('cook mine after save', await cli.call('GET', '/api/cook'));
  record('cook shopping', await cli.call('POST', '/api/cook/shopping', { list: [] }));
  record('cook fridge', await cli.call('POST', '/api/cook/fridge', { list: [] }));

  // ---- games / cards -------------------------------------------------------
  record('games board', await cli.call('GET', '/api/games/board'));
  record('games score', await cli.call('POST', '/api/games/score', { game: 'snake', score: 12 }));
  record('games live', await cli.call('POST', '/api/games/live', { game: 'snake', score: 12 }));
  record('cards sync', await cli.call('POST', '/api/cards/sync', { candidates: ['c1', 'c2'] }), true);
  record('cards today', await cli.call('POST', '/api/cards/today', { candidates: ['c1', 'c2'] }), true);
  record('cards draw', await cli.call('POST', '/api/cards/draw', { candidates: ['c1', 'c2'] }), true);
  record('cards grant', await cli.call('POST', '/api/cards/grant', { source: 'post' }));

  // ---- misc ----------------------------------------------------------------
  record('home layout', await cli.call('GET', '/api/home/layout'));
  record('todo', await cli.call('GET', '/api/todo'));
  record('calendar', await cli.call('GET', '/api/calendar'));
  record('ledger', await cli.call('GET', '/api/ledger'));
  record('mbti', await cli.call('GET', '/api/mbti'));
  record('kei', await cli.call('GET', '/api/kei'));
  record('moyu config', await cli.call('GET', '/api/moyu/config'));
  record('history today', await cli.call('GET', '/api/history/today'));

  // ---- push ----------------------------------------------------------------
  record('push register', await cli.call('POST', '/api/push/devices', {
    token: 'parity-device-token',
    platform: 'ios',
  }));
  record('notifications', await cli.call('GET', '/api/notifications'));
  record('notifications read', await cli.call('POST', '/api/notifications/read', { ids: [] }));
  record('push delete', await cli.call('DELETE', '/api/push/devices', {
    token: 'parity-device-token',
  }));

  // ---- cleanup -------------------------------------------------------------
  record('delete account', await cli.call('POST', '/api/auth/delete', { password }));
  return steps;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.a || !args.b) {
    console.error('usage: node flows2.mjs --a <node-url> --b <rust-url>');
    process.exit(2);
  }
  let left;
  let right;
  try {
    [left, right] = await Promise.all([run(args.a, 'A'), run(args.b, 'B')]);
  } catch (err) {
    console.error(`connection failed: ${err.message}`);
    process.exit(2);
  }
  let failed = 0;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    let reason = null;
    if (a.loose) {
      // Random draws cannot match value-for-value; assert the shape instead.
      if (a.statusClass !== b.statusClass) reason = `status class ${a.statusClass} vs ${b.statusClass}`;
      else if (a.keys !== b.keys) reason = `keys "${a.keys}" vs "${b.keys}"`;
    } else if (a.status !== b.status) reason = `status ${a.status} vs ${b.status}`;
    else reason = diff(a.json, b.json);
    if (reason) {
      failed += 1;
      console.log(`FAIL ${a.name} - ${reason}`);
      console.log(`  node: ${a.status} ${JSON.stringify(a.json).slice(0, 400)}`);
      console.log(`  rust: ${b.status} ${JSON.stringify(b.json).slice(0, 400)}`);
    } else {
      console.log(`ok   ${a.name}`);
    }
  }
  console.log(`\n${left.length - failed}/${left.length} equal`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(2);
});
