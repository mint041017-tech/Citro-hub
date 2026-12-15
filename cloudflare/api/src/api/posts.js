// Community: posts, comments, likes/hugs, notes, reports.
// Port of server-rust/src/api/posts.rs (routes at posts.rs:86-98).
// Data documents: `posts` (bare array), `notes` (`{notes: [...]}`),
// `reports` (`{items: [...]}`).

import { ApiError, dayStr, jsTruthy } from '../core.js';
import { newId } from '../auth.js';
import {
  imageName,
  parseAudioDataUrl,
  parseImageDataUrl,
  voiceName,
  writeUploads,
} from '../upload.js';
import { cleanText, findUser, removeUploaded } from '../users.js';
import { queueCommunityPush } from './push.js';
import { botOnNewPost, botOnNewComment } from '../bot.js';

const FEED_MAX = 100;
const MAX_IMGS = 3;
const COMMENT_IMGS = 2;
const MAX_COMMENTS = 100;
const NOTE_TITLE_MAX = 50;
const NOTE_CONTENT_MAX = 5000;
const NOTE_MAX_PER_USER = 50;
const REPORT_MAX = 5000;
const REPORT_REASONS = [
  '垃圾广告',
  '辱骂攻击',
  '色情低俗',
  '违法违规',
  '侵犯隐私',
  '其他',
];
const POST_BODY_MAX = 20 * 1024 * 1024;
const IMG_MAX = 5 * 1024 * 1024;
const VOICE_MAX = 3 * 1024 * 1024;
const NOTE_BODY_MAX = 256 * 1024;
const REPORT_BODY_MAX = 16 * 1024;
const FRUIT = [
  '破防橘子',
  '沉默柠檬',
  '暴躁椰子',
  '摆烂桃子',
  '心碎草莓',
  '无语西瓜',
  '委屈芒果',
  '躺平菠萝',
  '暴躁猕猴桃',
  'emo蓝莓',
  '裂开柚子',
  '佛系山楂',
  '发癫芭乐',
  '头铁榴莲',
  'emo车厘子',
  '摆烂龙眼',
  '暴躁小番茄',
  '委屈水蜜桃',
  '裂开哈密瓜',
  '躺平火龙果',
  '叹气番石榴',
  '干饭菠萝蜜',
];

/* ---------------- JSON value helpers (JS semantics) ---------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

// `body.get(key)` in Rust: only JSON objects have properties by key.
function field(body, key) {
  if (!isPlainObject(body)) return undefined;
  return body[key];
}

function strField(value, key) {
  if (!isPlainObject(value)) return '';
  const raw = value[key];
  return typeof raw === 'string' ? raw : '';
}

function intField(value, key) {
  if (!isPlainObject(value)) return 0;
  const raw = value[key];
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.trunc(raw);
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!/^[+-]?\d+$/.test(s)) return 0;
    const n = Number(s);
    if (!Number.isFinite(n) || n > 9223372036854775807 || n < -9223372036854775808) {
      return 0;
    }
    return Math.trunc(n);
  }
  return 0;
}

function setField(value, key, next) {
  if (isPlainObject(value)) value[key] = next;
}

function arrayOrEmpty(value) {
  return Array.isArray(value) ? value.slice() : [];
}

// `p.voice || null`
function mediaUrl(value) {
  return jsTruthy(value) ? jsString(value) : null;
}

function names(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string');
}

function containsName(value, name) {
  return Array.isArray(value) && value.some((item) => item === name);
}

// posts.rs `js_string`: JS `String(value)` for JSON shapes.
function jsString(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => jsString(item)).join(',');
  if (typeof value === 'object') return '[object Object]';
  return String(value);
}

// posts.rs `js_string_or_empty`: `String(value || '')`.
function jsStringOrEmpty(value) {
  return jsTruthy(value) ? jsString(value) : '';
}

// `Math.round(Number(value) || 0)` (voiceDur).
function jsNumber(value) {
  if (value === undefined) return NaN;
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }
    return NaN;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return jsNumber(value[0]);
    return NaN;
  }
  return NaN;
}

function voiceDuration(value) {
  const number = jsNumber(value);
  if (!Number.isFinite(number)) return 0;
  return Math.trunc(Math.round(number));
}

// `String.prototype.replace(/\s+/g, ' ').trim()`
function collapseWs(input) {
  return input.replace(/\s+/g, ' ').trim();
}

// `String.prototype.slice(0, max)` counts UTF-16 code units; lone surrogates
// become U+FFFD like Rust's `String::from_utf16_lossy`.
function sliceUtf16(input, max) {
  if (input.length <= max) return input;
  let out = '';
  for (let i = 0; i < max; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < max ? input.charCodeAt(i + 1) : -1;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i += 1;
      } else {
        out += '\uFFFD';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\uFFFD';
    } else {
      out += input[i];
    }
  }
  return out;
}

function optString(value) {
  return value === '' ? null : value;
}

// `r.postId === (postId || null)`
function sameRef(stored, current) {
  if (stored === undefined || stored === null) return current === '';
  if (typeof stored === 'string') return stored === current;
  return false;
}

/* ---------------- store helpers ---------------- */

