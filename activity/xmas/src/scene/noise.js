// 噪声的格点表：天空里的云、雪面、冰纹都靠它，查表比每个像素现算省得多
import { hash } from './math.js';

/** 边长，2 的幂；格点坐标在正负一半以内时与直接算 hash 一致，再远就重复 */
export const NOISE = 256;

/** 每个格点存自己和右、上、右上三个邻居的随机数，取一次就能插值 */
export function noiseTable() {
  const table = new Uint8Array(NOISE * NOISE * 4);
  const signed = (i) => (i < NOISE / 2 ? i : i - NOISE);
  for (let y = 0; y < NOISE; y++)
    for (let x = 0; x < NOISE; x++) {
      const [i, j] = [signed(x), signed(y)];
      table.set([hash(i, j), hash(i + 1, j), hash(i, j + 1), hash(i + 1, j + 1)].map((value) => Math.round(value * 255)), (y * NOISE + x) * 4);
    }
  return table;
}
