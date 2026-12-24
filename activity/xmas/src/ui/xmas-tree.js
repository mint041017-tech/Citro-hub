// <xmas-tree>：把舞台、渲染器、照片、声音、手势和按钮接在一起。界面的样子全由元素上的 data-* 属性决定，样式在 styles/app.css
import { loadCardFonts, setCardColors } from '../photos/card-face.js';
import { Gallery } from '../photos/gallery.js';
import { deleteTrack, loadTrack, saveTrack, toPhoto } from '../photos/storage.js';
import { FLAMES } from '../scene/decor.js';
import { clamp01, smooth } from '../scene/math.js';
import { createParticles } from '../scene/particles.js';
import { PLACES, Renderer } from '../scene/renderer.js';
import { Stage } from '../scene/stage.js';
import { themeOf } from '../scene/themes.js';
import { Sound } from '../sound/sound.js';
import { MESSAGES } from './messages.js';
import { Pointer } from './pointer.js';

const MAX_PIXEL_RATIO = 2;
const MAX_VIDEO = 80 * 1024 * 1024;
/** 点中星星、手势够到照片的范围，占画面高度的比例 */
const STAR_REACH = 0.07;
const HAND_REACH = 0.24;
/** 手离中间多远开始转，最快多快 */
const STEER = { dead: 0.16, speed: 1.8 };
const NOTICE_MS = 2800;
/** 触屏设备少画些光点、少放几个视频、虚化小一点 */
const DETAIL = {
  fine: { density: 1, videos: 6, blur: 34 },
  coarse: { density: 0.55, videos: 3, blur: 20 },
};
/** 切换场景要几秒；还没走完又选了别的，就加快 */
const VEIL_SECONDS = { normal: 1.9, hurried: 0.5 };
const PALETTE_RATE = 3.2;

export class XmasTree extends HTMLElement {
  static observedAttributes = ['data-theme', 'data-palette'];

  #still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  #touch = matchMedia('(pointer: coarse)').matches;
  #detail = DETAIL[this.#touch ? 'coarse' : 'fine'];
  #stage = new Stage(this.#still);
  #sound = new Sound();
  #canvas = null;
  #renderer = null;
  #gallery = null;
  #pointer = null;
  #listeners = null;

  /** 屏幕上的调色板与要变成的调色板 */
  #palette = null;
  #paletteTarget = null;
  /** 背景从 #from 换到 #place，#veil 从 0 走到 1 */
  #place = 0;
  #from = 0;
  #veil = 1;

  #hand = null;
  #gesture = 'none';
  /** 照片是手势拿起来的，松开就放回 */
  #pinching = false;

  #animation = 0;
  #lastTime = 0;
  #noticeTimer = 0;

  get gallery() {
    return this.#gallery;
  }

  attributeChangedCallback() {
    this.#applyTheme();
  }