function postRef(doc, id) {
  if (!Array.isArray(doc)) return null;
  for (const item of doc) {
    if (isPlainObject(item) && typeof item.id === 'string' && item.id === id) return item;
  }
  return null;
}

function postMut(doc, id) {
  if (!Array.isArray(doc)) return null;
  for (const item of doc) {
    if (isPlainObject(item) && typeof item.id === 'string' && item.id === id) return item;
  }
  return null;
}

function noteRef(doc, id) {
  if (!isPlainObject(doc) || !Array.isArray(doc.notes)) return null;
  for (const note of doc.notes) {
    if (isPlainObject(note) && typeof note.id === 'string' && note.id === id) return note;
  }
  return null;
}

function commentsOf(post) {
  if (!isPlainObject(post) || !Array.isArray(post.comments)) return [];
  return post.comments;
}

function pushComment(post, comment) {
  if (!isPlainObject(post)) return 0;
  if (!Array.isArray(post.comments)) post.comments = [];
  post.comments.push(comment);
  return post.comments.length;
}

function randomFruit() {
  return FRUIT[Math.floor(Math.random() * FRUIT.length)];
}

/* ---------------- shared shapes ---------------- */

// Batched `users::avatar_of`: one `users` read per response.
async function loadAvatars(ctx) {
  const byName = new Map();
  const doc = await ctx.data.get('users');
  const list = isPlainObject(doc) && Array.isArray(doc.users) ? doc.users : [];
  for (const user of list) {
    if (!isPlainObject(user)) continue;
    const name = user.name;
    const av = user.av;
    if (typeof name !== 'string' || typeof av !== 'string') continue;
    if (av !== '') byName.set(name, `/api/img/avatars/${av}`);
  }
  return {
    of(name) {
      const url = byName.get(name);
      return url === undefined ? null : url;
    },
  };
}

function replyNick(comment) {
  if (!isPlainObject(comment)) return null;
  const reply = comment.reply;
  if (!isPlainObject(reply)) return null;
  const nick = reply.nick;
  return typeof nick === 'string' && nick !== '' ? nick : null;
}

function pubComment(comment, me, avatars) {
  const anon = jsTruthy(isPlainObject(comment) ? comment.anon : undefined);
  const uid = strField(comment, 'uid');
  return {
    id: strField(comment, 'id'),
    anon,
    nick: anon ? strField(comment, 'nick') : uid,
    av: anon ? null : avatars.of(uid),
    text: jsStringOrEmpty(isPlainObject(comment) ? comment.text : undefined),
    replyTo: replyNick(comment),
    voice: mediaUrl(isPlainObject(comment) ? comment.voice : undefined),
    voiceDur: intField(comment, 'voiceDur'),
    imgs: arrayOrEmpty(isPlainObject(comment) ? comment.imgs : undefined),
    mine: me !== null && uid === me,
    bot: isPlainObject(comment) && comment.bot === true,
    ts: intField(comment, 'ts'),
  };
}

