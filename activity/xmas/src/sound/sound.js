// 音乐与音效的开关。浏览器要等用户点过才准出声，所以用到时才建 Mixer
import { bell, glitter, scalePitch, whoosh } from './instruments.js';
import { Mixer } from './mixer.js';

const VOLUME = { full: 0.9, ducked: 0.18 };
/** -1 到 1 */
const either = () => Math.random() * 2 - 1;

export class Sound {
  #mixer = null;
  /** 用户自己的音乐：{ audio, wired }，null 是八音盒 */
  #track = null;
  #playing = false;
  #effects = true;
  #ducked = false;

  get playing() {
    return this.#playing;
  }
  get effects() {
    return this.#effects;
  }
  get custom() {
    return this.#track !== null;
  }

  /** 放不了的文件会抛错，原来的音乐不受影响 */
  async setTrack(file) {
    const audio = new Audio();
    audio.loop = true;
    audio.src = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        audio.addEventListener('loadedmetadata', resolve, { once: true });
        audio.addEventListener('error', () => reject(new Error('音乐读不出来')), { once: true });
      });
    } catch (error) {
      URL.revokeObjectURL(audio.src);
      throw error;
    }
    await this.#swap({ audio, wired: false });
  }

  clearTrack() {
    return this.#swap(null);
  }

  async #swap(track) {
    const playing = this.#playing;
    this.stop();
    if (this.#track) URL.revokeObjectURL(this.#track.audio.src);
    this.#track = track;
    if (playing) await this.start();
  }

  async start() {
    const mixer = await this.#ready();
    const track = this.#track;
    if (track) {
      if (!track.wired) mixer.context.createMediaElementSource(track.audio).connect(mixer.music);
      track.wired = true;
      await track.audio.play();
    } else mixer.carols.start();
    this.#playing = true;
    this.#fade(0.3);
  }

  stop() {
    this.#track?.audio.pause();
    this.#mixer?.carols.stop();
    this.#playing = false;
    this.#fade(0.12);
  }

  async setEffects(on) {
    this.#effects = on;
    if (!on) return;
    await this.#ready();
    this.pick();
  }

  /** 页面切到后台时停住 */
  suspend(suspended) {
    if (!this.#mixer) return;
    if (suspended) this.#mixer.context.suspend();
    else this.#mixer.context.resume();
    if (!this.#playing || !this.#track) return;
    if (suspended) this.#track.audio.pause();
    else this.#track.audio.play().catch(() => {});
  }

  /** 看有声视频时把音乐压低 */
  duck(ducked) {
    this.#ducked = ducked;
    this.#fade(0.2);
  }

  level() {
    return this.#playing && this.#mixer ? this.#mixer.level() : 0;
  }

  /** 散开：扬起一阵风，金粉由密到疏往两边散 */
  scatter() {
    this.#play(({ context, effects, noise }, at) => {
      bell(context, effects, 96, at, 0.05, 1.4, 0);
      bell(context, effects, 84, at, 0.04, 1.8, 0);
      whoosh(context, effects, noise, at, { length: 1.3, from: 600, to: 6500, gain: 0.045, q: 0.8, peak: 0.12 });
      glitter(context, effects, at + 0.02, 1.8, 220, () => {
        const t = Math.random() ** 2;
        return {
          at: t * 1.45,
          step: (1 - t) * (8 + Math.random() * 2) + t * Math.random() * 10,
          length: 0.02 + 0.06 * t,
          gain: 0.036 * (1 - t) ** 1.2,
          pan: either() * Math.min(1, 0.15 + t * 1.3),
        };
      });
    });
  }

  /** 聚合：金粉从两边收回来，最后落成一个和弦 */
  gather() {
    this.#play(({ context, effects, noise }, at) => {
      whoosh(context, effects, noise, at, { length: 1.3, from: 5200, to: 700, gain: 0.045, q: 0.8, peak: 0.85 });
      glitter(context, effects, at, 1.4, 240, () => {
        const t = Math.sqrt(Math.random());
        return {
          at: t * 1.2,
          step: (1 - t) * Math.random() * 10 + t * (8 + Math.random() * 2),
          length: 0.03 + 0.05 * (1 - t),
          gain: 0.03 * (0.3 + 0.7 * t),
          pan: either() * (1 - t) ** 1.3,
        };
      });
      bell(context, effects, 48, at + 1.22, 0.08, 1.6, 0);
      [72, 76, 79, 84].forEach((pitch, i) => bell(context, effects, pitch, at + 1.22 + i * 0.03, 0.05, 2.6, (i - 1.5) * 0.2));
    });
  }

  /** 点亮树顶的星：一串往下落的铃声和金粉 */
  sparkle() {
    this.#play(({ context, effects, noise }, at) => {
      bell(context, effects, 72, at, 0.06, 2.8, 0);
      bell(context, effects, 79, at + 0.02, 0.035, 2.4, 0);
      whoosh(context, effects, noise, at + 0.05, { length: 1.9, from: 9000, to: 3200, gain: 0.02, q: 0.7 });
      for (let i = 0; i < 10; i++) {
        const t = i / 10;
        const pitch = scalePitch((1 - t) * 10 + either());
        bell(context, effects, pitch, at + 0.06 + 1.5 * t ** 1.35 + Math.random() * 0.03, 0.045 * (1 - t * 0.7), 0.6 + Math.random() * 0.5, either() * 0.7);
      }
      glitter(context, effects, at + 0.04, 2.3, 150, () => {
        const t = Math.random() ** 1.4;
        return { at: t * 1.9, step: (1 - t) * 10 + either() * 1.5, length: 0.02 + 0.04 * Math.random(), gain: 0.02 * (1 - t * 0.8), pan: either() * 0.8 };
      });
    });
  }

  /** 拿起照片 */
  pick() {
    this.#play(({ context, effects, noise }, at) => {
      whoosh(context, effects, noise, at, { length: 0.2, from: 1700, to: 3400, gain: 0.05, q: 1.4 });
      bell(context, effects, 96, at + 0.05, 0.05, 0.9, 0.15);
      bell(context, effects, 91, at + 0.1, 0.03, 0.8, -0.15);
    });
  }

  /** 放回照片 */
  drop() {
    this.#play(({ context, effects, noise }, at) => {
      whoosh(context, effects, noise, at, { length: 0.22, from: 3200, to: 1400, gain: 0.04, q: 1.4 });
      bell(context, effects, 84, at + 0.06, 0.045, 1.1, 0);
    });
  }

  #play(effect) {
    if (!this.#effects) return;
    const play = (mixer) => mixer.context.state === 'running' && effect(mixer, mixer.context.currentTime);
    if (this.#mixer?.context.state === 'running') play(this.#mixer);
    // 用户还没点过页面时启动不了，也别留下警告
    else if (navigator.userActivation?.isActive ?? true) this.#ready().then(play, () => {});
  }

  async #ready() {
    this.#mixer ??= new Mixer();
    await this.#mixer.context.resume();
    return this.#mixer;
  }

  #fade(seconds) {
    if (!this.#mixer) return;
    const volume = this.#playing ? (this.#ducked ? VOLUME.ducked : VOLUME.full) : 0;
    this.#mixer.music.gain.setTargetAtTime(volume, this.#mixer.context.currentTime, seconds);
  }
}
