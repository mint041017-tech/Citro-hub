// 挂在树上的视频：控制同时播几个、谁出声，把新的一帧交出去画到相纸上
const FRAME_RATE = 30;

export class Videos {
  #videos = new Map();
  /** 树上最多同时播几个，拿起来的那个不算 */
  #limit;
  #focused = null;
  #suspended = false;

  constructor(limit) {
    this.#limit = limit;
  }

  /** 拿起来的是不是视频，是的话它在出声 */
  get audible() {
    return this.#focused !== null && this.#videos.has(this.#focused);
  }

  get(layer) {
    return this.#videos.get(layer)?.video;
  }

  async add(layer, blob, caption) {
    const video = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto', src: URL.createObjectURL(blob) });
    try {
      await new Promise((resolve, reject) => {
        video.addEventListener('loadeddata', resolve, { once: true });
        video.addEventListener('error', () => reject(new Error('视频读不出来')), { once: true });
      });
    } catch (error) {
      URL.revokeObjectURL(video.src);
      throw error;
    }
    this.#videos.set(layer, { video, caption, shown: video.currentTime, painted: 0 });
    this.#schedule();
  }

  remove(layer) {
    const entry = this.#videos.get(layer);
    if (!entry) return;
    entry.video.pause();
    URL.revokeObjectURL(entry.video.src);
    entry.video.removeAttribute('src');
    entry.video.load();
    this.#videos.delete(layer);
    if (this.#focused === layer) this.#focused = null;
    this.#schedule();
  }

  clear() {
    for (const layer of [...this.#videos.keys()]) this.remove(layer);
  }

  focus(layer) {
    this.#focused = layer;
    this.#videos.forEach((entry, key) => (entry.video.muted = key !== layer));
    this.#schedule();
  }

  suspend(suspended) {
    this.#suspended = suspended;
    this.#schedule();
  }

  caption(layer, text) {
    const entry = this.#videos.get(layer);
    if (entry) entry.caption = text;
  }

  /** 每帧调用。budget 是这一帧最多重画几个，拿起来的那个总是重画 */
  refresh(time, budget, paint) {
    for (const [layer, entry] of this.#videos) {
      const { video } = entry;
      if (video.currentTime === entry.shown) continue;
      if (layer !== this.#focused) {
        if (budget <= 0 || time - entry.painted < 1000 / FRAME_RATE) continue;
        budget--;
      }
      entry.shown = video.currentTime;
      entry.painted = time;
      paint(layer, video, entry.caption);
    }
  }

  #schedule() {
    let left = this.#limit;
    this.#videos.forEach(({ video }, layer) => {
      const play = !this.#suspended && (layer === this.#focused || left-- > 0);
      if (play && video.paused) video.play().catch(() => {});
      else if (!play && !video.paused) video.pause();
    });
  }
}