function pubPost(post, me, avatars) {
  const anon = jsTruthy(isPlainObject(post) ? post.anon : undefined);
  const uid = strField(post, 'uid');
  const comments = commentsOf(post).map((comment) => pubComment(comment, me, avatars));
  return {
    id: strField(post, 'id'),
    anon,
    nick: anon ? strField(post, 'nick') : uid,
    mine: me !== null && uid === me,
    av: anon ? null : avatars.of(uid),
    text: jsStringOrEmpty(isPlainObject(post) ? post.text : undefined),
    likes: intField(post, 'likes'),
    hugs: intField(post, 'hugs'),
    voice: mediaUrl(isPlainObject(post) ? post.voice : undefined),
    voiceDur: intField(post, 'voiceDur'),
    imgs: arrayOrEmpty(isPlainObject(post) ? post.imgs : undefined),
    liked: me !== null && containsName(isPlainObject(post) ? post.likers : undefined, me),
    hugged: me !== null && containsName(isPlainObject(post) ? post.huggers : undefined, me),
    nComments: comments.length,
    comments,
    ts: intField(post, 'ts'),
  };
}

function pubNote(note, me) {
  return {
    id: strField(note, 'id'),
    uid: strField(note, 'uid'),
    title: strField(note, 'title'),
    content: strField(note, 'content'),
    ts: intField(note, 'ts'),
    updated: intField(note, 'updated'),
    mine: strField(note, 'uid') === me,
  };
}

/* ---------------- media parsing / cleanup ---------------- */

// Validate every image/voice payload before any of them hits storage.
async function parseMedia(ctx, body, maxImgs, tooManyImgs) {
  const media = { imgs: [], voice: null, voiceDur: 0, uploads: [] };
  const imgsIn = isPlainObject(body) ? body.imgs : undefined;
  if (Array.isArray(imgsIn)) {
    if (imgsIn.length > maxImgs) throw ApiError.bad(tooManyImgs);
    for (let index = 0; index < imgsIn.length; index += 1) {
      const bytes = parseImageDataUrl(jsString(imgsIn[index]));
      if (!bytes) throw ApiError.bad(`第 ${index + 1} 张图片格式不正确`);
      if (bytes.length > IMG_MAX) throw ApiError.bad(`第 ${index + 1} 张图片过大`);
      const file = imageName();
      media.uploads.push({ dir: 'postimgs', name: file, bytes });
      media.imgs.push(`/api/img/posts/${file}`);
    }
  }
  const voiceIn = isPlainObject(body) ? body.voice : undefined;
  if (jsTruthy(voiceIn)) {
    const parsed = parseAudioDataUrl(jsString(voiceIn));
    if (!parsed) throw ApiError.bad('语音格式不正确');
    if (parsed.bytes.length > VOICE_MAX) throw ApiError.bad('语音太大（超过 3MB）');
    const duration = voiceDuration(isPlainObject(body) ? body.voiceDur : undefined);
    if (!(duration >= 1 && duration <= 60)) throw ApiError.bad('语音时长需在 1-60 秒');
    const file = voiceName(parsed.ext);
    media.uploads.push({ dir: 'voices', name: file, bytes: parsed.bytes });
    media.voiceDur = duration;
    media.voice = `/api/voice/${file}`;
  }
  return media;
}

function noteFields(body) {
  const title = sliceUtf16(collapseWs(jsStringOrEmpty(field(body, 'title'))), NOTE_TITLE_MAX);
  const content = sliceUtf16(jsStringOrEmpty(field(body, 'content')), NOTE_CONTENT_MAX);
  return { title, content };
}

// kind: 'posts' | 'voice' (UploadKind::PostImage / UploadKind::Voice)
function collectMedia(item, out) {
  if (!isPlainObject(item)) return;
  if (Array.isArray(item.imgs)) {
    for (const img of item.imgs) {
      if (typeof img === 'string') out.push(['posts', img]);
    }
  }
  if (typeof item.voice === 'string' && item.voice !== '') {
    out.push(['voice', item.voice]);
  }
}

async function removeFiles(ctx, files) {
  for (const [kind, url] of files) {
    await removeUploaded(ctx, kind, url);
  }
}

/* ---------------- feed and posts ---------------- */

// `GET /api/posts` — newest 100 posts, annotating the caller's like/hug state.
async function listPosts(ctx) {
  const me = ctx.auth ? ctx.auth.name : null;
  const doc = await ctx.data.get('posts');
  const total = Array.isArray(doc) ? doc.length : 0;
  const posts = Array.isArray(doc) ? doc.slice() : [];
  posts.sort((left, right) => {
    const a = intField(left, 'ts');
    const b = intField(right, 'ts');
    if (b > a) return 1;
    if (b < a) return -1;
    return 0;
  });
  if (posts.length > FEED_MAX) posts.length = FEED_MAX;

  const avatars = await loadAvatars(ctx);
  const list = posts.map((post) => pubPost(post, me, avatars));
  return ctx.ok({
    date: dayStr(),
    me,
    count: total,
    posts: list,
  });
}

