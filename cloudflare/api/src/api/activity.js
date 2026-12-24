// Christmas shared tree activity (圣诞共享圣诞树): community photo ornaments
// stored in D1 metadata doc + R2 images so every visitor decorates one shared tree.

import { ApiError, nowMs } from '../core.js';
import { parseImageDataUrl, putUpload, serveImage } from '../upload.js';

const DOC_NAME = 'activity-xmas';
const IMAGE_DIR = 'xmasimgs';
const ON_TREE = 30; // xmas scene MAX_CARDS
const MAX_STORED = 200;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_JSON_BODY = 6 * 1024 * 1024;
const CAPTION_LIMIT = 20;
const AUTHOR_LIMIT = 12;
const UPLOAD_RATE_MAX = 20;
const UPLOAD_RATE_WINDOW_MS = 600_000;

function cleanText(raw, maxChars) {
  if (typeof raw !== 'string') return '';
  const filtered = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return [...filtered].slice(0, maxChars).join('').trim();
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function itemsOf(doc) {
  return doc && Array.isArray(doc.items) ? doc.items : [];
}

function publicItem(item) {
  const file = typeof item.file === 'string' ? item.file : '';
  return {
    id: typeof item.id === 'string' ? item.id : '',
    url: `/api/activity/xmas/img/${file}`,
    caption: typeof item.caption === 'string' ? item.caption : '',
    author: typeof item.author === 'string' && item.author ? item.author : '热心树友',
    ts: Number.isFinite(item.ts) ? item.ts : 0,
  };
}

async function list(ctx) {
  const doc = await ctx.data.get(DOC_NAME);
  const items = itemsOf(doc);
  const sorted = [...items].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const publicItems = sorted.slice(0, ON_TREE).map(publicItem);
  return ctx.ok({
    ok: true,
    items: publicItems,
    total: Number.isFinite(doc?.totalUploads) ? doc.totalUploads : items.length,
    onTree: publicItems.length,
    maxOnTree: ON_TREE,
    serverTime: nowMs(),
  });
}

async function upload(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'xmas-upload', UPLOAD_RATE_MAX, UPLOAD_RATE_WINDOW_MS)) {
    throw ApiError.tooMany('挂照片太频繁啦，歇口气再试');
  }
  const rawBytes = await ctx.bodyBytes();
  if (rawBytes.byteLength > MAX_JSON_BODY) throw ApiError.tooLarge('内容太大了');
  let payload = {};
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
  } catch {
    payload = {};
  }

  const bytes = parseImageDataUrl(payload.img);
  if (!bytes) throw ApiError.bad('图片格式不正确');
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw ApiError.bad('照片太大了，请压缩后再试');

  const loginName = ctx.auth && typeof ctx.auth.name === 'string' ? cleanText(ctx.auth.name, AUTHOR_LIMIT) : '';
  const customAuthor = cleanText(payload.author, AUTHOR_LIMIT);
  const author = loginName || customAuthor || '热心树友';
  const caption = cleanText(payload.caption, CAPTION_LIMIT);
  const editKey = randomHex(24);
  const editHash = await sha256Hex(editKey);
  const file = `${randomHex(12)}.jpg`;
  const item = {
    id: randomHex(12),
    file,
    caption,
    author,
    ownerName: loginName,
    ts: nowMs(),
    editHash,
  };

  await putUpload(ctx, IMAGE_DIR, file, bytes);
  let evicted = [];
  let nextDoc;
  try {
    nextDoc = await ctx.data.update(DOC_NAME, (current) => {
      const cur = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
      const arr = Array.isArray(cur.items) ? [...cur.items] : [];
      arr.push(item);
      const dropped = [];
      while (arr.length > MAX_STORED) dropped.push(arr.shift());
      evicted = dropped.map((it) => it.file).filter((f) => typeof f === 'string');
      return {
        items: arr,
        totalUploads: (Number.isFinite(cur.totalUploads) ? cur.totalUploads : arr.length - 1) + 1,
      };
    });
  } catch (err) {
    try {
      await ctx.env.FILES.delete(`uploads/${IMAGE_DIR}/${file}`);
    } catch {}
    throw err;
  }

  await Promise.allSettled(
    evicted.map((old) => ctx.env.FILES.delete(`uploads/${IMAGE_DIR}/${old}`)),
  );
  return ctx.ok({
    ok: true,
    item: publicItem(item),
    editKey,
    total: nextDoc?.totalUploads || 1,
  });
}

async function remove(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'xmas-delete', 30, 60_000)) {
    throw ApiError.tooMany('操作太频繁，请稍后再试');
  }
  let payload = {};
  try {
    const parsed = JSON.parse(new TextDecoder().decode(await ctx.bodyBytes()));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
  } catch {
    payload = {};
  }
  const id = typeof payload.id === 'string' ? payload.id : '';
  const editKey = typeof payload.editKey === 'string' ? payload.editKey : '';
  if (!id) throw ApiError.bad('缺少照片编号');

  const doc = await ctx.data.get(DOC_NAME);
  const items = itemsOf(doc);
  const target = items.find((it) => it && it.id === id);
  if (!target) throw ApiError.not_found('这张装饰已经不在树上了');
  const editHash = editKey ? await sha256Hex(editKey) : '';
  const hashOk = editHash !== '' && editHash === target.editHash;
  const loginName = ctx.auth && typeof ctx.auth.name === 'string' ? ctx.auth.name : '';
  const accountOk = loginName !== '' && loginName === target.ownerName;
  if (!hashOk && !accountOk) throw ApiError.forbidden('只能取下你自己挂的照片哦');

  let removedFile = '';
  await ctx.data.update(DOC_NAME, (current) => {
    const cur = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
    const arr = Array.isArray(cur.items) ? [...cur.items] : [];
    const idx = arr.findIndex((it) => it && it.id === id);
    if (idx >= 0) {
      removedFile = typeof arr[idx].file === 'string' ? arr[idx].file : '';
      arr.splice(idx, 1);
    }
    return { ...cur, items: arr };
  });

  if (!removedFile) throw ApiError.not_found('这张装饰已经不在树上了');
  try {
    await ctx.env.FILES.delete(`uploads/${IMAGE_DIR}/${removedFile}`);
  } catch {}
  return ctx.ok({ ok: true });
}

async function image(ctx) {
  return serveImage(ctx, IMAGE_DIR, ctx.params.file);
}

export default [
  { method: 'GET', path: '/api/activity/xmas', handler: list },
  { method: 'POST', path: '/api/activity/xmas', handler: upload },
  { method: 'POST', path: '/api/activity/xmas/delete', handler: remove },
  { method: 'GET', path: '/api/activity/xmas/img/:file', handler: image },
];
