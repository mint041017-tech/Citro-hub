// 礼物的分享与读取。由 scripts/build.mjs 内联进页面末尾，先于树的脚本运行
(() => {
  const PHOTOS = 'photos';
  const MUSIC = 'music';
  const TRACK = 'track';
  const GIFT = 'xmas-gift';
  const SETTINGS = 'xmas-gift-settings';
  const GREETING = 'xmas-greeting';
  const GREETING_LIMIT = 30;
  const THEME = 'xmas-theme';
  const PALETTE = 'xmas-palette';
  const SCENE = 'xmas-scene';
  const CAMERA_COLOR = 'xmas-camera-color';
  const RUNTIME = '<script id="xmas-gift-runtime">';
  const SHARE_LIMIT = 30 * 1024 * 1024;
  const online = location.protocol === 'https:' || location.protocol === 'http:';
  // 本地单文件：页面脚本还没跑，这时的 DOM 就是原始文件，分享文件时以它为底
  // 只有页头那句脚本给 <html> 加了 data-js，要去掉，否则对方在不跑脚本的预览里看不到提示
  // 网页版拆开加载，分享文件时改取完整的单文件 /offline.html
  const source = online ? null : '<!DOCTYPE html>' + document.documentElement.outerHTML.replace(/^<html[^>]*>/, (tag) => tag.replace(' data-js=""', ''));
  const offline = async () => {
    const response = await fetch('./offline.html');
    if (!response.ok) throw new Error('单文件取不到 ' + response.status);
    return response.text();
  };

  // 自己的树和收到的每份礼物各存一处，打开谁的链接都不会动到别的树。树的脚本按 __xmasShelf 找数据库
  const enclosed = document.getElementById(GIFT);
  const embedded = enclosed && JSON.parse(enclosed.textContent);
  let giftId = null;
  const useShelf = (id) => {
    giftId = id;
    globalThis.__xmasShelf = id ? 'xmas-gift-' + id : 'xmas-tree';
  };
  useShelf(embedded ? embedded.id : online ? new URLSearchParams(location.search).get('g') : null);

  const open = () =>
    new Promise((ok, fail) => {
      const request = indexedDB.open(globalThis.__xmasShelf, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(MUSIC)) db.createObjectStore(MUSIC);
      };
      request.onsuccess = () => ok(request.result);
      request.onerror = () => fail(request.error);
    });
  const read = (db, store, pick) =>
    new Promise((ok, fail) => {
      const request = pick(db.transaction(store, 'readonly').objectStore(store));
      request.onsuccess = () => ok(request.result);
      request.onerror = () => fail(request.error);
    });
  const encode = (blob) =>
    new Promise((ok, fail) => {
      const reader = new FileReader();
      reader.onload = () => ok({ type: blob.type, data: reader.result.slice(reader.result.indexOf(',') + 1) });
      reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(blob);
    });
  const decode = async ({ type, data }) => {
    const bytes = await (await fetch('data:application/octet-stream;base64,' + data)).arrayBuffer();
    return new Blob([bytes], { type });
  };

  /** 摄像头颜色是这台设备的偏好，其余都跟着各自的树走 */
  const scoped = (key) => (giftId && key !== CAMERA_COLOR ? key + ':' + giftId : key);
  const recall = (key) => {
    try {
      return localStorage.getItem(scoped(key));
    } catch {
      return null;
    }
  };
  const remember = (key, value) => {
    try {
      localStorage.setItem(scoped(key), value);
    } catch {}
  };
  /** 祝福语只留一行纯文字，与 lib/gift.js 的校验一致 */
  const tidy = (text) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, GREETING_LIMIT) : '');

  let timer = 0;
  const note = (text, stay = false) => {
    const tree = document.querySelector('xmas-tree');
    const toast = tree?.querySelector('[data-toast]');
    if (!toast) return;
    toast.textContent = text;
    tree.dataset.notice = '';
    clearTimeout(timer);
    if (!stay) timer = setTimeout(() => delete tree.dataset.notice, 2800);
  };

  /** 礼物来自文件里内嵌的一份，或者链接上的 ?g= 编号 */
  async function incoming() {
    if (embedded || !giftId) return embedded;
    const response = await fetch('/api/share/' + encodeURIComponent(giftId));
    if (response.status === 404) {
      note('这份礼物已经过期了');
      return null;
    }
    if (!response.ok) throw new Error('礼物读取失败 ' + response.status);
    return response.json();
  }

  // 第一次打开一份礼物时，先把照片、音乐和祝福语放进这台浏览器，树再去读；之后的改动归对方自己
  // 只还原送礼人的音乐开关，散成星河之类的状态不同步，每个人第一次打开都看默认的出场
  // 送礼人的设置记在本地，再打开同一份礼物不用重新下载也能还原
  const settled = (gift) => {
    const settings = gift.settings ? { music: gift.settings.music === true } : null;
    remember(SETTINGS, JSON.stringify(settings));
    return settings;
  };
  /** 把一份礼物整个放进当前这处存储 */
  async function stow(gift) {
    const photos = await Promise.all(gift.items.map(async (item) => ({ ...item, blob: await decode(item.blob) })));
    const music = gift.track && (await decode(gift.track));
    const db = await open();
    try {
      const tx = db.transaction([PHOTOS, MUSIC], 'readwrite');
      const shelf = tx.objectStore(PHOTOS);
      shelf.clear();
      for (const photo of photos) shelf.put(photo);
      if (music) tx.objectStore(MUSIC).put(music, TRACK);
      else tx.objectStore(MUSIC).delete(TRACK);
      await new Promise((ok, fail) => {
        tx.oncomplete = ok;
        tx.onerror = tx.onabort = () => fail(tx.error);
      });
    } finally {
      db.close();
    }
    remember(GREETING, tidy(gift.greeting));
    remember(THEME, gift.theme ?? '');
    remember(PALETTE, gift.palette ?? '');
    remember(SCENE, gift.scene ?? '');
    remember(GIFT, gift.id);
    return settled(gift);
  }
  const ready = (async () => {
    if (giftId && recall(GIFT) === giftId) return JSON.parse(recall(SETTINGS) ?? 'null');
    const gift = await incoming();
    return gift && stow(gift);
  })().catch((error) => {
    console.error('礼物没能挂上树', error);
    note('礼物没能打开，刷新再试一次');
    return null;
  });
  globalThis.__xmasGiftReady = ready;

  const tree = document.querySelector('xmas-tree');
  const button = (action) => tree?.querySelector('[data-action="' + action + '"]');
  const pressed = (action) => button(action)?.getAttribute('aria-pressed') === 'true';
  const treeReady = () =>
    new Promise((ok) => {
      if (!tree) return;
      const check = () => 'ready' in tree.dataset && (watch.disconnect(), ok());
      const watch = new MutationObserver(check);
      watch.observe(tree, { attributes: true, attributeFilter: ['data-ready'] });
      check();
    });

  /** 送礼人开着音乐就为对方放上。浏览器不许网页自己出声，等对方第一次点屏幕时再放 */
  async function restore(settings) {
    await treeReady();
    if (!settings.music || pressed('music')) return;
    note('点一下屏幕播放音乐', true);
    const events = ['pointerup', 'keydown'];
    const play = (event) => {
      for (const type of events) removeEventListener(type, play, true);
      delete tree.dataset.notice;
      // 对方点的正好是音乐相关的按钮，就照对方的意思来
      if (event.target instanceof Element && event.target.closest('[data-action="music"], [data-action="track"], [data-action="default-track"]')) return;
      if (!pressed('music')) button('music')?.click();
    };
    for (const type of events) addEventListener(type, play, true);
  }
  ready.then((settings) => settings && restore(settings));

  // 祝福语：显示在标题下面，从「更多」里打开底部的输入框来写，边写边显示
  const greeting = tree?.querySelector('[data-greeting]');
  const greetingInput = tree?.querySelector('[data-greeting-input]');
  const showGreeting = (text) => {
    if (!greeting) return;
    greeting.textContent = text;
    greeting.hidden = !text;
  };
  ready.then(() => showGreeting(tidy(recall(GREETING))));
  const writing = (open) => {
    if (!tree || !greetingInput) return;
    tree.toggleAttribute('data-writing', open);
    if (!open) return greetingInput.blur();
    tree.querySelector('[popover]:popover-open')?.hidePopover();
    greetingInput.value = tidy(recall(GREETING));
    greetingInput.focus();
  };
  greetingInput?.addEventListener('input', () => {
    const text = tidy(greetingInput.value);
    remember(GREETING, text);
    // 正在写的字直接出现，不再等出场动画
    if (greeting) greeting.dataset.live = '';
    showGreeting(text);
  });
  greetingInput?.addEventListener('keydown', (event) => (event.key === 'Enter' || event.key === 'Escape') && writing(false));

  // 主题：五套预设或自定义。自定义只挑树、灯光、点缀、天空四个主色，整套配色由树的脚本推出来
  // 选择记在本地，打开礼物时换成送礼人的那套；树和界面按 data-theme 与 data-palette 换色
  const HEX = /^#[0-9a-f]{6}$/i;
  const picks = [...(tree?.querySelectorAll('[data-theme-pick]') ?? [])];
  const tones = [...(tree?.querySelectorAll('[data-tone]') ?? [])];
  const custom = picks.find((pick) => pick.dataset.themePick === 'custom');
  const themes = picks.map((pick) => pick.dataset.themePick);
  const validPalette = (text) => {
    const colors = String(text ?? '').split(',');
    return colors.length === tones.length && colors.every((color) => HEX.test(color)) ? colors.join(',') : null;
  };
  const keysOf = (id) => picks.find((pick) => pick.dataset.themePick === id)?.dataset.keys;
  const useTheme = (saved, palette) => {
    if (!tree || !themes.length) return;
    // 换掉的旧主题：以前选过或分享过的跟着换成新的
    const id = { champagne: 'blossom', pine: 'polar' }[saved] ?? saved;
    let theme = themes.includes(id) ? id : themes[0];
    const colors = theme === 'custom' ? validPalette(palette) : null;
    if (theme === 'custom' && !colors) theme = themes[0];
    tree.dataset.theme = theme;
    if (colors) tree.dataset.palette = colors;
    else delete tree.dataset.palette;
    for (const pick of picks) pick.setAttribute('aria-pressed', String(pick.dataset.themePick === theme));
    // 取色器只在选中自定义时展开，上次自定义过就接着改，没有就从眼前这套开始
    const shown = (colors ?? keysOf(theme) ?? '').split(',');
    tones.forEach((tone, index) => shown[index] && (tone.value = shown[index]));
    const swatch = validPalette(recall(PALETTE)) ?? colors;
    if (custom && swatch) swatch.split(',').forEach((color, index) => custom.style.setProperty('--c' + index, color));
  };
  const savedTheme = () => useTheme(recall(THEME), recall(PALETTE));
  savedTheme();
  ready.then(savedTheme);
  const choose = (id, palette) => {
    remember(THEME, id);
    if (palette) remember(PALETTE, palette);
    useTheme(id, palette);
  };
  for (const pick of picks)
    pick.addEventListener('click', () => {
      const id = pick.dataset.themePick;
      if (id !== 'custom') return choose(id);
      choose('custom', validPalette(recall(PALETTE)) ?? keysOf(tree.dataset.theme) ?? keysOf(themes[0]));
    });
  for (const tone of tones) tone.addEventListener('input', () => choose('custom', tones.map((t) => t.value).join(',')));

  // 背景场景：与主题一样记在本地、随礼物带过去。画法在 src/scenes.glsl
  const places = [...(tree?.querySelectorAll('[data-scene-pick]') ?? [])];
  const useScene = (id) => {
    if (!places.length) return;
    const chosen = places.find((place) => place.dataset.scenePick === id) ?? places[0];
    tree.dataset.scene = chosen.dataset.scenePick;
    for (const place of places) place.setAttribute('aria-pressed', String(place === chosen));
  };
  const savedScene = () => useScene(recall(SCENE));
  savedScene();
  ready.then(savedScene);
  for (const place of places)
    place.addEventListener('click', () => {
      remember(SCENE, place.dataset.scenePick);
      savedScene();
    });

  // 调主题时只留配色面板，其他界面藏起来；点完成或按 Esc 回去。面板开关都会触发 toggle，状态只在这里同步
  const panel = tree?.querySelector('.theme-panel');
  const theming = (on) => {
    if (!panel || panel.matches(':popover-open') === on) return;
    if (on) tree.querySelector('#xmas-settings:popover-open')?.hidePopover();
    on ? panel.showPopover() : panel.hidePopover();
  };
  panel?.addEventListener('toggle', (event) => tree.toggleAttribute('data-theming', event.newState === 'open'));
  tree?.querySelector('[data-theme-open]')?.addEventListener('click', () => theming(true));
  panel?.querySelector('[data-theme-done]')?.addEventListener('click', () => theming(false));
  document.addEventListener('keydown', (event) => event.key === 'Escape' && theming(false));

  // 摄像头画面默认黑白，小窗右下角的圆点切换彩色；只是显示效果，识别始终用原始画面。选择记在本地，不随礼物分享
  const cameraColor = tree?.querySelector('[data-lens-color]');
  const useCameraColor = (on) => {
    tree.toggleAttribute('data-camera-color', on);
    cameraColor.setAttribute('aria-pressed', String(on));
  };
  if (cameraColor) {
    useCameraColor(recall(CAMERA_COLOR) === '1');
    cameraColor.addEventListener('click', () => {
      const on = !tree.hasAttribute('data-camera-color');
      remember(CAMERA_COLOR, on ? '1' : '');
      useCameraColor(on);
    });
  }

  // 片头：标题和祝福语先在画面中间写出来，树聚好后停在微光里等着；写完稍停，文字滑回原位，树同时点亮
  // 点一下屏幕或按键直接跳过；减弱动效时不放片头，树画不出来时立刻结束
  const intro = tree?.querySelector('.intro');
  if (intro && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    const GATHER = 1200;
    const HOLD = { greeting: 900, title: 200 };
    const GLIDE = 1100;
    const skips = ['pointerdown', 'keydown'];
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const writes = () => intro.getAnimations({ subtree: true }).filter((animation) => animation.animationName === 'write');
    let ended = false;
    const end = (glide) => {
      if (ended) return;
      ended = true;
      for (const type of skips) removeEventListener(type, skip, true);
      for (const animation of writes()) animation.finish();
      const first = intro.getBoundingClientRect();
      delete tree.dataset.opening;
      tree.dispatchEvent(new Event('xmas-opening-end'));
      if (!glide) return;
      const last = intro.getBoundingClientRect();
      const from = `translate(${first.left - last.left}px, ${first.top - last.top}px) scale(${first.width / last.width})`;
      intro.animate([{ transformOrigin: '0 0', transform: from }, { transformOrigin: '0 0', transform: 'none' }], {
        duration: GLIDE,
        easing: 'cubic-bezier(.65, 0, .25, 1)',
      });
    };
    const skip = () => end(true);
    tree.dataset.opening = '';
    for (const type of skips) addEventListener(type, skip, true);
    new MutationObserver((_, watch) => 'fallback' in tree.dataset && (watch.disconnect(), end(false))).observe(tree, {
      attributes: true,
      attributeFilter: ['data-fallback'],
    });
    ready
      .then(() => Promise.all([treeReady().then(() => sleep(GATHER)), ...writes().map((animation) => animation.finished)]))
      .then(() => sleep(greeting && !greeting.hidden ? HOLD.greeting : HOLD.title))
      .then(() => end(true), () => end(true));
  }

  /** 把树上的照片、视频、字、音乐、祝福语、主题和音乐开关打包成礼物；什么都没有返回 null */
  async function pack() {
    await globalThis.__xmasGiftReady;
    const db = await open();
    let photos, music;
    try {
      [photos, music] = await Promise.all([read(db, PHOTOS, (s) => s.getAll()), read(db, MUSIC, (s) => s.get(TRACK))]);
    } finally {
      db.close();
    }
    const greeting = tidy(recall(GREETING));
    if (!photos.length && !music && !greeting) return null;
    const items = await Promise.all(
      photos.map(async ({ id, kind, caption, added, blob }) => ({ id, kind: kind ?? 'photo', caption, added, blob: await encode(blob) })),
    );
    return { items, track: music ? await encode(music) : null, greeting, theme: tree?.dataset.theme, palette: tree?.dataset.palette, scene: tree?.dataset.scene, settings: { music: pressed('music') } };
  }

  /** 照片重新压到长边 1280。只在超过上传上限时用，视频和音乐不动 */
  async function shrink(item) {
    if (item.kind !== 'photo') return item;
    const image = await createImageBitmap(await decode(item.blob));
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.8));
    return blob ? { ...item, blob: await encode(blob) } : item;
  }

  async function exportFile() {
    note('正在打包这棵树', true);
    const gift = await pack();
    if (!gift) return note('先挂上照片或写一句祝福再分享');
    gift.id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const json = JSON.stringify(gift).replace(/</g, '\\u003c');
    const base = (source ?? (await offline())).replace(/<script type="application\/json" id="xmas-gift">[^<]*<\/script>/, '');
    const at = base.indexOf(RUNTIME);
    const html = base.slice(0, at) + '<script type="application/json" id="' + GIFT + '">' + json + '<\/script>' + base.slice(at);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'merry-christmas-' + new Date().getFullYear() + '-礼物.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    note('文件已生成，发给对方直接打开就能看到');
  }

  /** 在收到的礼物上改完再分享：改动搬去新链接，原来的链接下次打开仍是对方送的样子。没搬成就留在原处，链接照样能用 */
  async function moveTo(gift) {
    const from = giftId;
    try {
      useShelf(gift.id);
      await stow(gift);
    } catch (error) {
      console.error('改动没能搬到新链接', error);
      return useShelf(from);
    }
    history.replaceState(null, '', '/?g=' + gift.id);
    useShelf(from);
    remember(GIFT, '');
    useShelf(gift.id);
  }

  async function shareLink() {
    note('正在上传这棵树', true);
    const gift = await pack();
    if (!gift) return note('先挂上照片或写一句祝福再分享');
    let body = JSON.stringify(gift);
    if (body.length > SHARE_LIMIT) {
      // 逐张压，手机上同时解开几十张会爆内存
      for (const [index, item] of gift.items.entries()) gift.items[index] = await shrink(item);
      body = JSON.stringify(gift);
    }
    if (body.length > SHARE_LIMIT) return note('照片和视频太大了，去掉几个再分享');
    const response = await fetch('/api/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (response.status === 413) return note('照片和视频太大了，去掉几个再分享');
    if (response.status === 429) return note('分享得太频繁了，过一分钟再试');
    if (!response.ok) throw new Error('上传失败 ' + response.status);
    const { id } = await response.json();
    const url = location.origin + '/?g=' + id;
    try {
      await navigator.clipboard.writeText(url);
      note('链接已复制，30 天内有效，发给对方就能看到');
    } catch {
      // 上传太久，浏览器不再允许静默写剪贴板；微信里也常常没有剪贴板权限，交给对方手动复制
      note('链接 30 天内有效', false);
      prompt('复制这个链接发给对方', url);
    }
    if (giftId && !embedded) await moveTo({ ...gift, id });
  }

  let busy = false;
  const run = (task) => async () => {
    if (busy) return;
    busy = true;
    try {
      await task();
    } catch (error) {
      console.error(error);
      note('没成功，再试一次');
    } finally {
      busy = false;
    }
  };
  const actions = { export: run(exportFile), share: run(shareLink), greeting: () => writing(true), 'greeting-done': () => writing(false) };

  // 本地双击打开时没有服务器，收起分享链接
  if (!online) document.querySelector('[data-action="share"]')?.remove();

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element && event.target.closest('[data-action="export"], [data-action="share"], [data-action="greeting"], [data-action="greeting-done"]');
    if (button) actions[button.dataset.action]();
  });
})();
