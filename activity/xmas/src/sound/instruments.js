// 现场合成的声音：八音盒、一把金粉、风声、雪橇铃
import { TAU } from '../scene/math.js';

/** 八音盒的泛音：[频率倍数, 音量, 余音长短] */
const PARTIALS = [
  [1, 1, 1],
  [2, 0.45, 0.6],
  [3.01, 0.22, 0.4],
  [4.17, 0.1, 0.25],
];
/** 金粉都落在这个五声音阶上，与八音盒同调 */
const SCALE = [84, 86, 88, 91, 93, 96, 98, 100, 103, 105, 108];

export const frequency = (pitch) => 440 * 2 ** ((pitch - 69) / 12);
/** 0 到 10 对应由低到高的音 */
export const scalePitch = (step) => SCALE[Math.max(0, Math.min(10, Math.round(step)))];
const panner = (context, pan) => (context.createStereoPanner ? new StereoPannerNode(context, { pan }) : null);

export function musicBox(context, output, pitch, at, gain, decay) {
  for (const [ratio, level, length] of PARTIALS) {
    const end = at + decay * length;
    const oscillator = new OscillatorNode(context, { frequency: frequency(pitch) * ratio });
    const envelope = new GainNode(context, { gain: 0 });
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(gain * level, at + 0.004);
    envelope.gain.exponentialRampToValueAtTime(1e-4, end);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(end + 0.02);
  }
}

/** 从左右某一侧传来的一声 */
export function bell(context, output, pitch, at, gain, decay, pan) {
  const side = panner(context, pan);
  side?.connect(output);
  musicBox(context, side ?? output, pitch, at, gain, decay);
}

/** 风声：一段噪声从 from 赫兹滑到 to 赫兹，peak 是最响的时刻占全长多少 */
export function whoosh(context, output, noise, at, { length, from, to, gain, q, peak = 0.35 }) {
  const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
  const filter = new BiquadFilterNode(context, { type: 'bandpass', Q: q });
  const envelope = new GainNode(context, { gain: 0 });
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + length);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + length * peak);
  envelope.gain.exponentialRampToValueAtTime(1e-4, at + length);
  source.connect(filter).connect(envelope).connect(output);
  source.start(at, Math.random() * 0.5);
  source.stop(at + length + 0.05);
}

/** 一把金粉：几百粒极短的叮当声直接写进一段缓冲。grain() 给出每一粒的 { at, step, length, gain, pan } */
export function glitter(context, output, at, length, count, grain) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(2, Math.ceil(length * rate), rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let i = 0; i < count; i++) {
    const { at: when, step, length: ring, gain, pan } = grain();
    const start = Math.floor(when * rate);
    const samples = Math.min(Math.floor(ring * rate), left.length - start);
    // 每粒的音高差一点点，听起来才是一把而不是一声
    const phase = (TAU * frequency(scalePitch(step)) * (1 + (Math.random() - 0.5) * 0.006)) / rate;
    const leftGain = gain * Math.sqrt((1 - pan) / 2);
    const rightGain = gain * Math.sqrt((1 + pan) / 2);
    const fade = ring * rate * 0.22;
    for (let k = 0; k < samples; k++) {
      const wave = Math.min(1, k / 48) * Math.exp(-k / fade) * Math.sin(phase * k);
      left[start + k] += wave * leftGain;
      right[start + k] += wave * rightGain;
    }
  }
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(output);
  source.start(at);
}

const SLEIGH = { length: 0.09, gain: 0.035 };
export function sleighBell(context, output, noise, at) {
  const end = at + SLEIGH.length;
  const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
  const filter = new BiquadFilterNode(context, { type: 'highpass', Q: 0.8 });
  const envelope = new GainNode(context, { gain: 0 });
  filter.frequency.setValueAtTime(6500, at);
  filter.frequency.exponentialRampToValueAtTime(7500, end);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(SLEIGH.gain, at + 0.005);
  envelope.gain.exponentialRampToValueAtTime(1e-4, end);
  source.connect(filter).connect(envelope).connect(output);
  source.start(at, Math.random());
  source.stop(end + 0.05);
}
