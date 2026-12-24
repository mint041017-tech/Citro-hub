// 向量、矩阵与缓动。向量是三个数的数组，矩阵按 WebGL 的列主序

export const TAU = Math.PI * 2;
/** 按这个角度一颗颗转着排，怎么数都不会排成行 */
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** 固定种子的随机数，每次打开都是同一棵树 */
export function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp01 = (value) => Math.min(1, Math.max(0, value));
export const smooth = (t) => t * t * (3 - 2 * t);
export const lerp = (from, to, t) => from + (to - from) * t;
/** 按时间趋近目标，rate 越大越快，与帧率无关 */
export const approach = (value, target, rate, seconds) => value + (target - value) * (1 - Math.exp(-rate * seconds));

/** 散开：冲出去略微过头再收回来 */
export const burstEase = (t) => 1 - (1 - t) ** 3 * (1 - 3.2 * t);
/** 聚拢：倒着走，从 1 到 0。一开始就收得快，越近越慢，轻轻落定 */
export const gatherEase = (t) => t ** 3 * (2.6 - 1.6 * t);

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (v, by) => [v[0] * by, v[1] * by, v[2] * by];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const mix = (a, b, t) => add(a, scale(subtract(b, a), t));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 长度接近零时没有方向，返回 fallback */
export function normalize(v, fallback = [0, 1, 0]) {
  const length = Math.hypot(...v);
  return length < 1e-6 ? fallback : scale(v, 1 / length);
}

export function rotateY([x, y, z], angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos * x + sin * z, y, -sin * x + cos * z];
}

export function rotateAround(v, axis, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return add(add(scale(v, cos), scale(cross(axis, v), sin)), scale(axis, dot(axis, v) * (1 - cos)));
}

export function perspective(out, fov, aspect, near, far) {
  const focal = 1 / Math.tan(fov / 2);
  out.fill(0);
  out[0] = focal / aspect;
  out[5] = focal;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
}

export function lookAt(out, eye, target, up) {
  const back = normalize(subtract(eye, target));
  const right = normalize(cross(up, back), [1, 0, 0]);
  const top = cross(back, right);
  out.set([right[0], top[0], back[0], 0, right[1], top[1], back[1], 0, right[2], top[2], back[2], 0, -dot(right, eye), -dot(top, eye), -dot(back, eye), 1]);
}

export function multiply(out, a, b) {
  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
}

/** 世界坐标投到画布像素，第三个数是离镜头的深度；在镜头后面返回 null */
export function project(matrix, [x, y, z], width, height) {
  const row = (i) => matrix[i] * x + matrix[4 + i] * y + matrix[8 + i] * z + matrix[12 + i];
  const w = row(3);
  if (w <= 0) return null;
  return [((row(0) / w) * 0.5 + 0.5) * width, (0.5 - (row(1) / w) * 0.5) * height, w];
}

export const fract = (x) => x - Math.floor(x);
/** 与 hash.glsl 同一个算法 */
export function hash(x, y) {
  const a = fract(x * 0.1031);
  const b = fract(y * 0.1031);
  const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  return fract((a + b + 2 * d) * (a + d));
}
