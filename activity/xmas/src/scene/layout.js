// 树的尺寸与位置，粒子、枝叶、礼物、照片和着色器都以它为准

/** 树身：base 是最下层枝叶的高度，tiers 是层数，trunk 是露出来的树干长 */
export const TREE = { base: -4.1, height: 9.8, radius: 3.8, tiers: 6, trunk: 1.8 };
export const FLOOR = TREE.base - TREE.trunk;
/** 树顶的星 */
export const STAR = [0, TREE.base + TREE.height + 0.35, 0];
/** 散开后的星河：中心高度、照片环绕的半径、最远的光点 */
export const GALAXY = { center: -0.6, radius: 8.2, far: 12.5 };

/** 高度 e（0 树脚，1 树顶）处的树身半径，每层下宽上窄 */
export function treeRadius(e) {
  const tier = (e * TREE.tiers) % 1;
  return TREE.radius * Math.max(0, 1 - e) * (1 - 0.17 * Math.sqrt(tier));
}

/** 树身上的一点，越靠外枝叶垂得越低 */
export const onTree = (e, angle, radius) => [Math.cos(angle) * radius, TREE.base + e * TREE.height - 0.3 * (radius / TREE.radius), Math.sin(angle) * radius];

/** 背景的远景立在树后多远的地面上 */
export const SHORE = 15;

/** 树脚雪堆的高度，光点也落在它上面 */
export const snowMound = (radius) => 0.5 * Math.exp(-((radius / 0.78) ** 2));

/** 地面上离树心 radius 的一点 */
export const onFloor = (angle, radius, height = 0) => [Math.cos(angle) * radius, FLOOR + height, Math.sin(angle) * radius];

/** 散开与聚拢时，光点与照片先后出发，最晚的晚这么多（占全程的比例）；太大会觉得点了没反应 */
export const STAGGER = 0.12;

/** 镜头竖直视角的一半，以及它的正切 */
export const FOV = (40 * Math.PI) / 180;
export const HALF_FOV = Math.tan(FOV / 2);

/** 最多挂几张照片；每张照片、每条挂线的顶点数据占几个数 */
export const MAX_CARDS = 30;
export const CARD_STRIDE = 13;
export const THREAD_STRIDE = 8;
