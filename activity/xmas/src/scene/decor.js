// 树下的布置：礼物、提灯、小火车、玩偶、树干与雪堆，各放在哪里
import { FLOOR, onFloor, snowMound } from './layout.js';
import { normalize } from './math.js';
import { Mesh, VERTEX } from './mesh.js';
import { FURRY } from './themes.js';
import { bear, candles, candyCane, carriage, lantern, nutcracker, pinecone } from './toys.js';

const BEAR = { angle: 1.85, radius: 3.15, turn: -0.25 };
const NUTCRACKER = { angle: 3.95, radius: 3.2, turn: 0.2 };

/** 方礼盒：size 是半边长，topper 是上面再摞的一个小盒 */
const BOXES = [
  { angle: 1.02, radius: 2.5, turn: 0.25, size: [0.42, 0.28, 0.34], paper: 'blush', ribbon: 'gold', topper: [0.25, 0.19, 0.22] },
  { angle: 1.32, radius: 2.92, turn: -0.4, size: [0.21, 0.16, 0.2], paper: 'champagne', ribbon: 'rose' },
  { angle: 0.76, radius: 2.98, turn: 0.5, size: [0.19, 0.25, 0.19], paper: 'ivory', ribbon: 'rose' },
  { angle: 2.75, radius: 2.6, turn: -0.2, size: [0.32, 0.38, 0.3], paper: 'champagne', ribbon: 'rose' },
  { angle: 3.04, radius: 3, turn: 0.35, size: [0.3, 0.16, 0.23], paper: 'blush', ribbon: 'gold', topper: [0.16, 0.12, 0.15] },
  { angle: 2.48, radius: 3.02, turn: 0.6, size: [0.18, 0.19, 0.18], paper: 'ivory', ribbon: 'gold' },
  { angle: 5.25, radius: 2.5, turn: 0.15, size: [0.4, 0.22, 0.32], paper: 'ivory', ribbon: 'rose', topper: [0.23, 0.2, 0.21] },
  { angle: 5.55, radius: 2.95, turn: -0.5, size: [0.19, 0.28, 0.19], paper: 'blush', ribbon: 'gold' },
  { angle: 4.94, radius: 3, turn: 0.4, size: [0.24, 0.14, 0.21], paper: 'champagne', ribbon: 'gold' },
  { angle: 6.2, radius: 2.05, turn: 0.9, size: [0.25, 0.2, 0.25], paper: 'champagne', ribbon: 'gold' },
];
/** 圆礼盒：size 是半径和高 */
const TINS = [
  { angle: 0.32, radius: 2.72, turn: 0, size: [0.24, 0.34], paper: 'ivory', ribbon: 'rose' },
  { angle: 4.58, radius: 2.7, turn: 0, size: [0.2, 0.46], paper: 'blush', ribbon: 'gold' },
];
/** 发光的小物，映亮脚下的雪；flame 是火苗的高度 */
const LAMPS = [
  { build: lantern, flame: 0.27, angle: 1.55, radius: 3.28, turn: 0.3 },
  { build: lantern, flame: 0.27, angle: 3.42, radius: 2.75, turn: -0.4 },
  { build: lantern, flame: 0.27, angle: 5.92, radius: 3.1, turn: 0.5 },
  { build: candles, flame: 0.44, angle: 4.27, radius: 3.12, turn: 0.4 },
  { build: candles, flame: 0.44, angle: 2.18, radius: 2.8, turn: 2.2 },
];
const TRINKETS = [
  { build: candyCane, angle: 1.56, radius: 2.3, turn: 0.4 },
  { build: candyCane, angle: 1.62, radius: 2.42, turn: 2.6 },
  { build: candyCane, angle: 3.62, radius: 3.3, turn: 1 },
  { build: candyCane, angle: 5.88, radius: 2.42, turn: -0.4 },
  { build: candyCane, angle: 0.55, radius: 3.35, turn: 2.4 },
  { build: pinecone, angle: 2.12, radius: 3.4, turn: 0.5 },
  { build: pinecone, angle: 2.2, radius: 3.25, turn: 2.4 },
  { build: pinecone, angle: 4.28, radius: 2.5, turn: 1.2 },
  { build: pinecone, angle: 0.98, radius: 3.42, turn: 0.2 },
  { build: pinecone, angle: 5.72, radius: 3.45, turn: 2 },
  { build: pinecone, angle: 3.3, radius: 3.3, turn: 0.9 },
];
/** 小火车：轨道离树心多远，每节隔多少角度，各节装什么 */
const TRAIN = { radius: 3.95, gap: 0.128, cars: ['engine', 'gifts', 'baubles', 'gifts'] };

/** 火苗的位置，那里各有一颗光点 */
export const FLAMES = LAMPS.map(({ angle, radius, flame }) => onFloor(angle, radius, flame));

/** 放到地面上，正面朝外 */
const stand = (mesh, { angle, radius, turn }) => mesh.place(onFloor(angle, radius), Math.PI / 2 - angle + turn);