// `POST /api/posts` — create a post with up to 3 images and one voice clip.
async function createPost(ctx) {
  const me = ctx.requireAuth();
  const name = me.name;
  if (await ctx.rate.limited(ctx.ip, 'post', 5, 60_000)) {
    throw ApiError.tooMany('发得太快啦，歇口气');
  }
  const body = await ctx.jsonBody(POST_BODY_MAX, '内容太大了', '参数错误');

  const text = cleanText(jsString(field(body, 'text')));
  const hasVoice = jsTruthy(field(body, 'voice'));
  const imgsIn = field(body, 'imgs');
  /* Validate emptiness before writing files so no orphans are produced. */
  if (text === '' && !(Array.isArray(imgsIn) && imgsIn.length > 0) && !hasVoice) {
    throw ApiError.bad('内容不能为空');
  }
  const media = await parseMedia(ctx, body, MAX_IMGS, '最多上传 3 张图片');
  if (media.uploads.length > 0 && !(await writeUploads(ctx, media.uploads))) {
    throw ApiError.internal('附件保存失败，请重试');
  }

  const anon = jsTruthy(field(body, 'anon'));
  const post = {
    id: newId(),
    uid: name,
    anon,
    nick: anon ? randomFruit() : name,
    text,
    imgs: media.imgs,
    voice: media.voice,
    voiceDur: media.voiceDur,
    likes: 0,
    hugs: 0,
    likers: [],
    huggers: [],
    comments: [],
    ts: Date.now(),
  };
  await ctx.data.update('posts', (doc) => {
    if (!Array.isArray(doc)) doc = [];
    doc.unshift(post);
    return doc;
  });

  const avatars = await loadAvatars(ctx);
  botOnNewPost(ctx, name);
  return ctx.ok({ post: pubPost(post, name, avatars) });
}

