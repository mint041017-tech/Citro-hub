// 拼模型：把椭球、圆柱、倒角盒、旋转体、环带、弯管都铺成三角形，相邻的三角形共用顶点。每个顶点 7 个数：位置、法线、材质
import { TAU, add, cross, dot, normalize, rotateY, scale, subtract } from './math.js';
import { MATERIAL } from './themes.js';

export const VERTEX = 7;
const UP = [0, 1, 0];
const keep = (v) => v;
const steps = (count) => Array.from({ length: count + 1 }, (_, i) => i / count);

export class Mesh {
  data = [];
  indices = [];
  #origin = [0, 0, 0];
  #turn = 0;

  /** 接下来的零件都以 origin 为原点，绕竖轴转 turn */
  place(origin, turn) {
    this.#origin = origin;
    this.#turn = turn;
  }

  /** 在 us × vs 的格子上铺一张面，point 返回 [位置, 法线] */
  #surface(us, vs, point, material) {
    const id = MATERIAL[material];
    const first = this.data.length / VERTEX;
    for (const u of us)
      for (const v of vs) {
        const [position, normal] = point(u, v);
        this.data.push(...add(rotateY(position, this.#turn), this.#origin), ...rotateY(normal, this.#turn), id);
      }
    for (let i = 0; i < us.length - 1; i++)
      for (let j = 0; j < vs.length - 1; j++) {
        const a = first + i * vs.length + j;
        const b = a + vs.length;
        this.indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
  }

  #patch(columns, rows, point, material) {
    this.#surface(steps(columns), steps(rows), point, material);
  }

  ellipsoid(center, [rx, ry, rz], material, bend = keep) {
    this.#patch(
      24,
      14,
      (u, v) => {
        const around = u * TAU;
        const up = v * Math.PI;
        const [x, y, z] = [Math.sin(up) * Math.cos(around), -Math.cos(up), Math.sin(up) * Math.sin(around)];
        return [add(center, bend([x * rx, y * ry, z * rz])), bend(normalize([x / rx, y / ry, z / rz]))];
      },
      material,
    );
  }

  /** base 是底面圆心 */
  cylinder(base, radius, height, material) {
    this.#patch(
      28,
      1,
      (u, v) => {
        const normal = [Math.cos(u * TAU), 0, Math.sin(u * TAU)];
        return [add(base, [normal[0] * radius, v * height, normal[2] * radius]), normal];
      },
      material,
    );
    for (const [y, facing] of [
      [height, 1],
      [0, -1],
    ])
      this.#patch(28, 1, (u, v) => [add(base, [Math.cos(u * TAU) * radius * v, y, Math.sin(u * TAU) * radius * v]), [0, facing, 0]], material);
  }

  /** half 是三个方向的半边长，bevel 是圆角 */
  box(center, half, bevel, material) {
    const core = half.map((h) => h - bevel);
    const cuts = (h) => [-h, -h + bevel * 0.3, -h + bevel * 0.7, -h + bevel, h - bevel, h - bevel * 0.7, h - bevel * 0.3, h];
    for (const axis of [0, 1, 2]) {
      const [s, t] = [(axis + 1) % 3, (axis + 2) % 3];
      for (const side of [-1, 1])
        this.#surface(
          cuts(half[s]),
          cuts(half[t]),
          (u, v) => {
            const corner = [0, 0, 0];
            corner[axis] = side * half[axis];
            corner[s] = u;
            corner[t] = v;
            const inner = corner.map((value, i) => Math.max(-core[i], Math.min(core[i], value)));
            const normal = normalize(subtract(corner, inner));
            return [add(center, add(inner, scale(normal, bevel))), normal];
          },
          material,
        );
    }
  }

  /** 把轮廓 [半径, 高度, 横向偏移] 绕竖轴转一圈 */
  lathe(center, profile, material, bend = keep, segments = 32) {
    this.#surface(
      steps(segments),
      profile.map((_, i) => i),
      (u, i) => {
        const [radius, y, shift = 0] = profile[i];
        const before = profile[Math.max(0, i - 1)];
        const after = profile[Math.min(profile.length - 1, i + 1)];
        const cos = Math.cos(u * TAU);
        const sin = Math.sin(u * TAU);
        const rise = after[1] - before[1];
        const taper = before[0] - after[0];
        return [add(center, bend([cos * radius + shift, y, sin * radius])), bend(normalize([cos * rise, taper, sin * rise]))];
      },
      material,
    );
  }

  /** 在 right、up 平面里的一圈椭圆环带，width 是带宽，thickness 是带厚 */
  band(center, right, up, [rx, ry], width, thickness, material) {
    const axis = normalize(cross(right, up));
    this.#patch(
      36,
      8,
      (u, v) => {
        const around = u * TAU;
        const across = v * TAU;
        const outward = normalize(add(scale(right, Math.cos(around) / rx), scale(up, Math.sin(around) / ry)));
        return [
          add(
            add(center, add(scale(right, rx * Math.cos(around)), scale(up, ry * Math.sin(around)))),
            add(scale(outward, thickness * Math.cos(across)), scale(axis, width * Math.sin(across))),
          ),
          normalize(add(scale(outward, Math.cos(across) / thickness), scale(axis, Math.sin(across) / width))),
        ];
      },
      material,
    );
  }

  /** 沿着 XY 平面里的折线弯一根管子，materialAt 给每一段的材质 */
  tube(path, radius, materialAt) {
    const along = (i) => normalize(subtract(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]));
    for (let i = 0; i < path.length - 1; i++)
      this.#surface(
        [1, 0],
        steps(12),
        (end, v) => {
          const [x, y] = along(i + end);
          const normal = add(scale([-y, x, 0], Math.cos(v * TAU)), [0, 0, Math.sin(v * TAU)]);
          return [add(path[i + end], scale(normal, radius)), normal];
        },
        materialAt(i),
      );
  }

  /** 蝴蝶结：两个圈加一个结，right 是展开的方向 */
  bow(center, right, extent, material) {
    for (const side of [-1, 1]) {
      const out = normalize(add(scale(right, side), scale(UP, 0.55)));
      const up = normalize(subtract(UP, scale(out, dot(UP, out))));
      this.band(add(center, scale(out, extent * 0.95)), out, up, [extent, extent * 0.55], extent * 0.36, extent * 0.06, material);
    }
    this.ellipsoid(center, [extent * 0.4, extent * 0.32, extent * 0.36], material);
  }
}
