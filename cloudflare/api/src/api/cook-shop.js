// Cooking: cover/step image upload, shopping list and fridge.
// Port of server-rust/src/api/cook.rs: upload_image (151-178),
// save_shopping (244-263), save_fridge (265-284).
// The recipe list/square/recipe handlers live in cook.js.

import { ApiError } from '../core.js';
import { imageName, parseImageDataUrl, putUpload } from '../upload.js';
import {
  cookFridgeClean,
  cookFromDoc,
  cookGet,
  cookJson,
  cookShoppingClean,
  cookToDoc,
  jsStringOrEmpty,
} from './cook.js';

const COOK_IMG_BODY_MAX = 12 * 1024 * 1024;
const COOK_IMG_MAX = 5 * 1024 * 1024;
const COOK_BODY_MAX = 256 * 1024;

/* ------------------------------- helpers ------------------------------- */

// Assign an own enumerable property even for keys like `__proto__`.
function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/* ------------------------------- handlers ------------------------------ */

async function uploadImage(ctx) {
  ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'cookimg', 80, 60_000)) {
    throw ApiError.tooMany('上传太频繁，歇口气再试');
  }
  const payload = await cookJson(ctx, COOK_IMG_BODY_MAX, '图片太大了');
  const raw = jsStringOrEmpty(cookGet(payload, 'img'));
  const bytes = parseImageDataUrl(raw);
  if (!bytes) throw ApiError.bad('图片格式不正确');
  if (bytes.length > COOK_IMG_MAX) throw ApiError.bad('图片过大（超过 5MB）');
  const file = imageName();
  try {
    await putUpload(ctx, 'cookimgs', file, bytes);
  } catch (err) {
    console.error('cook image save failed', err && err.message);
    throw ApiError.internal('图片保存失败，请重试');
  }
  return ctx.ok({ ok: true, url: `/api/img/cook/${file}` });
}

async function saveShopList(ctx, kind) {
  const me = ctx.requireAuth();
  if (await ctx.rate.limited(ctx.ip, 'cook', 60, 60_000)) {
    throw ApiError.tooMany('操作太频繁，稍后再试');
  }
  const payload = await cookJson(ctx, COOK_BODY_MAX, '内容太大了');
  const raw = cookGet(payload, kind);
  const items = kind === 'shopping' ? cookShoppingClean(raw) : cookFridgeClean(raw);

  await ctx.data.update('cook', (current) => {
    const cook = cookFromDoc(current);
    setOwn(cook[kind], me.name, items);
    return cookToDoc(cook);
  });
  return ctx.ok({ ok: true, [kind]: items });
}

async function saveShopping(ctx) {
  return saveShopList(ctx, 'shopping');
}

async function saveFridge(ctx) {
  return saveShopList(ctx, 'fridge');
}

export default [
  { method: 'POST', path: '/api/cook/img', handler: uploadImage },
  { method: 'POST', path: '/api/cook/shopping', handler: saveShopping },
  { method: 'POST', path: '/api/cook/fridge', handler: saveFridge },
];
