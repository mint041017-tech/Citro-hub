// 一场烟花的编排：此刻天上有哪些花、炸在哪、多亮。每帧算一次，烟花和天空的着色器共用
import { clamp01, fract, hash, smooth } from './math.js';

/** 每 CYCLE 秒放一场：写完年份先一朵一朵放，接着江面喷花、连发，最后一朵巨大的金柳从树后垂下来 */
export const CYCLE = 25;
export const SHELLS = 21;
/** 每朵占几个数，顺序见 shells.glsl */
const STRIDE = 16;
export const RISE = 1.1;
/** 星点熄灭以后，留在空中的余烬最多再亮这么久 */
export const EMBER = 1.6;
const KIND = { willow: 1, heart: 2, star: 3, mine: 5 };
/** 颜色在调色板里的位置，与 palette.glsl 一致 */
const HUE = { gold: 0, champagne: 1, ivory: 2, platinum: 3, aurora: 5, rose: 6, blush: 7, nebula: 8 };

function shell(i, time, aspect, mix) {
  const id = Math.floor(time / CYCLE);
  const mine = i >= 14 && i < 20;
  const last = i === SHELLS - 1;
  const start = last ? 18.6 : mine ? 14.6 + 0.4 * Math.abs(i - 16.5) : i < 5 ? 6.6 + 1.5 * i : 14.6 + 0.46 * (i - 5);
  const seed = hash(id, i + 2);
  const other = hash(id + 5, i + 8);
  const kind = last ? KIND.willow : mine ? KIND.mine : (i * 2 + id) % 5;
  const life = last ? 5.2 : mine ? 2.3 : kind === KIND.willow ? 3.8 : 2.7;
  const rise = mine ? 0 : RISE;
  let t = time - id * CYCLE - start;
  // 上一轮的压轴可以拖到下一轮开头，慢慢熄灭
  if (t < 0 && last) t += CYCLE;
  if (t < 0 || t > rise + life + EMBER) return null;
  const age = t - rise;

  const side = i % 2 ? 1 : -1;
  const wide = aspect > 0.95;
  const sx = fract(i * 0.382 + 0.3 * seed);
  const sy = fract(i * 0.618 + 0.25 * other);
  let at = [side * (wide ? 0.21 + 0.2 * sx : 0.14 + 0.24 * sx) * aspect, wide ? 0.27 + 0.25 * sy : 0.24 + 0.3 * sy];
  if (mine) at = [(i - 16.5) * 0.17 * aspect, 0.004];
  if (last) at = [0, wide ? 0.52 : 0.46];

  const shape = kind === KIND.heart || kind === KIND.star;
  const size = (last ? 0.46 : mine ? 0.3 + 0.06 * other : (kind === KIND.willow ? 0.22 : shape ? 0.13 : 0.18) + 0.05 * other) * Math.min(1, 0.4 + 0.6 * aspect);
  let hue = seed < 0.35 ? mix('rose', 'blush', 0.3) : seed < 0.65 ? mix('nebula', 'blush', 0.3) : mix('aurora', 'platinum', 0.2);
  let heart = other < 0.5 ? 'champagne' : 'blush';
  if (kind === KIND.willow || kind === KIND.mine) [hue, heart] = [mix('gold', 'champagne', 0.45), 'ivory'];
  if (kind === KIND.heart) [hue, heart] = [mix('rose', 'blush', 0.3), 'blush'];
  if (kind === KIND.star) [hue, heart] = [mix('champagne', 'gold', 0.4), 'ivory'];

  // 整朵花此刻有多亮：炸开一闪，之后烧着烧着暗下去
  const burnt = age / life;
  const blaze = age <= 0 ? 0 : 1.4 * Math.exp(-age * 6) + Math.exp(-burnt * 1.6) * (1 - smooth(clamp01((burnt - 0.35) / 0.65)));
  return { index: i, age, values: [...at, age, life, size, kind, seed, side, ...hue, blaze, ...mix(heart, heart, 0), i] };
}

const data = new Float32Array(SHELLS * STRIDE);

/** 已经炸开的排在前面，burst 是它们的个数；stars 是每朵的编号，升空中的也在内 */
export function shellsAt(time, aspect, palette) {
  const color = (name) => palette.subarray(HUE[name] * 4, HUE[name] * 4 + 3);
  const mix = (from, to, share) => [0, 1, 2].map((k) => color(from)[k] * (1 - share) + color(to)[k] * share);
  const showing = Array.from({ length: SHELLS }, (_, i) => shell(i, time, aspect, mix))
    .filter(Boolean)
    .sort((a, b) => Number(b.age > 0) - Number(a.age > 0));
  showing.forEach(({ values }, slot) => data.set(values, slot * STRIDE));
  return { data, burst: showing.filter(({ age }) => age > 0).length, stars: showing.map(({ index }) => index) };
}
