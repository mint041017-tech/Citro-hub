// 光点：树身、灯带、星、地面、雪、火花……每颗 10 个数：
// 聚成树的位置、散成星河的位置（半径、角度、高度）、变化（整数部分选颜色，小数是随机数）、聚拢的先后、大小、种类
import { GALAXY, STAR, TREE, onFloor, onTree, snowMound, treeRadius } from './layout.js';
import { GOLDEN_ANGLE, TAU, seededRandom } from './math.js';

export const STRIDE = 10;
export const KIND = { foliage: 0, garland: 1, glint: 2, star: 3, ground: 4, snow: 5, flare: 6, bokeh: 7, spark: 8, dust: 9, pearl: 10, ornament: 11 };
const RING = { inner: 4.5, outer: 6.35 };
const PEARL_GAP = 0.075;
const GARLAND_TURNS = 5.5;

const garlandHeight = (t) => 0.03 + 0.92 * t;

/** 绕树的灯带：t 从树脚到树顶，lift 往外多少，drift 是随机的偏差 */
function onGarland(t, drift, turns, start, tightness, lift) {
  const e = garlandHeight(t);
  return onTree(e, t * turns * TAU + start, TREE.radius * (1 - e) * tightness + lift + drift);
}

/** 每层树檐上一段段垂下来的珠链，相接处挂一颗球 */
function pearlSwags() {
  const pearls = [];
  const hooks = [];
  for (let tier = 0; tier < TREE.tiers - 1; tier++) {
    const height = (tier + 0.002) / TREE.tiers;
    const reach = treeRadius(height) + 0.05;
    const swags = Math.max(5, Math.round(reach * 3.2));
    const sag = 0.12 + 0.06 * reach;
    for (let i = 0; i < swags; i++) {
      const angle = tier * 0.9 + (i / swags) * TAU;
      hooks.push({ point: onTree(height, angle, reach), height, reach });
      const beads = Math.round(((TAU / swags) * reach + sag) / PEARL_GAP);
      for (let k = 1; k < beads; k++) {
        const t = k / beads;
        const hang = Math.sin(Math.PI * t);
        const point = onTree(height, angle + (t * TAU) / swags, reach + 0.04 * hang);
        point[1] -= sag * hang;
        pearls.push({ point, height });
      }
    }
  }
  return { pearls, hooks };
}