  async connectedCallback() {
    this.#showCountdown();
    this.#canvas = this.querySelector('[data-tree-canvas]');
    if (!this.#canvas) return;
    const fonts = loadCardFonts().catch(() => {});
    this.#renderer = await Renderer.create(this.#canvas, createParticles(this.#detail.density, FLAMES));
    if (!this.#renderer) {
      this.dataset.fallback = '';
      return;
    }
    if (!this.#palette) this.#applyTheme();
    this.#renderer.setPalette(this.#palette);
    const gallery = new Gallery(this.#stage, this.#renderer, this.#still ? 0 : this.#detail.videos);
    this.#gallery = gallery;
    new ResizeObserver(() => this.#resize()).observe(this.#canvas);
    this.#resize();
    this.#listen();
    this.#start();
    if ('opening' in this.dataset) {
      this.#stage.hold = true;
      this.addEventListener('xmas-opening-end', () => (this.#stage.hold = false), { once: true });
    }
    this.dataset.ready = '';
    if (globalThis.__citroCloudTree) {
      gallery.enqueue(async () => {
        await fonts;
        globalThis.__citroCloudReady?.(this, gallery);
      });
    } else {
      gallery.enqueue(() => fonts.then(() => gallery.restore()));
    }
    try {
      const track = await loadTrack();
      if (track) await this.#sound.setTrack(track);
      this.toggleAttribute('data-track', this.#sound.custom);
    } catch {
      // 存着的音乐读不出来就用八音盒
    }
  }

  disconnectedCallback() {
    this.#stop();
    this.#listeners?.abort();
    this.#hand?.stop();
    this.#sound.stop();
    this.#gallery?.suspend(true);
  }

  #listen() {
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    this.#pointer = new Pointer(this.#canvas, this.#stage, (at) => this.#tap(at), signal);
    this.addEventListener('click', (event) => this.#click(event), { signal });
    addEventListener('keydown', (event) => this.#keydown(event), { signal });
    document.addEventListener('fullscreenchange', () => this.#press('fullscreen', document.fullscreenElement === this), { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.#stop();
        else this.#start();
        this.#sound.suspend(document.hidden);
        this.#gallery.suspend(document.hidden);
      },
      { signal },
    );

    const caption = this.querySelector('[data-caption-input]');
    caption?.addEventListener(
      'input',
      () => {
        const layer = this.#stage.layerOf(this.#stage.focused);
        if (layer !== undefined) this.#gallery.enqueue(() => this.#gallery.setCaption(layer, caption.value));
      },
      { signal },
    );
    caption?.addEventListener('keydown', (event) => event.key === 'Enter' && caption.blur(), { signal });

    for (const input of this.querySelectorAll('[data-upload-input], [data-music-input]'))
      input.addEventListener(
        'change',
        () => {
          const files = [...input.files];
          input.value = '';
          this.#receive(files);
        },
        { signal },
      );
    this.addEventListener(
      'dragover',
      (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        this.dataset.drop = '';
      },
      { signal },
    );
    this.addEventListener(
      'dragleave',
      (event) => {
        if (!(event.relatedTarget instanceof Node && this.contains(event.relatedTarget))) delete this.dataset.drop;
      },
      { signal },
    );
    this.addEventListener(
      'drop',
      (event) => {
        event.preventDefault();
        delete this.dataset.drop;
        this.#receive([...(event.dataTransfer?.files ?? [])]);
      },
      { signal },
    );
  }

  // 每一帧

  #start() {
    if (this.#animation) return;
    this.#lastTime = performance.now();
    this.#animation = requestAnimationFrame(this.#tick);
  }

  #stop() {
    cancelAnimationFrame(this.#animation);
    this.#animation = 0;
  }

  #tick = (time) => {
    const seconds = Math.min((time - this.#lastTime) / 1000, 0.05);
    this.#lastTime = time;
    this.#followHand(time);
    this.#stage.beat(this.#sound.level());
    this.#stage.step(seconds);
    this.#fadePalette(seconds);
    this.#fadeScene(seconds);
    this.#gallery.refresh(time);
    const { width, height } = this.#canvas;
    const frame = this.#stage.frame(width, height, this.#detail.blur * this.#pixelRatio);
    this.#renderer.draw({ ...frame, place: this.#place, from: this.#from, veil: smooth(this.#veil) });
    this.#highlight();
    this.#animation = requestAnimationFrame(this.#tick);
  };

  get #pixelRatio() {
    return Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
  }

  #resize() {
    const { width, height } = this.#canvas.getBoundingClientRect();
    if (width && height) this.#renderer.resize(Math.round(width * this.#pixelRatio), Math.round(height * this.#pixelRatio));
  }

  // 主题与背景

  #applyTheme() {
    const { data, card, css } = themeOf(this.dataset.theme, this.dataset.palette);
    setCardColors(card);
    for (const name of ['--gold', '--sky-a', '--sky-b']) {
      if (css) this.style.setProperty(name, css[name]);
      else this.style.removeProperty(name);
    }
    this.#paletteTarget = data;
    if (!this.#palette) {
      this.#palette = data.slice();
      this.#renderer?.setPalette(this.#palette);
    }
    this.#gallery?.retheme();
  }

  #fadePalette(seconds) {
    const target = this.#paletteTarget;
    if (!target) return;
    const palette = this.#palette;
    const step = 1 - Math.exp(-seconds * PALETTE_RATE);
    let furthest = 0;
    for (let i = 0; i < palette.length; i++) {
      const left = target[i] - palette[i];
      palette[i] += left * step;
      furthest = Math.max(furthest, Math.abs(left));
    }
    if (furthest < 1e-4) {
      palette.set(target);
      this.#paletteTarget = null;
    }
    this.#renderer.setPalette(palette);
  }

  #fadeScene(seconds) {
    const wanted = Math.max(0, PLACES.indexOf(this.dataset.scene));
    const waiting = wanted !== this.#place && this.#renderer.prepare(wanted);
    this.#veil = this.#still ? 1 : Math.min(1, this.#veil + seconds / (waiting ? VEIL_SECONDS.hurried : VEIL_SECONDS.normal));
    if (!waiting || this.#veil < 1) return;
    this.#from = this.#place;
    this.#place = wanted;
    this.#veil = this.#still ? 1 : 0;
  }

  // 指针与键盘

  /** 占宽高的比例换成画布像素 */
  #toPixels([x, y]) {
    return [x * this.#canvas.width, y * this.#canvas.height];
  }

  #onStar(pixels) {
    return this.#stage.hitsStar(...pixels, this.#canvas.height * STAR_REACH);
  }

  /** 指针下的照片抬起来，树也在转，所以每帧都要看 */
  #highlight() {
    if (this.#hand) return;
    const at = this.#pointer.hovering && this.#stage.focused < 0 ? this.#toPixels(this.#pointer.hovering) : null;
    const index = at ? this.#stage.hit(...at) : -1;
    this.#stage.point(index);
    this.toggleAttribute('data-hot', index >= 0 || (at !== null && this.#onStar(at)));
  }

  #tap(at) {
    if (this.#stage.focused >= 0) return this.#putBack();
    if (!at) return;
    const pixels = this.#toPixels(at);
    const index = this.#stage.hit(...pixels);
    if (index >= 0) this.#pickUp(index);
    else if (this.#onStar(pixels)) this.#sparkle();
  }

  #keydown(event) {
    if (!('ready' in this.dataset) || event.target instanceof HTMLInputElement) return;
    if (event.key === 'Escape') this.#putBack();
    else if (event.key === 'h' || event.key === 'H') this.#toggleClean();
    else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      this.#toggleMode();
    } else if (event.key === 'ArrowLeft') this.#stage.nudge(-1.2);
    else if (event.key === 'ArrowRight') this.#stage.nudge(1.2);
  }

  // 按钮

  /** data-action 对应的动作；分享链接、分享文件与祝福语在 runtime.js */
  #actions = {
    mode: () => this.#toggleMode(),
    upload: () => this.querySelector('[data-upload-input]').click(),
    gesture: () => this.#toggleHand(),
    music: () => this.#toggleMusic(),
    effects: () => this.#toggleEffects(),
    track: () => this.querySelector('[data-music-input]').click(),
    'default-track': () => this.#restoreTrack(),
    fullscreen: () => this.#toggleFullscreen(),
    clean: () => this.#toggleClean(),
    lens: () => this.#toggleLens(),
    release: () => this.#putBack(),
    remove: () => this.#takeDown(),
  };

  #click(event) {
    const button = event.target instanceof Element && event.target.closest('[data-action]');
    if (button) this.#actions[button.dataset.action]?.();
  }

  #press(action, on) {
    this.querySelector(`[data-action="${action}"]`)?.setAttribute('aria-pressed', String(on));
  }

  /** keep 为真时一直留着，等下一条提示替换 */
  #notify(text, keep = false) {
    const toast = this.querySelector('[data-toast]');
    if (!toast) return;
    toast.textContent = text;
    this.dataset.notice = '';
    clearTimeout(this.#noticeTimer);
    if (!keep) this.#noticeTimer = setTimeout(() => delete this.dataset.notice, NOTICE_MS);
  }

  /** 12 月里显示离圣诞还有几天 */
  #showCountdown() {
    const label = this.querySelector('[data-countdown]');
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((new Date(now.getFullYear(), 11, 25) - today) / 86400000);
    if (label && days >= 0 && days <= 31) label.textContent = days === 0 ? '圣诞快乐' : `还有 ${days} 天`;
  }

