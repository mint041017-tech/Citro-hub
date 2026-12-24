// 照片、视频与音乐存在浏览器的 IndexedDB 里。库名由 runtime.js 定：自己的树和收到的每份礼物各一个库
const VERSION = 2;
const PHOTOS = 'photos';
const MUSIC = 'music';
const TRACK = 'track';
const MAX_EDGE = 1600;

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(globalThis.__xmasShelf, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(MUSIC)) db.createObjectStore(MUSIC);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(store, mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const request = action(db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** 按挂上去的先后。收到的礼物要等 runtime.js 存好再读 */
export async function loadPhotos() {
  await globalThis.__xmasGiftReady;
  const photos = await run(PHOTOS, 'readonly', (store) => store.getAll());
  return photos.map((photo) => ({ ...photo, kind: photo.kind ?? 'photo' })).sort((a, b) => a.added - b.added);
}
export const savePhoto = (photo) => run(PHOTOS, 'readwrite', (store) => store.put(photo));
export const deletePhoto = (id) => run(PHOTOS, 'readwrite', (store) => store.delete(id));

export async function loadTrack() {
  await globalThis.__xmasGiftReady;
  return run(MUSIC, 'readonly', (store) => store.get(TRACK));
}
export const saveTrack = (file) => run(MUSIC, 'readwrite', (store) => store.put(file, TRACK));
export const deleteTrack = () => run(MUSIC, 'readwrite', (store) => store.delete(TRACK));

/** 照片压到长边 1600，省空间也省显存 */
async function shrink(file) {
  const image = await createImageBitmap(file);
  const zoom = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * zoom), height: Math.round(image.height * zoom) });
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('照片压缩失败');
  return blob;
}

const dateOf = (time) => {
  const date = new Date(time);
  const two = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}.${two(date.getMonth() + 1)}.${two(date.getDate())}`;
};

/** 把用户选的文件变成一条照片记录，默认写上拍摄日期 */
export async function toPhoto(file) {
  const kind = file.type.startsWith('video/') ? 'video' : 'photo';
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    kind,
    blob: kind === 'video' ? file : await shrink(file),
    caption: dateOf(file.lastModified || Date.now()),
    added: Date.now(),
  };
}
