// 树下的摆设：抱着礼物的小熊、胡桃夹子、提灯、蜡烛、拐杖糖、松果与小火车
// 都以自己脚下为原点搭，y = 0 是地面，脸朝 +z；放在哪里由 decor.js 决定
// plush、suede、fleece 三种材质会由着色器长出绒毛

import { rotateAround } from './math.js';

export function bear(mesh) {
  const tilt = (angle) => (v) => rotateAround(v, [0, 0, 1], angle);

  mesh.ellipsoid([0, 0.38, 0], [0.28, 0.33, 0.25], 'plush');
  mesh.ellipsoid([0, 0.36, 0.09], [0.19, 0.22, 0.175], 'suede');

  // 头：脑袋、两颊、嘴筒，鼻子下面一道人字缝线
  mesh.ellipsoid([0, 0.88, 0.03], [0.25, 0.225, 0.22], 'plush');
  mesh.ellipsoid([0, 0.815, 0.2], [0.108, 0.08, 0.09], 'suede');
  mesh.ellipsoid([0, 0.858, 0.292], [0.04, 0.027, 0.024], 'onyx');
  mesh.ellipsoid([0, 0.815, 0.302], [0.005, 0.024, 0.006], 'onyx');

  for (const side of [-1, 1]) {
    mesh.ellipsoid([side * 0.1, 0.82, 0.12], [0.1, 0.085, 0.1], 'plush');
    mesh.ellipsoid([side * 0.022, 0.79, 0.298], [0.026, 0.005, 0.006], 'onyx', tilt(side * 0.5));
    mesh.ellipsoid([side * 0.09, 0.915, 0.243], [0.03, 0.032, 0.024], 'onyx');
    mesh.ellipsoid([side * 0.09 - 0.008, 0.927, 0.264], [0.009, 0.009, 0.006], 'ivory');
    mesh.ellipsoid([side * 0.19, 1.05, 0], [0.085, 0.085, 0.045], 'plush');
    mesh.ellipsoid([side * 0.19, 1.05, 0.03], [0.05, 0.05, 0.024], 'suede');

    // 胳膊往前抱住礼物
    mesh.ellipsoid([side * 0.27, 0.5, 0.1], [0.085, 0.19, 0.09], 'plush', (v) => rotateAround(rotateAround(v, [0, 0, 1], side * 0.3), [1, 0, 0], -0.75));
    mesh.ellipsoid([side * 0.17, 0.4, 0.27], [0.078, 0.07, 0.085], 'plush');

    // 腿朝前伸，脚底一大三小四块肉垫
    mesh.ellipsoid([side * 0.18, 0.12, 0.22], [0.115, 0.115, 0.2], 'plush');
    mesh.ellipsoid([side * 0.18, 0.125, 0.41], [0.088, 0.092, 0.025], 'suede');
    mesh.ellipsoid([side * 0.18, 0.105, 0.436], [0.038, 0.032, 0.012], 'blush');
    for (const toe of [-1, 0, 1])
      mesh.ellipsoid([side * 0.18 + toe * 0.036, 0.165 - Math.abs(toe) * 0.012, 0.436], [0.014, 0.015, 0.01], 'blush');
  }

  // 抱着的小礼物
  mesh.box([0, 0.4, 0.33], [0.095, 0.085, 0.075], 0.012, 'ivory');
  mesh.box([0, 0.4, 0.33], [0.016, 0.089, 0.079], 0.004, 'gold');
  mesh.box([0, 0.4, 0.33], [0.099, 0.016, 0.079], 0.004, 'gold');
  mesh.bow([0, 0.495, 0.33], [1, 0, 0], 0.05, 'gold');

  // 围巾：绕颈一圈，一头垂在胸前
  mesh.band([0, 0.675, 0.03], [1, 0, 0], [0, 0, 1], [0.225, 0.205], 0.05, 0.034, 'rose');
  mesh.ellipsoid([0.13, 0.575, 0.225], [0.05, 0.12, 0.022], 'rose', tilt(0.18));
  mesh.ellipsoid([0.152, 0.478, 0.235], [0.05, 0.014, 0.024], 'gold', tilt(0.18));

  // 圣诞帽：帽身向一侧垂下，帽口和帽尖是一圈绒球
  const cap = tilt(0.14);
  mesh.lathe([-0.02, 1.06, 0.01], [[0.165, 0], [0.16, 0.05], [0.135, 0.12, 0.01], [0.105, 0.185, 0.035], [0.074, 0.235, 0.08], [0.045, 0.262, 0.135], [0.02, 0.262, 0.18], [0, 0.258, 0.195]], 'rose', cap);
  mesh.ellipsoid([-0.02, 1.075, 0.01], [0.185, 0.042, 0.175], 'fleece', cap);
  mesh.ellipsoid([0.15, 1.33, 0.01], [0.05, 0.05, 0.05], 'fleece');
}