// `POST /api/posts/{id}/like` — toggle a like (also stamps `likeTs`).
async function likePost(ctx) {
  const me = ctx.requireAuth();
  const name = me.name;
  const id = ctx.params.id;
  if (postRef(await ctx.data.get('posts'), id) === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  if (await ctx.rate.limited(ctx.ip, 'react', 60, 60_000)) {
    throw ApiError.tooMany('操作太频繁');
  }

  const now = Date.now();
  let outcome = null;
  let notify = null;
  await ctx.data.update('posts', (doc) => {
    const post = postMut(doc, id);
    if (!post) return;
    const owner = strField(post, 'uid');
    const postText = strField(post, 'text');
    const likers = names(post.likers);
    const liked = !likers.some((liker) => liker === name);
    let likes = intField(post, 'likes');
    if (liked) {
      likers.push(name);
      likes += 1;
      const stamps = isPlainObject(post.likeTs) ? { ...post.likeTs } : {};
      stamps[name] = now;
      setField(post, 'likeTs', stamps);
    } else {
      const index = likers.indexOf(name);
      if (index >= 0) likers.splice(index, 1);
      likes = Math.max(likes - 1, 0);
      if (isPlainObject(post.likeTs)) delete post.likeTs[name];
    }
    setField(post, 'likers', likers);
    setField(post, 'likes', likes);
    outcome = { id, likes, liked };
    notify = { owner, postText, liked };
    return doc;
  });

  if (outcome) {
    if (notify && notify.liked) {
      queueCommunityPush(ctx, {
        kind: 'like',
        actor: name,
        owner: notify.owner,
        replyTo: null,
        nick: name,
        text: '',
        postText: notify.postText,
      });
    }
    return ctx.ok(outcome);
  }
  throw ApiError.notFound('这条吐槽已被清空');
}

// `POST /api/posts/{id}/hug` — toggle a hug.
async function hugPost(ctx) {
  const me = ctx.requireAuth();
  const name = me.name;
  const id = ctx.params.id;
  if (postRef(await ctx.data.get('posts'), id) === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  if (await ctx.rate.limited(ctx.ip, 'react', 60, 60_000)) {
    throw ApiError.tooMany('操作太频繁');
  }

  let outcome = null;
  await ctx.data.update('posts', (doc) => {
    const post = postMut(doc, id);
    if (!post) return;
    const huggers = names(post.huggers);
    const hugged = !huggers.some((hugger) => hugger === name);
    let hugs = intField(post, 'hugs');
    if (hugged) {
      huggers.push(name);
      hugs += 1;
    } else {
      const index = huggers.indexOf(name);
      if (index >= 0) huggers.splice(index, 1);
      hugs = Math.max(hugs - 1, 0);
    }
    setField(post, 'huggers', huggers);
    setField(post, 'hugs', hugs);
    outcome = { id, hugs, hugged };
    return doc;
  });

  if (outcome) return ctx.ok(outcome);
  throw ApiError.notFound('这条吐槽已被清空');
}

// `POST /api/posts/{id}/comment` — add a comment (text / images / voice / reply).
async function commentPost(ctx) {
  const me = ctx.requireAuth();
  const name = me.name;
  const id = ctx.params.id;
  const firstDoc = await ctx.data.get('posts');
  const firstPost = postRef(firstDoc, id);
  if (firstPost === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  const commentsSoFar = commentsOf(firstPost).length;
  /* Node: post lookup, then the rate limit, then the per-post comment cap. */
  if (await ctx.rate.limited(ctx.ip, 'comment', 15, 60_000)) {
    throw ApiError.tooMany('评论太快啦');
  }
  if (commentsSoFar >= MAX_COMMENTS) {
    throw ApiError.bad('这条评论太多啦');
  }
  const body = await ctx.jsonBody(POST_BODY_MAX, '内容太大了', '参数错误');

  const text = cleanText(jsString(field(body, 'text')));
  const hasVoice = jsTruthy(field(body, 'voice'));
  const imgsIn = field(body, 'imgs');
  if (text === '' && !(Array.isArray(imgsIn) && imgsIn.length > 0) && !hasVoice) {
    throw ApiError.bad('评论不能为空');
  }
  const media = await parseMedia(ctx, body, COMMENT_IMGS, '评论最多上传 2 张图片');
  if (media.uploads.length > 0 && !(await writeUploads(ctx, media.uploads))) {
    throw ApiError.internal('附件保存失败，请重试');
  }

  /* Resolve the reply target against the live post, after the body await. */
  const current = postRef(await ctx.data.get('posts'), id);
  if (current === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  const replyId = jsStringOrEmpty(field(body, 'replyId'));
  let replyUid = null;
  let reply = null;
  if (replyId !== '') {
    const target = commentsOf(current).find(
      (comment) => strField(comment, 'id') === replyId,
    );
    if (target) {
      const targetAnon = jsTruthy(isPlainObject(target) ? target.anon : undefined);
      replyUid = strField(target, 'uid');
      reply = {
        id: strField(target, 'id'),
        nick: targetAnon ? strField(target, 'nick') : strField(target, 'uid'),
      };
    }
  }

  const owner = strField(current, 'uid');
  const postText = strField(current, 'text');
  const textForPush = text;
  const anon = jsTruthy(field(body, 'anon'));
  const comment = {
    id: newId(),
    uid: name,
    anon,
    nick: anon ? randomFruit() : name,
    reply,
    text,
    imgs: media.imgs,
    voice: media.voice,
    voiceDur: media.voiceDur,
    ts: Date.now(),
  };

  const avatars = await loadAvatars(ctx);
  const commentId = strField(comment, 'id');
  const commentNick = strField(comment, 'nick');
  let outcome = null;
  await ctx.data.update('posts', (doc) => {
    const post = postMut(doc, id);
    if (!post) return;
    const count = pushComment(post, cloneJson(comment));
    outcome = {
      id,
      nComments: count,
      comment: pubComment(comment, name, avatars),
    };
    return doc;
  });

  if (outcome) {
    queueCommunityPush(ctx, {
      kind: 'comment',
      actor: name,
      owner,
      replyTo: replyUid,
      nick: commentNick,
      text: textForPush,
      postText,
    });
    botOnNewComment(ctx, id, commentId, replyUid, textForPush, name);
    return ctx.ok(outcome);
  }
  throw ApiError.notFound('这条吐槽已被清空');
}

// `GET /api/posts/{id}/comments` — public comment list (no auth needed).
async function listComments(ctx) {
  const me = ctx.auth ? ctx.auth.name : null;
  const id = ctx.params.id;
  const post = postRef(await ctx.data.get('posts'), id);
  if (post === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  const avatars = await loadAvatars(ctx);
  const comments = commentsOf(post).map((comment) => pubComment(comment, me, avatars));
  return ctx.ok({ comments });
}

// `DELETE /api/posts/{id}/comments/{cid}` — only the comment author may delete.
async function deleteComment(ctx) {
  const me = ctx.requireAuth();
  const id = ctx.params.id;
  const cid = ctx.params.cid;
  const post = postRef(await ctx.data.get('posts'), id);
  if (post === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  const comments = commentsOf(post);
  const index = comments.findIndex((comment) => strField(comment, 'id') === cid);
  if (index < 0) {
    throw ApiError.notFound('评论不存在');
  }
  if (strField(comments[index], 'uid') !== me.name) {
    throw ApiError.forbidden('只能删除自己的评论');
  }
  const doomed = cloneJson(comments[index]);

  let remaining = 0;
  await ctx.data.update('posts', (doc) => {
    const target = postMut(doc, id);
    if (!target) return;
    if (isPlainObject(target) && Array.isArray(target.comments)) {
      const list = target.comments;
      const position = list.findIndex((comment) => strField(comment, 'id') === cid);
      if (position >= 0) list.splice(position, 1);
      remaining = list.length;
    }
    return doc;
  });

  const files = [];
  collectMedia(doomed, files);
  await removeFiles(ctx, files);
  return ctx.ok({ ok: true, nComments: remaining });
}

// `DELETE /api/posts/{id}` — only the author may delete; media is cleaned up.
async function deletePost(ctx) {
  const me = ctx.requireAuth();
  const id = ctx.params.id;
  const post = postRef(await ctx.data.get('posts'), id);
  if (post === null) {
    throw ApiError.notFound('这条吐槽已被清空');
  }
  if (strField(post, 'uid') !== me.name) {
    throw ApiError.forbidden('只能删除自己发布的吐槽');
  }

  const files = [];
  collectMedia(post, files);
  for (const comment of commentsOf(post)) {
    collectMedia(comment, files);
  }

  await ctx.data.update('posts', (doc) => {
    if (Array.isArray(doc)) {
      const index = doc.findIndex(
        (item) => isPlainObject(item) && typeof item.id === 'string' && item.id === id,
      );
      if (index >= 0) doc.splice(index, 1);
    }
    return doc;
  });
  await removeFiles(ctx, files);
  return ctx.ok({ ok: true });
}

/* ---------------- reports ---------------- */

// `POST /api/report` — community report for posts, comments, recipes and users.
async function report(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'report', 10, 60_000)) {
    throw ApiError.tooMany('举报太频繁，请稍后再试');
  }
  /* Node reads with `readJsonOrEmpty`: oversize or broken bodies degrade to {}.
     The 32 MB transport guard still applies before the 16 KB route limit. */
  const bytes = await ctx.bodyBytes();
  let body = {};
  if (bytes.length > 0 && bytes.length <= REPORT_BODY_MAX) {
    try {
      body = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      body = {};
    }
  }

  const kind = jsStringOrEmpty(field(body, 'type'));
  const reason = sliceUtf16(jsStringOrEmpty(field(body, 'reason')), 40);
  const detail = sliceUtf16(collapseWs(jsStringOrEmpty(field(body, 'detail'))), 300);
  if (kind !== 'post' && kind !== 'comment' && kind !== 'recipe' && kind !== 'user') {
    throw ApiError.bad('举报类型不正确');
  }
  if (!REPORT_REASONS.includes(reason)) {
    throw ApiError.bad('请选择举报原因');
  }

  const postId = jsStringOrEmpty(field(body, 'postId')).trim();
  const commentId = jsStringOrEmpty(field(body, 'commentId')).trim();
  const recipeId = sliceUtf16(jsStringOrEmpty(field(body, 'recipeId')).trim(), 40);
  const suppliedNick = sliceUtf16(jsStringOrEmpty(field(body, 'targetNick')).trim(), 40);

  let targetUid = null;
  let targetNick = '';
  let targetText = '';
  if (kind === 'post' || kind === 'comment') {
    const post = postRef(await ctx.data.get('posts'), postId);
    if (post === null) {
      throw ApiError.notFound('内容不存在或已被删除');
    }
    let target;
    if (kind === 'post') {
      if (strField(post, 'uid') === me.name) {
        throw ApiError.bad('不能举报自己的内容');
      }
      target = post;
    } else {
      const comment = commentsOf(post).find(
        (item) => strField(item, 'id') === commentId,
      );
      if (!comment) {
        throw ApiError.notFound('评论不存在或已被删除');
      }
      if (strField(comment, 'uid') === me.name) {
        throw ApiError.bad('不能举报自己的评论');
      }
      target = comment;
    }
    const anon = jsTruthy(isPlainObject(target) ? target.anon : undefined);
    targetUid = anon ? null : strField(target, 'uid');
    targetNick = anon ? strField(target, 'nick') : strField(target, 'uid');
    targetText = sliceUtf16(jsStringOrEmpty(field(target, 'text')), 200);
  } else if (kind === 'recipe') {
    const cook = await ctx.data.get('cook');
    const recipes = isPlainObject(cook) && Array.isArray(cook.recipes) ? cook.recipes : [];
    const recipe = recipes.find((item) => strField(item, 'id') === recipeId);
    if (!recipe || !isPlainObject(recipe) || recipe.visibility !== 'public') {
      throw ApiError.notFound('食谱不存在或已取消公开');
    }
    if (strField(recipe, 'uid') === me.name) {
      throw ApiError.bad('不能举报自己的食谱');
    }
    const text = `${jsStringOrEmpty(recipe.name)} ${jsStringOrEmpty(recipe.note)}`;
    targetText = sliceUtf16(text, 200);
    targetUid = strField(recipe, 'uid');
    targetNick = strField(recipe, 'uid');
  } else {
    if (suppliedNick === '') {
      throw ApiError.bad('缺少被举报用户');
    }
    if (suppliedNick === me.name) {
      throw ApiError.bad('不能举报自己');
    }
    const user = await findUser(ctx.data, suppliedNick);
    targetUid = user ? strField(user, 'name') : null;
    targetNick = suppliedNick;
    targetText = '';
  }

  const now = Date.now();
  const reportsDoc = await ctx.data.get('reports');
  const items =
    isPlainObject(reportsDoc) && Array.isArray(reportsDoc.items) ? reportsDoc.items : null;
  const duplicate =
    items !== null &&
    items.some((item) => {
      if (!isPlainObject(item)) return false;
      return (
        strField(item, 'reporter') === me.name &&
        strField(item, 'type') === kind &&
        sameRef(field(item, 'postId'), postId) &&
        sameRef(field(item, 'commentId'), commentId) &&
        sameRef(field(item, 'recipeId'), recipeId) &&
        strField(item, 'targetNick') === targetNick &&
        now - intField(item, 'ts') < 10 * 60_000
      );
    });
  if (duplicate) {
    return ctx.ok({ ok: true, duplicate: true });
  }

  const record = {
    id: newId(),
    type: kind,
    reason,
    detail,
    postId: optString(postId),
    commentId: optString(commentId),
    recipeId: optString(recipeId),
    targetUid,
    targetNick,
    targetText,
    reporter: me.name,
    ts: now,
    status: 'open',
  };
  await ctx.data.update('reports', (doc) => {
    if (!isPlainObject(doc)) doc = { items: [] };
    if (!Array.isArray(doc.items)) doc.items = [];
    doc.items.unshift(record);
    if (doc.items.length > REPORT_MAX) doc.items.length = REPORT_MAX;
    return doc;
  });
  return ctx.ok({ ok: true });
}

/* ---------------- notes ---------------- */

// `GET /api/notes` — the caller's notes, newest update first.
async function listNotes(ctx) {
  const me = ctx.requireAuth();
  const doc = await ctx.data.get('notes');
  const list =
    isPlainObject(doc) && Array.isArray(doc.notes) ? doc.notes.slice() : [];
  const mine = list.filter((note) => strField(note, 'uid') === me.name);
  mine.sort((left, right) => {
    const a = intField(left, 'updated');
    const b = intField(right, 'updated');
    if (b > a) return 1;
    if (b < a) return -1;
    return 0;
  });
  const notes = mine.map((note) => pubNote(note, me.name));
  return ctx.ok({ notes });
}

// `POST /api/notes` — create a note (max 50 per user).
async function createNote(ctx) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'note', 10, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const body = await ctx.jsonBody(NOTE_BODY_MAX, '内容太大了', '参数错误');
  const { title, content } = noteFields(body);
  if (title === '' && content === '') {
    throw ApiError.bad('笔记内容不能为空');
  }

  const doc = await ctx.data.get('notes');
  const mine =
    isPlainObject(doc) && Array.isArray(doc.notes)
      ? doc.notes.filter((note) => strField(note, 'uid') === me.name).length
      : 0;
  if (mine >= NOTE_MAX_PER_USER) {
    throw ApiError.bad(`笔记最多 ${NOTE_MAX_PER_USER} 条，删掉一些再写吧`);
  }

  const now = Date.now();
  const note = {
    id: newId(),
    uid: me.name,
    title,
    content,
    ts: now,
    updated: now,
  };
  await ctx.data.update('notes', (doc) => {
    if (!isPlainObject(doc)) doc = { notes: [] };
    if (!Array.isArray(doc.notes)) doc.notes = [];
    doc.notes.push(cloneJson(note));
    return doc;
  });
  return ctx.ok({ note: pubNote(note, me.name) });
}

// `POST /api/notes/{id}` — update own note.
async function updateNote(ctx) {
  const me = ctx.requireAuth();
  const id = ctx.params.id;
  const existing = noteRef(await ctx.data.get('notes'), id);
  if (existing === null) {
    throw ApiError.notFound('笔记不存在');
  }
  if (strField(existing, 'uid') !== me.name) {
    throw ApiError.forbidden('只能操作自己的笔记');
  }

  if (await ctx.rate.limited(ctx.ip, 'note', 10, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const body = await ctx.jsonBody(NOTE_BODY_MAX, '内容太大了', '参数错误');
  const { title, content } = noteFields(body);
  if (title === '' && content === '') {
    throw ApiError.bad('笔记内容不能为空');
  }

  const now = Date.now();
  let updated = null;
  await ctx.data.update('notes', (doc) => {
    if (!isPlainObject(doc) || !Array.isArray(doc.notes)) return;
    const note = doc.notes.find((item) => strField(item, 'id') === id);
    if (!note) return;
    setField(note, 'title', title);
    setField(note, 'content', content);
    setField(note, 'updated', now);
    updated = cloneJson(note);
    return doc;
  });

  if (updated) {
    return ctx.ok({ note: pubNote(updated, me.name) });
  }
  throw ApiError.notFound('笔记不存在');
}

// `DELETE /api/notes/{id}` — delete own note.
async function deleteNote(ctx) {
  const me = ctx.requireAuth();
  const id = ctx.params.id;
  const existing = noteRef(await ctx.data.get('notes'), id);
  if (existing === null) {
    throw ApiError.notFound('笔记不存在');
  }
  if (strField(existing, 'uid') !== me.name) {
    throw ApiError.forbidden('只能操作自己的笔记');
  }
  await ctx.data.update('notes', (doc) => {
    if (!isPlainObject(doc) || !Array.isArray(doc.notes)) return;
    const index = doc.notes.findIndex((note) => strField(note, 'id') === id);
    if (index >= 0) doc.notes.splice(index, 1);
    return doc;
  });
  return ctx.ok({ ok: true });
}

export default [
  { method: 'GET', path: '/api/posts', handler: listPosts },
  { method: 'POST', path: '/api/posts', handler: createPost },
  { method: 'DELETE', path: '/api/posts/:id', handler: deletePost },
  { method: 'POST', path: '/api/posts/:id/like', handler: likePost },
  { method: 'POST', path: '/api/posts/:id/hug', handler: hugPost },
  { method: 'POST', path: '/api/posts/:id/comment', handler: commentPost },
  { method: 'GET', path: '/api/posts/:id/comments', handler: listComments },
  { method: 'DELETE', path: '/api/posts/:id/comments/:cid', handler: deleteComment },
  { method: 'POST', path: '/api/report', handler: report },
  { method: 'GET', path: '/api/notes', handler: listNotes },
  { method: 'POST', path: '/api/notes', handler: createNote },
  { method: 'POST', path: '/api/notes/:id', handler: updateNote },
  { method: 'DELETE', path: '/api/notes/:id', handler: deleteNote },
];
