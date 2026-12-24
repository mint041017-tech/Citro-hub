// 声音的总线：音乐与音效各一路，混响后送出；八音盒在这里排音符
import { CAROLS } from './carols.js';
import { musicBox, sleighBell } from './instruments.js';

/** 每首连放几遍，换曲前停几拍；提前多久排好音符（秒），隔多久排一次（毫秒） */
const REPEATS = 2;
const PAUSE_BEATS = 4;
const AHEAD = 0.3;
const TICK = 80;
/** 响度按最近的峰值归一，峰值慢慢忘掉 */
const LEVEL = { window: 256, floor: 0.02, forget: 0.995 };

class CarolPlayer {
  #context;
  #output;
  #noise;
  #timer = 0;
  #song = 0;
  #played = 0;
  #next = 0;
  #startAt = 0;

  constructor(context, output, noise) {
    this.#context = context;
    this.#output = output;
    this.#noise = noise;
  }

  start() {
    if (this.#timer) return;
    this.#next = 0;
    this.#startAt = this.#context.currentTime + 0.15;
    this.#schedule();
    this.#timer = setInterval(() => this.#schedule(), TICK);
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = 0;
  }

  #schedule() {
    const { bpm, sleigh, notes, length } = CAROLS[this.#song];
    const until = this.#context.currentTime + AHEAD;
    const beat = 60 / bpm;
    for (; this.#next < notes.length; this.#next++) {
      const note = notes[this.#next];
      const at = this.#startAt + note.beat * beat;
      if (at > until) return;
      musicBox(this.#context, this.#output, note.pitch, at, note.gain, note.decay);
      if (sleigh && note.pulse) sleighBell(this.#context, this.#output, this.#noise, at);
    }
    this.#next = 0;
    this.#startAt += length * beat;
    if (++this.#played < REPEATS) return;
    this.#played = 0;
    this.#song = (this.#song + 1) % CAROLS.length;
    this.#startAt += PAUSE_BEATS * beat;
  }
}

export class Mixer {
  context = new AudioContext();
  music;
  effects;
  carols;
  noise;
  #analyser;
  #samples = new Float32Array(LEVEL.window);
  #peak = LEVEL.floor;

  constructor() {
    const context = this.context;
    const soften = new BiquadFilterNode(context, { type: 'lowpass', frequency: 7500 });
    const hall = new ConvolverNode(context, { buffer: this.#noiseBuffer(3.2, 3.2) });
    const send = new GainNode(context, { gain: 0.42 });
    this.#analyser = new AnalyserNode(context, { fftSize: LEVEL.window });
    this.music = new GainNode(context, { gain: 0 });
    this.effects = new GainNode(context, { gain: 0.9 });
    this.noise = this.#noiseBuffer(1, 0);
    this.music.connect(this.#analyser);
    for (const bus of [this.music, this.effects]) {
      bus.connect(soften);
      bus.connect(send);
    }
    send.connect(hall).connect(soften).connect(context.destination);
    this.carols = new CarolPlayer(context, this.music, this.noise);
  }

  /** 音乐此刻的响度，0 到 1 */
  level() {
    this.#analyser.getFloatTimeDomainData(this.#samples);
    const loudness = Math.sqrt(this.#samples.reduce((sum, sample) => sum + sample * sample, 0) / this.#samples.length);
    this.#peak = Math.max(LEVEL.floor, loudness, this.#peak * LEVEL.forget);
    return loudness / this.#peak;
  }

  /** decay 为 0 是持续的噪声，越大衰减越快，用作混响 */
  #noiseBuffer(seconds, decay) {
    const { sampleRate } = this.context;
    const length = Math.round(sampleRate * seconds);
    const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate });
    for (let channel = 0; channel < 2; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
    }
    return buffer;
  }
}