  async #toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await this.requestFullscreen();
    } catch {
      // 浏览器不准全屏就算了
    }
  }

  #toggleClean() {
    const clean = this.toggleAttribute('data-clean');
    this.#press('clean', clean);
    this.querySelector('[popover]:popover-open')?.hidePopover();
    if (clean) this.#notify(this.#touch ? MESSAGES.cleanTouch : MESSAGES.clean);
  }

  #toggleLens() {
    const show = this.dataset.lens === 'off';
    if (show) delete this.dataset.lens;
    else this.dataset.lens = 'off';
    this.#press('lens', show);
  }

  // 树与照片

  #setMode(mode) {
    if (!this.#stage.setMode(mode)) return;
    this.dataset.mode = mode;
    if (mode === 'galaxy') this.#sound.scatter();
    else this.#sound.gather();
  }

  #toggleMode() {
    this.#setMode(this.#stage.mode === 'tree' ? 'galaxy' : 'tree');
  }

  #sparkle() {
    this.#stage.burst();
    this.#sound.sparkle();
  }

  #pickUp(index) {
    const gallery = this.#gallery;
    const kind = gallery.kindAt(index);
    if (!kind) return;
    this.dataset.focus = kind;
    const caption = this.querySelector('[data-caption-input]');
    if (caption) caption.value = gallery.captionAt(index) ?? '';
    gallery.focus(index);
    if (globalThis.__citroCloudTree) {
      const chip = this.querySelector('[data-cloud-author]');
      const author = gallery.authorAt(index);
      if (chip) {
        chip.hidden = !author;
        chip.textContent = author ? `来自 ${author} · 云端共享装饰` : '';
      }
    }
    this.#sound.pick();
    this.#sound.duck(gallery.audible);
  }

  #putBack() {
    if ('focus' in this.dataset) this.#sound.drop();
    this.#pinching = false;
    this.#gallery.release();
    this.querySelector('[data-cloud-author]')?.setAttribute('hidden', '');
    delete this.dataset.focus;
    this.#sound.duck(false);
  }

  #takeDown() {
    const layer = this.#stage.layerOf(this.#stage.focused);
    this.#putBack();
    if (layer === undefined) return;
    if (globalThis.__citroCloudTree && globalThis.__citroCloudRemove) {
      globalThis.__citroCloudRemove(layer);
      return;
    }
    this.#gallery.enqueue(() => this.#gallery.remove(layer));
  }

  /** 收下选中或拖进来的文件：音乐换成背景音乐，照片和视频挂上树 */
  #receive(files) {
    this.#gallery.enqueue(async () => {
      const music = files.filter((file) => file.type.startsWith('audio/')).at(-1);
      if (music) await this.#changeTrack(music);
      const pictures = files.filter((file) => /^(image|video)\//.test(file.type));
      if (pictures.length) await this.#hang(pictures);
    });
  }

  async #hang(files) {
    const gallery = this.#gallery;
    const { room } = gallery;
    if (room <= 0) return this.#notify(MESSAGES.full);
    const fitting = files.filter((file) => !file.type.startsWith('video/') || file.size <= MAX_VIDEO);
    const photos = [];
    for (const file of fitting.slice(0, room)) {
      try {
        photos.push(await toPhoto(file));
      } catch {
        // 读不出来的跳过，全都读不出来时下面会提示
      }
    }
    this.#putBack();
    const hung = photos.length ? await gallery.add(photos) : 0;
    const tooLarge = fitting.length < files.length && MESSAGES.tooLarge;
    if (!hung) return this.#notify(tooLarge || MESSAGES.unreadable);
    const full = fitting.length > room && MESSAGES.full;
    this.#notify([MESSAGES.added(hung), tooLarge || full].filter(Boolean).join('，'));
  }

  // 声音

  async #changeTrack(file) {
    if (!/\.(mp3|m4a|aac|wav)$/i.test(file.name) && !/^audio\/(mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|wave)$/i.test(file.type)) return this.#notify(MESSAGES.musicFormat);
    try {
      await this.#sound.setTrack(file);
    } catch {
      return this.#notify(MESSAGES.musicUnreadable);
    }
    saveTrack(file).catch(() => {});
    this.dataset.track = '';
    await this.#playTrack(MESSAGES.music);
  }

  async #restoreTrack() {
    await this.#sound.clearTrack();
    deleteTrack().catch(() => {});
    delete this.dataset.track;
    await this.#playTrack(MESSAGES.musicDefault);
  }

  async #startMusic() {
    await this.#sound.start();
    this.#sound.duck(this.#gallery.audible);
    this.#press('music', true);
  }

  async #playTrack(message) {
    try {
      await this.#startMusic();
      this.#notify(message);
    } catch {
      this.#press('music', false);
      this.#notify(MESSAGES.musicBlocked);
    }
  }

  async #toggleMusic() {
    if (this.#sound.playing) {
      this.#sound.stop();
      this.#press('music', false);
    } else await this.#startMusic().catch(() => {});
  }

  async #toggleEffects() {
    const on = !this.#sound.effects;
    this.#press('effects', on);
    await this.#sound.setEffects(on).catch(() => {});
  }

  // 手势

  async #toggleHand() {
    if (this.dataset.hand === 'loading') return;
    if (this.#hand) {
      this.#hand.stop();
      this.#hand = null;
      this.#loseHand();
      delete this.dataset.hand;
      this.#press('gesture', false);
      return;
    }
    this.dataset.hand = 'loading';
    this.#notify(MESSAGES.loading, true);
    try {
      const { HandTracker } = await import('@xmas/gesture');
      this.#hand = await HandTracker.start(this.querySelector('[data-hand-video]'));
      this.dataset.hand = 'on';
      this.#press('gesture', true);
      this.#notify(MESSAGES.ready);
    } catch (error) {
      delete this.dataset.hand;
      this.#notify(MESSAGES[error.reason] ?? MESSAGES.model);
    }
  }

  /** 手离开了画面 */
  #loseHand() {
    if (this.#pinching) this.#putBack();
    this.#gesture = 'none';
    this.#stage.steer(null);
    this.#stage.point(-1);
    this.#pointer.leave();
    delete this.dataset.gesture;
  }

  #followHand(time) {
    if (!this.#hand) return;
    const hand = this.#hand.update(time);
    const lens = this.querySelector('[data-hand-lens]');
    if (lens && this.dataset.lens !== 'off') this.#hand.paint(lens);
    if (!hand) return this.#loseHand();

    const holding = this.#stage.focused >= 0;
    const offset = (hand.palm[0] - 0.5) * 2;
    const beyond = (Math.abs(offset) - STEER.dead) / (1 - STEER.dead);
    this.#stage.steer(beyond > 0 && !holding && hand.gesture !== 'pinch' ? Math.sign(offset) * beyond * STEER.speed : null);

    // 指尖在镜头中间六成的范围里移动，就能够到整个画面
    const at = hand.pinch.map((value) => clamp01((value - 0.2) / 0.6));
    const [x, y] = [at[0] * 2 - 1, at[1] * 2 - 1];
    this.#stage.hover(x, -y);
    if (holding) this.#stage.tiltTowards(x, y);
    this.style.setProperty('--hand-x', `${(at[0] * 100).toFixed(2)}%`);
    this.style.setProperty('--hand-y', `${(at[1] * 100).toFixed(2)}%`);

    const pixels = this.#toPixels(at);
    const index = this.#stage.nearest(...pixels, this.#canvas.height * HAND_REACH);
    this.#stage.point(holding ? -1 : index);
    if (hand.gesture === this.#gesture) return;
    this.#gesture = this.dataset.gesture = hand.gesture;
    if (holding) {
      if (this.#pinching) this.#putBack();
    } else if (hand.gesture === 'open') this.#setMode('galaxy');
    else if (hand.gesture === 'fist') this.#setMode('tree');
    else if (hand.gesture === 'pinch') {
      if (index >= 0) {
        this.#pickUp(index);
        this.#pinching = this.#stage.focused >= 0;
      } else if (this.#onStar(pixels)) this.#sparkle();
    }
  }
}