/** 系着十字丝带的方盒，从 base 高度往上放，返回盒顶的高度 */
function giftBox(mesh, base, [width, height, depth], paper, ribbon, bow = true) {
  const top = base + height * 2 + 0.02;
  const strap = 0.032;
  mesh.box([0, base + height, 0], [width, height, depth], 0.02, paper);
  mesh.box([0, top - 0.04, 0], [width + 0.012, 0.04, depth + 0.012], 0.015, paper);
  const middle = (base + top) / 2;
  const half = (top - base) / 2 + 0.004;
  mesh.box([0, middle, 0], [width + 0.016, half, strap], 0.004, ribbon);
  mesh.box([0, middle, 0], [strap, half, depth + 0.016], 0.004, ribbon);
  if (bow) mesh.bow([0, top + 0.03, 0], normalize([1, 0, 0.6]), Math.min(width, depth) * 0.4, ribbon);
  return top + 0.004;
}

function giftTin(mesh, [radius, height], paper, ribbon) {
  const lid = 0.07;
  mesh.cylinder([0, 0, 0], radius, height - lid * 0.5, paper);
  mesh.cylinder([0, height - lid, 0], radius + 0.012, lid, paper);
  mesh.band([0, height - lid / 2, 0], [1, 0, 0], [0, 0, 1], [radius + 0.016, radius + 0.016], lid * 0.36, 0.004, ribbon);
  mesh.bow([0, height + 0.025, 0], normalize([1, 0, -0.4]), radius * 0.4, ribbon);
}

/** 返回顶点与索引，以及小火车、玩偶、绒毛各从第几个索引开始：火车自己绕圈；绒毛是玩偶身上长毛的那些面，要多画几层 */
export function createDecor() {
  const mesh = new Mesh();
  const centre = () => mesh.place([0, FLOOR, 0], 0);

  for (const box of BOXES) {
    stand(mesh, box);
    const top = giftBox(mesh, 0, box.size, box.paper, box.ribbon, !box.topper);
    if (!box.topper) continue;
    stand(mesh, { ...box, turn: box.turn + 0.5 });
    giftBox(mesh, top, box.topper, 'ivory', 'rose');
  }
  for (const tin of TINS) {
    stand(mesh, tin);
    giftTin(mesh, tin.size, tin.paper, tin.ribbon);
  }
  centre();
  const trunk = [[0.3, 0], [0.19, 0.12], [0.16, 0.5], [0.15, 1.76], [0, 1.76]];
  mesh.lathe([0, 0, 0], trunk, 'suede');
  for (const item of [...LAMPS, ...TRINKETS]) {
    stand(mesh, item);
    item.build(mesh);
  }
  centre();
  for (const side of [-0.1, 0.1]) {
    const [inner, outer] = [TRAIN.radius + side - 0.011, TRAIN.radius + side + 0.011];
    mesh.lathe([0, 0, 0], [[outer, 0], [outer, 0.024], [inner, 0.024], [inner, 0]], 'champagne', undefined, 120);
  }

  const train = mesh.indices.length;
  TRAIN.cars.forEach((cargo, i) => {
    stand(mesh, { angle: i * TRAIN.gap, radius: TRAIN.radius, turn: 0 });
    carriage(mesh, cargo);
  });

  const toys = mesh.indices.length;
  centre();
  const mound = Array.from({ length: 15 }, (_, i) => {
    const radius = 1.95 * (1 - i / 14) + 0.12;
    return [radius, snowMound(radius)];
  });
  mesh.lathe([0, 0, 0], mound, 'snow');
  stand(mesh, BEAR);
  bear(mesh);
  stand(mesh, NUTCRACKER);
  nutcracker(mesh);
  const fur = mesh.indices.length;
  const furry = mesh.indices.slice(toys).filter((index) => FURRY.has(mesh.data[index * VERTEX + 6]));
  return { data: new Float32Array(mesh.data), indices: new Uint32Array([...mesh.indices, ...furry]), train, toys, fur };
}

const fixed = (values) => values.map((value) => value.toFixed(3)).join(', ');
const ground = ({ angle, radius }) => [Math.cos(angle) * radius, Math.sin(angle) * radius];

/** 天空着色器画地面时要用：摆设的位置与影子大小、提灯的位置 */
export function propsGlsl() {
  const shadows = [...BOXES.map((box) => [box, Math.max(box.size[0], box.size[2]) * 1.5]), ...TINS.map((tin) => [tin, tin.size[0] * 1.5]), [BEAR, 0.5], [NUTCRACKER, 0.4]];
  const array = (type, name, count, items) => `const int ${count} = ${items.length};\nconst ${type} ${name}[${count}] = ${type}[](${items.map((item) => `${type}(${fixed(item)})`).join(', ')});`;
  return [array('vec2', 'LAMP', 'LAMPS', LAMPS.map(ground)), array('vec3', 'PROP', 'PROPS', shadows.map(([item, size]) => [...ground(item), size]))].join('\n');
}