export function nutcracker(mesh) {
  const tilt = (angle) => (v) => rotateAround(v, [0, 0, 1], angle);

  mesh.lathe([0, 0, 0], [[0.25, 0], [0.262, 0.015], [0.255, 0.04], [0.225, 0.05], [0.215, 0.072], [0, 0.075]], 'gold');

  for (const side of [-1, 1]) {
    // 长靴、马裤
    mesh.lathe([side * 0.082, 0.07, 0], [[0.07, 0], [0.074, 0.02], [0.06, 0.06], [0.056, 0.15], [0.068, 0.205], [0.066, 0.216], [0.05, 0.218]], 'lacquer');
    mesh.ellipsoid([side * 0.082, 0.1, 0.05], [0.056, 0.034, 0.088], 'lacquer');
    mesh.cylinder([side * 0.082, 0.272, 0], 0.071, 0.014, 'gold');
    mesh.lathe([side * 0.078, 0, 0], [[0.052, 0.27], [0.06, 0.32], [0.07, 0.4], [0.07, 0.47]], 'ivory');

    // 袖子、袖口、白手套
    mesh.lathe([side * 0.215, 0, 0], [[0.044, 0.56], [0.05, 0.62], [0.048, 0.7], [0.06, 0.81], [0.052, 0.87], [0, 0.9]], 'rose');
    mesh.cylinder([side * 0.215, 0.555, 0], 0.056, 0.05, 'gold');
    mesh.ellipsoid([side * 0.215, 0.53, 0.012], [0.043, 0.048, 0.046], 'ivory');

    // 肩章带一圈流苏
    mesh.ellipsoid([side * 0.195, 0.89, 0], [0.08, 0.026, 0.084], 'gold');
    for (let i = 0; i < 7; i++) {
      const a = (i / 6 - 0.5) * Math.PI;
      mesh.cylinder([side * (0.2 + 0.068 * Math.cos(a)), 0.835, 0.074 * Math.sin(a)], 0.008, 0.05, 'gold');
    }

    // 五官
    mesh.ellipsoid([side * 0.048, 1.105, 0.12], [0.025, 0.023, 0.016], 'ivory');
    mesh.ellipsoid([side * 0.046, 1.104, 0.134], [0.012, 0.014, 0.007], 'onyx');
    mesh.ellipsoid([side * 0.05, 1.137, 0.127], [0.03, 0.007, 0.01], 'onyx', tilt(side * -0.18));
    mesh.ellipsoid([side * 0.078, 1.058, 0.11], [0.026, 0.022, 0.018], 'blush');
    mesh.ellipsoid([side * 0.046, 1.043, 0.138], [0.05, 0.016, 0.02], 'fleece', tilt(side * 0.3));
  }

  // 上衣收腰、下摆张开，两排扣子之间横着饰带
  mesh.lathe([0, 0, 0], [[0.185, 0.435], [0.186, 0.45], [0.155, 0.56], [0.148, 0.6], [0.165, 0.7], [0.18, 0.82], [0.17, 0.89], [0.125, 0.935], [0.07, 0.95]], 'rose');
  mesh.cylinder([0, 0.434, 0], 0.189, 0.016, 'gold');
  mesh.cylinder([0, 0.555, 0], 0.16, 0.046, 'lacquer');
  mesh.box([0, 0.578, 0.158], [0.034, 0.03, 0.01], 0.005, 'gold');
  for (const [y, z] of [[0.665, 0.153], [0.74, 0.164], [0.815, 0.173]]) {
    mesh.box([0, y, z], [0.055, 0.006, 0.008], 0.003, 'gold');
    for (const side of [-1, 1]) mesh.ellipsoid([side * 0.058, y, z - 0.004], [0.015, 0.015, 0.012], 'gold');
  }

  // 头：木雕的方脸、一排牙、八字胡与大胡子
  mesh.lathe([0, 0, 0], [[0.095, 0.93], [0.122, 0.965], [0.134, 1.04], [0.132, 1.12], [0.126, 1.16]], 'porcelain');
  mesh.ellipsoid([0, 1.08, 0.148], [0.02, 0.03, 0.03], 'porcelain');
  mesh.box([0, 1.012, 0.126], [0.044, 0.014, 0.012], 0.004, 'ivory');
  mesh.ellipsoid([0, 0.945, 0.1], [0.088, 0.075, 0.05], 'fleece');
  mesh.ellipsoid([0, 1.04, -0.045], [0.155, 0.105, 0.105], 'fleece');

  // 高筒军帽：上口略张，金边、帽徽、羽饰
  mesh.lathe([0, 0, 0], [[0.146, 1.135], [0.15, 1.15], [0.142, 1.28], [0.158, 1.44], [0.16, 1.455], [0.15, 1.465], [0, 1.468]], 'lacquer');
  mesh.cylinder([0, 1.14, 0], 0.154, 0.036, 'gold');
  mesh.cylinder([0, 1.43, 0], 0.164, 0.02, 'gold');
  mesh.ellipsoid([0, 1.143, 0.12], [0.112, 0.012, 0.075], 'lacquer');
  mesh.ellipsoid([0, 1.3, 0.14], [0.036, 0.048, 0.014], 'gold');
  mesh.ellipsoid([0, 1.3, 0.152], [0.018, 0.025, 0.008], 'rose');
  mesh.ellipsoid([0, 1.545, 0.09], [0.038, 0.105, 0.038], 'fleece');

  // 右手拄着权杖
  mesh.cylinder([0.215, 0.07, 0.062], 0.012, 0.98, 'gold');
  mesh.ellipsoid([0.215, 1.08, 0.062], [0.036, 0.036, 0.036], 'rose');
  mesh.ellipsoid([0.215, 1.045, 0.062], [0.026, 0.01, 0.026], 'gold');
}

