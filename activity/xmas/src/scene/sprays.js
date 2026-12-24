// 圣诞树的枝叶：光点里面一层很暗的细针，挡住身后的风景、撑出树形，让光点当主角
// 每簇 10 个数：根部位置、伸展方向（长度就是簇长）、宽度、随机数、离树皮多近（0 贴着树心，1 在最外）、所在高度
import { TREE, treeRadius } from './layout.js';
import { seededRandom } from './math.js';

export const SPRAY = 10;
/** 枝叶收在光点里面 */
const reach = (e) => treeRadius(e) * 0.86;

export function createSprays() {
  const { base, height, tiers } = TREE;
  const random = seededRandom(2027);
  const out = [];
  const between = (from, to) => from + (to - from) * random();
  const add = (e, angle, radius, lift, length, turn, droop, bark) => {
    const heading = angle + turn;
    const flat = Math.cos(droop) * length;
    out.push(
      Math.cos(angle) * radius, base + e * height + lift, Math.sin(angle) * radius,
      Math.cos(heading) * flat, -Math.sin(droop) * length, Math.sin(heading) * flat,
      length * between(0.2, 0.26), random(), bark, e,
    );
  };

  const RINGS = 9;
  for (let ring = 4; ring < tiers * RINGS; ring++) {
    const within = (ring % RINGS) / RINGS;
    const e = (ring + 0.15) / (tiers * RINGS);
    const radius = reach(e);
    const small = 1 - 0.35 * e;
    const boughs = Math.round(8 + radius * 5.5);
    for (let k = 0; k < boughs; k++) {
      const angle = (k + between(0.1, 0.9)) * ((Math.PI * 2) / boughs) + ring * 2.4;
      // 每层最下面一圈伸得最远、垂得最低，像裙摆压在下一层上
      const extent = radius * between(0.93, 1.06);
      const length = between(0.3, 0.6) * small * (1 - 0.15 * within);
      const droop = between(0.12, 0.62) + 0.2 * (1 - within);
      const jitter = between(-0.14, 0.14);
      const drop = (share) => jitter - 0.2 * share * share * small;
      add(e, angle, Math.max(extent - length * 0.72, 0.02), drop(0.8), length, between(-0.18, 0.18), droop, 1);
      for (const share of [0.96, 0.82, 0.66])
        for (const side of [-1, 1])
          add(e, angle + (side * 0.05) / Math.max(radius, 0.4), Math.max(extent * share * between(0.94, 1.04) - length * 0.62, 0.02), drop(share), length * between(0.75, 0.95), side * between(0.3, 1.1), droop + between(-0.35, 0.3), share - 0.04);
      if (radius > 0.7) add(e, angle + between(-0.2, 0.2), radius * between(0.3, 0.55), 0, length * 1.15, between(-0.6, 0.6), droop * 0.7, between(0.1, 0.4));
    }
  }
  // 树尖收成一束，托住树顶的星
  for (let k = 0; k < 16; k++) add(between(0.93, 0.985), k * 2.4, 0.03, 0, between(0.3, 0.42), 0, between(-1.3, -0.5), 0.9);
  return new Float32Array(out);
}
