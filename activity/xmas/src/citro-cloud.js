// Citro 共享圣诞树：把整棵树的拍立得照片换成「全站用户共同上传、云端同步」的照片流。
// 保留上游 xmas 的 WebGL 粒子树、散开聚合、主题、场景、音乐与拍立得画法。

const POLL_MS = 15000;
const MAX_BATCH = 5;
const CAPTION_MAX = 20;
const AUTHOR_MAX = 12;
const KEYS_STORE = 'citro_xmas_edit_keys';
const AUTHOR_STORE = 'citro_xmas_author';

const params = new URLSearchParams(location.search);
const isCitroHost = location.hostname === 'citro.cn' || location.hostname === 'www.citro.cn';
const apiBase = (params.get('apiBase') || (isCitroHost ? location.origin + '/trashapi' : 'https://citro.cn/trashapi')).replace(/\/+$/, '');

const shareUrl = () => {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  return u.toString();
};

function readJsonStore(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch {
    return {};
  }
}

function writeJsonStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function readToken() {
  try {
    const raw = localStorage.getItem('flutter.chimu_auth_token');
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return typeof parsed === 'string' ? parsed : '';
  } catch {
    return '';
  }
}

async function fetchTimeout(url, options = {}, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const headers = { ...(options.headers || {}) };
    const token = readToken();
    if (token) headers['X-Trash-Token'] = token;
    return await fetch(url, { ...options, headers, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function imageUrlOf(path) {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return apiBase + (path.startsWith('/') ? path : '/' + path);
}

/** 压到长边 1080 的 JPEG（白底，避免透明 PNG 变黑底），返回 { blob, dataUrl } */
async function compressForCloud(file) {
  let width = 0, height = 0, source = null, closeSource = () => {};
  if ('createImageBitmap' in window) {
    try {
      source = await createImageBitmap(file);
      width = source.width;
      height = source.height;
      closeSource = () => source.close();
    } catch {}
  }
  if (!source) {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
    width = source.naturalWidth;
    height = source.naturalHeight;
    closeSource = () => {};
  }
  if (!width || !height) {
    closeSource();
    throw new Error('读不出这张照片的尺寸');
  }
  const render = (maxEdge, quality) => {
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  };
  let blob = await render(1080, 0.84);
  if (!blob) { closeSource(); throw new Error('照片压缩失败'); }
  if (blob.size > 1500 * 1024) {
    const smaller = await render(900, 0.7);
    if (smaller && smaller.size < blob.size) blob = smaller;
  }
  closeSource();
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read'));
    reader.readAsDataURL(blob);
  });
  return { blob, dataUrl };
}

const blobToDataUrlCache = new WeakMap();
const mediaBlobUrl = (blob) => {
  let url = blobToDataUrlCache.get(blob);
  if (!url) { url = URL.createObjectURL(blob); blobToDataUrlCache.set(blob, url); }
  return url;
};

export function initCitroCloud() {
  if (!globalThis.__citroCloudTree) return;

  let tree = null;
  let gallery = null;
  let started = false;
  let syncing = false;
  let dirtyAgain = false;
  const mediaCache = new Map(); // cloudId -> { cloudId, kind, blob, caption, author, added, src }
  let bar = null;

  function notify(text, stay = false) {
    if (!tree) return;
    const toast = tree.querySelector('[data-toast]');
    if (!toast) return;
    toast.textContent = text;
    tree.dataset.notice = '';
    clearTimeout(notify._timer);
    if (!stay) notify._timer = setTimeout(() => { delete tree.dataset.notice; }, 3200);
  }

  function updateBar(text, offline = false) {
    if (!bar) return;
    bar.toggleAttribute('data-offline', offline);
    bar.querySelector('span').textContent = text;
  }

  async function syncNow(manual = false) {
    if (!started || !gallery) return false;
    if (syncing) { dirtyAgain = true; return false; }
    syncing = true;
    if (manual) updateBar('正在同步大家的照片…');
    try {
      const res = await fetchTimeout(apiBase + '/api/activity/xmas', { cache: 'no-store' }, 9000);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];

      // 只下载尚未缓存的新照片，旧照片 Blob 直接复用不重画。
      await Promise.all(items.map(async (item) => {
        const cached = mediaCache.get(item.id);
        if (cached && cached.src === item.url) return;
        try {
          const r = await fetchTimeout(imageUrlOf(item.url), { mode: 'cors' }, 15000);
          if (!r.ok) return;
          const blob = await r.blob();
          mediaCache.set(item.id, {
            cloudId: item.id,
            kind: 'photo',
            blob,
            caption: item.caption || item.author || '',
            author: item.author || '热心树友',
            added: item.ts || 0,
            src: item.url,
          });
        } catch (err) {
          console.warn('照片下载失败', item.id, err);
        }
      }));
      for (const id of Array.from(mediaCache.keys())) {
        if (!items.some((it) => it.id === id)) mediaCache.delete(id);
      }

      const list = items
        .map((it) => mediaCache.get(it.id))
        .filter(Boolean)
        .sort((a, b) => a.added - b.added);
      await gallery.queueCloudSync(list);
      updateBar(`云端共享树 · 树上 ${list.length} 张照片`);
      return true;
    } catch (err) {
      console.warn('云端共享树同步失败', err);
      updateBar(manual ? '同步失败，点此重试' : '云端暂时连不上 · 点击重试', true);
      if (manual) notify('同步失败，请检查网络后再点一次');
      return false;
    } finally {
      syncing = false;
      if (dirtyAgain) { dirtyAgain = false; syncNow(false); }
    }
  }

  globalThis.__citroCloudReady = (el, g) => {
    tree = el;
    gallery = g;
    started = true;
    document.querySelector('[data-action="export"]')?.remove();

    const host = document.querySelector('xmas-tree');
    bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'cloud-bar';
    bar.setAttribute('data-ui-stage', '');
    bar.innerHTML = '<i></i><span>正在连接云端共享树…</span>';
    bar.addEventListener('click', async (event) => {
      event.stopPropagation();
      await syncNow(true);
    });
    host?.appendChild(bar);

    syncNow(false).then((ok) => {
      if (!ok && gallery) gallery.enqueue(() => gallery.restore());
    });
    setInterval(() => { if (!document.hidden) syncNow(false); }, POLL_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncNow(false);
    });
  };

  /* ---------------- 上传弹窗 ---------------- */

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.multiple = true;
  fileInput.dataset.cloudFileInput = '';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  const mask = document.createElement('div');
  mask.className = 'cloud-modal-mask';
  mask.innerHTML = `
    <div class="cloud-modal" role="dialog" aria-modal="true" aria-label="挂照片到共享圣诞树">
      <h3>挂照片到共享圣诞树</h3>
      <p class="cm-sub">照片会上传到 Citro 云端，所有打开这棵树的大家都能看到你的装饰。</p>
      <div class="cloud-previews"></div>
      <div class="cloud-field">
        <label for="cm-author">署名昵称（别人点开照片能看到）</label>
        <input id="cm-author" maxlength="${AUTHOR_MAX}" placeholder="给自己起个冬日昵称" autocomplete="off" />
      </div>
      <div class="cloud-field">
        <label for="cm-caption">照片下面的一句话（选填，最多 ${CAPTION_MAX} 字）</label>
        <input id="cm-caption" maxlength="${CAPTION_MAX}" placeholder="圣诞快乐 / 平安喜乐…" autocomplete="off" />
      </div>
      <div class="cm-status" aria-live="polite"></div>
      <div class="cm-actions">
        <button type="button" class="cm-btn" data-cm="cancel">取消</button>
        <button type="button" class="cm-btn primary" data-cm="submit">上传并挂上树</button>
      </div>
    </div>`;
  document.body.appendChild(mask);

  const previews = mask.querySelector('.cloud-previews');
  const authorInput = mask.querySelector('#cm-author');
  const captionInput = mask.querySelector('#cm-caption');
  const statusEl = mask.querySelector('.cm-status');
  const submitBtn = mask.querySelector('[data-cm="submit"]');
  const cancelBtn = mask.querySelector('[data-cm="cancel"]');

  let prepared = []; // [{ blob, dataUrl }]
  let uploading = false;

  function openModal() {
    mask.classList.add('open');
    statusEl.textContent = prepared.length ? '' : '请先选择照片';
  }
  function closeModal() {
    if (uploading) return;
    mask.classList.remove('open');
  }

  cancelBtn.addEventListener('click', closeModal);
  mask.addEventListener('click', (event) => { if (event.target === mask) closeModal(); });

  fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files || []).filter((f) => f.type.startsWith('image/')).slice(0, MAX_BATCH);
    fileInput.value = '';
    if (!files.length) {
      notify('请选择图片文件（JPG / PNG / WebP）');
      return;
    }
    prepared = [];
    previews.innerHTML = '';
    statusEl.textContent = '正在压缩照片…';
    openModal();
    submitBtn.setAttribute('disabled', '');
    for (const file of files) {
      try {
        const item = await compressForCloud(file);
        prepared.push(item);
        const img = document.createElement('img');
        img.src = mediaBlobUrl(item.blob);
        img.alt = '';
        previews.appendChild(img);
      } catch {
        statusEl.textContent = '有照片读不出来，已跳过；请换 JPG / PNG 格式';
      }
    }
    if (!prepared.length) {
      statusEl.textContent = '照片处理失败，请换一张试试';
      submitBtn.setAttribute('disabled', '');
      return;
    }
    statusEl.textContent = `已准备好 ${prepared.length} 张照片，确认后上传到云端`;
    submitBtn.removeAttribute('disabled');
  });

  submitBtn.addEventListener('click', async () => {
    if (uploading || !prepared.length) return;
    uploading = true;
    submitBtn.setAttribute('disabled', '');
    cancelBtn.setAttribute('disabled', '');
    const author = (authorInput.value || '').trim().slice(0, AUTHOR_MAX) || '热心树友';
    const caption = (captionInput.value || '').trim().slice(0, CAPTION_MAX);
    try { localStorage.setItem(AUTHOR_STORE, author); } catch {}
    const keys = readJsonStore(KEYS_STORE);
    let uploadedCount = 0;
    try {
      for (let i = 0; i < prepared.length; i++) {
        statusEl.textContent = `正在上传第 ${i + 1} / ${prepared.length} 张照片…`;
        const res = await fetchTimeout(apiBase + '/api/activity/xmas', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ img: prepared[i].dataUrl, author, caption }),
        });
        let body = {};
        try { body = await res.json(); } catch {}
        if (!res.ok || !body.ok) {
          throw new Error(body.err || body.error || `上传失败 (${res.status})`);
        }
        if (body.item?.id && body.editKey) {
          keys[body.item.id] = body.editKey;
        }
        uploadedCount++;
      }
      const keyList = Object.entries(keys).slice(-100);
      writeJsonStore(KEYS_STORE, Object.fromEntries(keyList));
      uploading = false;
      prepared = [];
      previews.innerHTML = '';
      captionInput.value = '';
      submitBtn.removeAttribute('disabled');
      cancelBtn.removeAttribute('disabled');
      mask.classList.remove('open');
      await syncNow(false);
      notify(uploadedCount > 1 ? `已挂上 ${uploadedCount} 张照片，大家都能看到啦！` : '照片已挂上！大家刷新或稍等片刻就能看到');
    } catch (err) {
      uploading = false;
      submitBtn.removeAttribute('disabled');
      cancelBtn.removeAttribute('disabled');
      statusEl.textContent = (uploadedCount ? `已传上 ${uploadedCount} 张，其余失败：` : '') + (err.message || '网络异常，请再试一次');
      if (uploadedCount) await syncNow(false);
    }
  });

  try {
    authorInput.value = localStorage.getItem(AUTHOR_STORE) || '';
  } catch {}

  /* ---------------- 取下 / 分享拦截 ---------------- */

  globalThis.__citroCloudRemove = async (layer) => {
    if (!gallery) return;
    const info = gallery.infoAtLayer(layer);
    if (!info?.cloudId) {
      gallery.enqueue(() => gallery.remove(layer));
      return;
    }
    const keys = readJsonStore(KEYS_STORE);
    const editKey = keys[info.cloudId];
    if (!editKey) {
      gallery.hideCloudAtLayer(layer);
      notify(`已在这台设备隐藏 ${info.author} 的照片；共享树上仍保留`);
      return;
    }
    try {
      const res = await fetchTimeout(apiBase + '/api/activity/xmas/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: info.cloudId, editKey }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        notify(b.err || '取下失败，请稍后再试');
        return;
      }
      delete keys[info.cloudId];
      writeJsonStore(KEYS_STORE, keys);
      gallery.hideCloudAtLayer(layer);
      notify('已从共享圣诞树取下你的照片');
      syncNow(false);
    } catch {
      notify('网络不佳，取下失败请再试');
    }
  };

  async function copyCommunityLink() {
    const url = shareUrl();
    try {
      await navigator.clipboard.writeText(url);
      notify('链接已复制！大家打开都是同一棵共享圣诞树');
    } catch {
      window.prompt('复制这个链接，打开的就是同一棵共享圣诞树：', url);
    }
  }

  // 捕获阶段拦截：原版上传按钮改为云端上传流程，分享链接改为公共树链接。
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('.cloud-modal-mask, .cloud-bar')) return;
    const upload = event.target.closest('[data-action="upload"]');
    if (upload) {
      event.preventDefault();
      event.stopImmediatePropagation();
      fileInput.click();
      return;
    }
    const share = event.target.closest('[data-action="share"]');
    if (share) {
      event.preventDefault();
      event.stopImmediatePropagation();
      share.closest('[popover]')?.hidePopover();
      copyCommunityLink();
    }
  }, true);
}