/** 提灯：铜框、尖顶、里面一支点着的蜡烛 */
export function lantern(mesh) {
  mesh.box([0, 0.03, 0], [0.15, 0.03, 0.15], 0.012, 'gold');
  for (const x of [-1, 1]) for (const z of [-1, 1]) mesh.cylinder([x * 0.12, 0.05, z * 0.12], 0.011, 0.36, 'gold');
  mesh.box([0, 0.415, 0], [0.145, 0.014, 0.145], 0.008, 'gold');
  mesh.lathe([0, 0.425, 0], [[0.16, 0], [0.1, 0.07], [0.05, 0.11], [0.03, 0.14], [0, 0.145]], 'gold');
  mesh.band([0, 0.62, 0], [1, 0, 0], [0, 1, 0], [0.055, 0.055], 0.007, 0.007, 'gold');
  candle(mesh, 0, 0, 0.06, 0.055, 0.15);
}

/** 一支蜡烛：烛身和一点火苗 */
function candle(mesh, x, z, base, radius, height) {
  mesh.cylinder([x, base, z], radius, height, 'ivory');
  mesh.ellipsoid([x, base + height + 0.045, z], [0.024, 0.055, 0.024], 'glow');
}

export function candles(mesh) {
  candle(mesh, 0, 0, 0, 0.07, 0.34);
  candle(mesh, 0.17, 0.06, 0, 0.06, 0.2);
  candle(mesh, -0.05, 0.17, 0, 0.055, 0.12);
}