/** density 是光点的密度，手机上少一些；lamps 是地上提灯与蜡烛的火苗位置 */
export function createParticles(density, lamps) {
  const { pearls, hooks } = pearlSwags();
  const random = seededRandom(1225);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(TAU * random());
  const some = (count) => Math.round(count * density);
  const counts = {
    shell: some(19000),
    volume: some(2600),
    garland: some(2100),
    glint: some(720),
    pearl: pearls.length,
    hook: hooks.length,
    bauble: some(150),
    star: some(90),
    ground: some(3200),
    snow: some(420),
    flare: 1,
    trunk: some(170),
    flame: lamps.length,
    spark: some(2000),
    dust: some(420),
  };
  const data = new Float32Array(Object.values(counts).reduce((sum, count) => sum + count) * STRIDE);
  let end = 0;
  const push = (tree, galaxy, variant, order, size, kind) => {
    data.set([...tree, ...galaxy, variant, order, size, kind], end);
    end += STRIDE;
  };

  /** power 越大越偏小 */
  const size = (from, to, power) => from + (to - from) * random() ** power;
  /** 从树顶往下依次亮起 */
  const order = (height) => Math.min(1, (1 - height) * 0.75 + random() * 0.25);
  /** 锥面上均匀分布的高度 */
  const coneHeight = (t) => 1 - Math.sqrt(1 - t);
  const direction = () => [random() * 2 - 1, random() * TAU];
  const inSphere = ([up, angle], radius) => [Math.sqrt(1 - up * up) * radius, angle, GALAXY.center + up * radius];
  /** 星河里的一点：少数散在四周，一些聚成核心，其余落在三条旋臂上 */
  const inGalaxy = () => {
    const pick = random();
    if (pick < 0.14) return inSphere(direction(), 3 + (GALAXY.far - 3) * random() ** 0.7);
    if (pick < 0.32) return [Math.abs(gauss()) * 1.05, random() * TAU, GALAXY.center + gauss() * 0.5];
    const radius = 0.5 + 9.6 * random() ** 0.8;
    const angle = pick < 0.42 ? random() * TAU : (Math.floor(random() * 3) * TAU) / 3 + gauss() * (0.16 + 0.34 / radius);
    return [radius, angle + 2.5 * Math.log(1 + radius * 0.75), GALAXY.center + gauss() * (0.12 + 0.05 * radius)];
  };
  /** 聚拢时在树上，散开时进星河 */
  const place = (point, variant, when, extent, kind) => push(point, inGalaxy(), variant, when, extent, kind);

  for (let i = 0; i < counts.shell; i++) {
    const e = coneHeight((i + 0.5) / counts.shell);
    const radius = treeRadius(e) * (1.05 - 0.17 * random() ** 1.6);
    // 每层的檐口更亮
    const brim = (e * TREE.tiers) % 1 < 0.085 && random() < 0.75;
    const pick = random();
    const hue = brim ? 1 : pick < 0.1 ? 2 : pick < 0.3 ? 3 : 0;
    place(onTree(e, i * GOLDEN_ANGLE, radius), hue + random(), order(e), size(0.036, 0.115, 2.4) * (1 - 0.48 * e), KIND.foliage);
  }
  for (let i = 0; i < counts.volume; i++) {
    const e = coneHeight(random());
    const radius = treeRadius(e) * (0.8 + 0.32 * random());
    place(onTree(e, random() * TAU, radius), random(), order(e), size(0.04, 0.12, 2.2) * (1 - 0.48 * e), KIND.foliage);
  }
  // 两条灯带：主带顺着绕，副带反向，细一些
  const main = Math.round(counts.garland * 0.62);
  for (let i = 0; i < counts.garland; i++) {
    const t = random();
    const e = garlandHeight(t);
    const isMain = i < main;
    const point = isMain ? onGarland(t, gauss() * 0.045, GARLAND_TURNS, 0, 0.97, 0.12) : onGarland(t, gauss() * 0.045, -3.5, 1.2, 1.03, 0.18);
    point[1] += gauss() * 0.035;
    place(point, Number(!isMain) + t, order(e), (isMain ? size(0.068, 0.19, 1.8) : size(0.058, 0.16, 1.9)) * (1 - 0.45 * e), KIND.garland);
  }
  for (let i = 0; i < counts.glint; i++) {
    const e = 0.04 + 0.92 * coneHeight(random());
    const radius = treeRadius(e) * (0.98 + random() * 0.08);
    place(onTree(e, random() * TAU, radius), random(), order(e), size(0.065, 0.15, 1.8), KIND.glint);
  }
  for (const { point, height } of pearls) place(point, random(), order(height), 0.058 + random() * 0.018, KIND.pearl);

  // 球饰是实心的，要写深度，单独画
  const solid = { first: end / STRIDE, count: counts.hook + counts.bauble };
  hooks.forEach(({ point: [x, y, z], height, reach }, i) => {
    const extent = 0.26 + 0.02 * reach;
    place([x, y - extent * 0.42, z], (i % 2) * 2 + random(), order(height), extent, KIND.ornament);
  });
  for (let i = 0; i < counts.bauble; i++) {
    const e = 0.06 + 0.84 * coneHeight(random());
    const radius = treeRadius(e) * 1.02 + 0.1;
    const pick = random();
    const hue = pick < 0.3 ? 0 : pick < 0.55 ? 1 : pick < 0.8 ? 2 : 3;
    place(onTree(e, random() * TAU, radius), hue + random(), order(e), size(0.2, 0.36, 1.8), KIND.ornament);
  }

  for (let i = 0; i < counts.star; i++) {
    const [up, angle] = direction();
    const flat = Math.sqrt(1 - up * up);
    const radius = 0.1 + Math.abs(gauss()) * 0.55;
    push(
      [STAR[0] + Math.cos(angle) * flat * radius, STAR[1] + up * radius, STAR[2] + Math.sin(angle) * flat * radius],
      [Math.abs(gauss()) * 0.6, random() * TAU, GALAXY.center + gauss() * 0.4],
      random(),
      0,
      size(0.045, 0.14, 2),
      KIND.star,
    );
  }
  // 地面：两圈光环，其余往外渐渐稀疏
  for (let i = 0; i < counts.ground; i++) {
    const pick = random();
    const ring = pick < 0.2 ? 1 : pick < 0.36 ? 2 : 0;
    const radius = ring === 1 ? RING.inner + gauss() * 0.035 : ring === 2 ? RING.outer + gauss() * 0.045 : 0.25 + 7.5 * random() ** 1.45;
    const point = onFloor(random() * TAU, radius, 0.02 + snowMound(radius));
    const extent = ring > 0 ? size(0.045, 0.11, 1.8) : size(0.05, 0.16, 2.2);
    push(point, inSphere(direction(), 2 + (GALAXY.far - 2) * random()), ring + random(), 0.6 + random() * 0.4, extent, KIND.ground);
  }
  for (let i = 0; i < counts.snow; i++)
    push([(random() - 0.5) * 38, (random() - 0.5) * 20, -16 + random() * 23], [0, 0, 0], random(), 0, 0.07 + random() ** 2 * 0.1, KIND.snow);
  push(STAR, [0, 0, GALAXY.center], 0, 0, 6.2, KIND.flare);
  // 点亮星星时洒下的金粉：后三个数是第几次、下落快慢、随机数
  for (let i = 0; i < counts.spark; i++) {
    const [up, angle] = direction();
    const flat = Math.sqrt(1 - up * up);
    const speed = 2.2 + random() * 5.2;
    push([Math.cos(angle) * flat * speed, up * speed + 0.7, Math.sin(angle) * flat * speed], [i % 2, 2.8 + random() * 2.8, random()], random(), 0, size(0.055, 0.16, 1.7), KIND.spark);
  }
  // 绕树飘的光尘：角度、速度、远近
  for (let i = 0; i < counts.dust; i++)
    push([random() * TAU, 0.018 + random() * 0.032, 0.15 + random() * 0.7], [0, 0, 0], Number(i % 3 === 0) + random(), 0, size(0.065, 0.2, 2), KIND.dust);
  // 绕着树干的小灯
  for (let i = 0; i < counts.trunk; i++) {
    const t = (i + random() * 0.6) / counts.trunk;
    place(onFloor(t * TAU * 4.5, 0.2 + 0.03 * random(), 0.3 + t * 1.45), t, 1, size(0.05, 0.12, 2), KIND.garland);
  }
  for (const flame of lamps) place(flame, 0.5, 1, 0.34, KIND.garland);
  return { data, solid };
}