/** 插在雪里的拐杖糖，一节红一节白 */
export function candyCane(mesh) {
  const path = Array.from({ length: 13 }, (_, i) => [0, i * 0.05, 0]);
  for (let i = 1; i <= 9; i++) {
    const turn = (i / 9) * Math.PI * 1.08;
    path.push([0.1 - 0.1 * Math.cos(turn), 0.6 + 0.1 * Math.sin(turn), 0]);
  }
  mesh.tube(path, 0.033, (part) => (part % 4 < 2 ? 'rose' : 'ivory'));
}

/** 松果：一圈圈鳞片收成尖 */
export function pinecone(mesh) {
  const lying = (v) => rotateAround(v, [0, 0, 1], 1.25);
  const rows = Array.from({ length: 19 }, (_, i) => {
    const up = i / 18;
    return [0.085 * Math.sin(Math.PI * Math.min(1, 0.12 + up * 0.88)) ** 0.7 * (i % 2 ? 1 : 0.74), up * 0.21 - 0.1];
  });
  mesh.lathe([0, 0.075, 0], rows, 'suede', lying);
}

/** 小火车的一节：车头朝 +x。cargo 是这节装的东西 */
export function carriage(mesh, cargo) {
  for (const x of [-0.13, 0.13]) for (const z of [-0.105, 0.105]) mesh.band([x, 0.075, z], [1, 0, 0], [0, 1, 0], [0.045, 0.045], 0.014, 0.018, 'onyx');
  mesh.box([0, 0.125, 0], [0.225, 0.022, 0.115], 0.01, 'gold');
  if (cargo === 'engine') {
    const along = (v) => [v[1], v[0], v[2]];
    mesh.lathe([0.02, 0.235, 0], [[0, -0.02], [0.088, -0.02], [0.088, 0.17], [0.07, 0.195], [0, 0.2]].reverse(), 'rose', along);
    mesh.box([-0.12, 0.27, 0], [0.09, 0.13, 0.11], 0.015, 'rose');
    mesh.box([-0.12, 0.412, 0], [0.112, 0.014, 0.13], 0.01, 'gold');
    for (const z of [-0.113, 0.113]) mesh.box([-0.12, 0.31, z], [0.045, 0.04, 0.004], 0.003, 'glow');
    mesh.lathe([0.15, 0.31, 0], [[0.026, 0], [0.026, 0.06], [0.048, 0.1], [0.036, 0.105], [0, 0.105]], 'gold');
    mesh.ellipsoid([0.232, 0.245, 0], [0.018, 0.034, 0.034], 'glow');
    return;
  }
  mesh.box([0, 0.2, 0], [0.2, 0.062, 0.105], 0.012, cargo === 'gifts' ? 'champagne' : 'rose');
  mesh.box([0, 0.262, 0], [0.208, 0.01, 0.112], 0.006, 'gold');
  if (cargo === 'gifts') {
    mesh.box([-0.09, 0.31, 0], [0.07, 0.05, 0.07], 0.01, 'blush');
    mesh.box([-0.09, 0.31, 0], [0.013, 0.053, 0.073], 0.003, 'gold');
    mesh.box([0.075, 0.33, 0.005], [0.06, 0.07, 0.06], 0.01, 'ivory');
    mesh.box([0.075, 0.33, 0.005], [0.012, 0.073, 0.063], 0.003, 'rose');
  } else {
    for (const [x, z, hue] of [[-0.12, 0, 'gold'], [-0.02, 0.03, 'blush'], [0.08, -0.02, 'ivory'], [0.14, 0.035, 'gold'], [0.02, -0.05, 'champagne']]) mesh.ellipsoid([x, 0.295, z], [0.05, 0.05, 0.05], hue);
  }
}
