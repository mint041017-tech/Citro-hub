// 材质与主题配色。所有颜色都经由调色板进到着色器，换主题时整套一起换

/** 材质：底色三个数、镜面、金属度、绒面 */
const MATERIALS = {
  lacquer: [0.012, 0.011, 0.01, 0.9, 0, 0],
  blush: [0.86, 0.4, 0.48, 0.4, 0, 0],
  ivory: [0.6, 0.53, 0.43, 0.3, 0, 0],
  champagne: [0.72, 0.55, 0.34, 0.65, 0.35, 0],
  gold: [0.95, 0.66, 0.32, 0.8, 1, 0],
  rose: [0.55, 0.07, 0.16, 0.55, 0, 0.5],
  plush: [0.36, 0.24, 0.14, 0.05, 0, 1],
  suede: [0.55, 0.42, 0.29, 0.05, 0, 1],
  onyx: [0.004, 0.004, 0.004, 1, 0, 0],
  porcelain: [0.66, 0.56, 0.46, 0.55, 0, 0],
  fleece: [0.7, 0.68, 0.64, 0.05, 0, 1],
  snow: [0.8, 0.8, 0.84, 0.05, 0, 0],
  glow: [1, 0.8, 0.5, 0, 0, 0],
};
/** 会长绒毛的材质，绒毛有多长 */
const FUR = { plush: 0.036, suede: 0.013, fleece: 0.022 };

/** 材质名对应的编号，顶点里存的就是它 */
export const MATERIAL = Object.fromEntries(Object.keys(MATERIALS).map((name, i) => [name, i]));
/** 会长绒毛的材质编号 */
export const FURRY = new Set(Object.keys(FUR).map((name) => MATERIAL[name]));

/** 每套主题：colors 顺序与 shaders/palette.glsl 一致；surfaces 改掉几种材质的底色；card 是贺卡的配色 */
const THEMES = {
  rose: {
    colors: {
      gold: [1, 0.56, 0.18],
      champagne: [1, 0.8, 0.48],
      ivory: [1, 0.95, 0.86],
      platinum: [0.82, 0.88, 1],
      sapphire: [0.08, 0.34, 0.96],
      aurora: [0.16, 0.66, 1],
      rose: [0.94, 0.24, 0.6],
      blush: [1, 0.5, 0.62],
      nebula: [0.46, 0.16, 0.86],
      bauble: [0.94, 0.24, 0.6],
      baubleSoft: [1, 0.5, 0.62],
      bulbA: [1, 0.5, 0.62],
      bulbB: [0.94, 0.24, 0.6],
      nightLow: [0.0022, 0.001, 0.004],
      nightHigh: [0.0003, 0.0004, 0.002],
      gradeLow: [0.9, 0.92, 1.12],
      gradeHigh: [1.04, 1, 0.95],
    },
    surfaces: {},
    card: {
      ink: '#f4ead8',
      soft: 'rgb(244 234 216 / 0.6)',
      gold: '#d9b77e',
      glow: 'rgb(230 190 120 / 0.45)',
      paper: ['#4a1d33', '#210d19'],
      frame: 'rgb(217 183 126 / 0.5)',
    },
  },
  polar: {
    colors: {
      gold: [1, 0.84, 0.66],
      champagne: [1, 0.93, 0.84],
      ivory: [0.97, 0.99, 1],
      platinum: [0.84, 0.95, 1],
      sapphire: [0.05, 0.36, 0.62],
      aurora: [0.2, 0.86, 0.86],
      rose: [0.14, 0.6, 0.7],
      blush: [0.6, 0.92, 0.94],
      nebula: [0.5, 0.42, 0.9],
      bauble: [1, 0.5, 0.36],
      baubleSoft: [1, 0.8, 0.7],
      bulbA: [1, 0.72, 0.58],
      bulbB: [0.72, 0.92, 1],
      nightLow: [0.0012, 0.0026, 0.0034],
      nightHigh: [0.0009, 0.0008, 0.0028],
      gradeLow: [0.92, 1, 1.08],
      gradeHigh: [1.02, 1, 0.98],
    },
    surfaces: { blush: [0.96, 0.66, 0.54], rose: [0.1, 0.42, 0.46], gold: [0.9, 0.8, 0.66], champagne: [0.76, 0.78, 0.78], porcelain: [0.72, 0.7, 0.68] },
    card: {
      ink: '#eefafa',
      soft: 'rgb(238 250 250 / 0.6)',
      gold: '#e6d2b8',
      glow: 'rgb(190 235 235 / 0.42)',
      paper: ['#15424c', '#07181f'],
      frame: 'rgb(230 210 184 / 0.5)',
    },
  },
  frost: {
    colors: {
      gold: [0.78, 0.86, 1],
      champagne: [0.86, 0.92, 1],
      ivory: [0.96, 0.98, 1],
      platinum: [0.86, 0.92, 1],
      sapphire: [0.08, 0.28, 0.9],
      aurora: [0.3, 0.82, 1],
      rose: [0.28, 0.54, 1],
      blush: [0.64, 0.82, 1],
      nebula: [0.4, 0.34, 0.96],
      bauble: [0.32, 0.6, 1],
      baubleSoft: [0.86, 0.92, 1],
      bulbA: [0.62, 0.84, 1],
      bulbB: [0.76, 0.66, 1],
      nightLow: [0.0007, 0.0014, 0.0036],
      nightHigh: [0.0002, 0.0005, 0.0022],
      gradeLow: [0.92, 0.96, 1.12],
      gradeHigh: [0.98, 1, 1.04],
    },
    surfaces: { blush: [0.68, 0.78, 0.92], rose: [0.14, 0.24, 0.52], gold: [0.8, 0.83, 0.88], champagne: [0.74, 0.78, 0.86], ivory: [0.7, 0.74, 0.8], porcelain: [0.72, 0.76, 0.82] },
    card: {
      ink: '#eef3fb',
      soft: 'rgb(238 243 251 / 0.6)',
      gold: '#c5d3e8',
      glow: 'rgb(180 205 240 / 0.45)',
      paper: ['#1d2c4a', '#0a1022'],
      frame: 'rgb(197 211 232 / 0.5)',
    },
  },
  dream: {
    colors: {
      gold: [0.86, 0.7, 1],
      champagne: [0.92, 0.84, 1],
      ivory: [0.98, 0.95, 1],
      platinum: [0.86, 0.88, 1],
      sapphire: [0.22, 0.18, 0.96],
      aurora: [0.42, 0.62, 1],
      rose: [0.52, 0.22, 0.95],
      blush: [0.8, 0.62, 1],
      nebula: [0.74, 0.22, 0.92],
      bauble: [0.36, 0.42, 1],
      baubleSoft: [0.94, 0.74, 1],
      bulbA: [0.5, 0.86, 1],
      bulbB: [1, 0.52, 0.88],
      nightLow: [0.0018, 0.001, 0.0042],
      nightHigh: [0.0004, 0.0004, 0.0026],
      gradeLow: [0.96, 0.9, 1.14],
      gradeHigh: [1.02, 0.98, 1.02],
    },
    surfaces: { blush: [0.66, 0.56, 0.9], rose: [0.26, 0.16, 0.56], gold: [0.8, 0.74, 0.92], champagne: [0.76, 0.7, 0.88], ivory: [0.74, 0.7, 0.82], porcelain: [0.72, 0.68, 0.82] },
    card: {
      ink: '#f1edfb',
      soft: 'rgb(241 237 251 / 0.6)',
      gold: '#cbb8f0',
      glow: 'rgb(190 165 245 / 0.45)',
      paper: ['#2c1f55', '#110a26'],
      frame: 'rgb(203 184 240 / 0.5)',
    },
  },
  blossom: {
    colors: {
      gold: [1, 0.72, 0.64],
      champagne: [1, 0.86, 0.84],
      ivory: [1, 0.96, 0.95],
      platinum: [1, 0.9, 0.97],
      sapphire: [0.62, 0.3, 0.86],
      aurora: [0.74, 0.62, 1],
      rose: [1, 0.42, 0.66],
      blush: [1, 0.7, 0.82],
      nebula: [0.8, 0.46, 0.92],
      bauble: [1, 0.46, 0.68],
      baubleSoft: [1, 0.84, 0.92],
      bulbA: [1, 0.78, 0.88],
      bulbB: [0.86, 0.72, 1],
      nightLow: [0.0046, 0.0018, 0.0042],
      nightHigh: [0.0016, 0.0007, 0.0026],
      gradeLow: [1.04, 0.93, 1.06],
      gradeHigh: [1.04, 0.98, 1],
    },
    surfaces: { blush: [0.95, 0.66, 0.76], rose: [0.92, 0.34, 0.54], gold: [0.95, 0.7, 0.66], champagne: [0.9, 0.78, 0.84], ivory: [0.86, 0.8, 0.8], porcelain: [0.78, 0.66, 0.64] },
    card: {
      ink: '#fff1f5',
      soft: 'rgb(255 241 245 / 0.65)',
      gold: '#f0b8c4',
      glow: 'rgb(255 170 200 / 0.45)',
      paper: ['#7a3658', '#3a1730'],
      frame: 'rgb(240 184 196 / 0.5)',
    },
  },
};

const DEFAULT = 'rose';
const COLORS = Object.keys(THEMES[DEFAULT].colors).length;
const WHITE = [1, 1, 1];

const blend = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const dim = (color, by) => color.map((value) => value * by);
const squared = (color) => color.map((value) => value * value);
/** 提到最亮，只留色相 */
const vivid = (color) => {
  const peak = Math.max(...color, 0.02);
  return color.map((value) => value / peak);
};
/** 整体偏向某个颜色的调色系数 */
const tint = (color, amount) => {
  const mean = (color[0] + color[1] + color[2]) / 3;
  return color.map((value) => 1 + (value - mean) * amount);
};
const hex = (color) =>
  '#' +
  color
    .map((value) =>
      Math.round(Math.min(1, Math.max(0, value)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
const css = (color, alpha) => `rgb(${color.map((value) => Math.round(value)).join(' ')} / ${alpha})`;

/** 由树、灯光、点缀、天空四个主色推出整套配色；写法不对返回 null */
function customTheme(palette) {
  const keys = String(palette ?? '').split(',');
  if (keys.length !== 4 || !keys.every((key) => /^#[0-9a-f]{6}$/i.test(key))) return null;
  const [tree, light, accent, sky] = keys.map((key) => [1, 3, 5].map((at) => parseInt(key.slice(at, at + 2), 16) / 255));
  const [treeHue, lightHue, accentHue, skyHue] = [tree, light, accent, sky].map(vivid);
  const champagne = blend(lightHue, WHITE, 0.35);
  const ivory = blend(lightHue, WHITE, 0.8);
  const warmWhite = blend(WHITE, lightHue, 0.08);
  const paleGold = blend(lightHue, WHITE, 0.45);
  return {
    colors: {
      gold: lightHue,
      champagne,
      ivory,
      platinum: blend(skyHue, WHITE, 0.75),
      sapphire: squared(skyHue),
      aurora: skyHue,
      rose: blend(tree, treeHue, 0.45),
      blush: blend(treeHue, WHITE, 0.3),
      nebula: dim(vivid(blend(squared(skyHue), squared(treeHue), 0.5)), 0.86),
      bauble: accent,
      baubleSoft: blend(accentHue, champagne, 0.45),
      bulbA: blend(accentHue, WHITE, 0.15),
      bulbB: blend(accentHue, lightHue, 0.5),
      nightLow: vivid(blend(squared(treeHue), squared(skyHue), 0.5)).map((value) => 6e-4 + value * 0.0034),
      nightHigh: vivid(squared(skyHue)).map((value) => 2e-4 + value * 0.0018),
      gradeLow: tint(skyHue, 0.3),
      gradeHigh: tint(lightHue, 0.1),
    },
    surfaces: {
      blush: dim(blend(treeHue, WHITE, 0.25), 0.8),
      rose: dim(tree, 0.55),
      gold: dim(lightHue, 0.95),
      champagne: dim(champagne, 0.72),
      ivory: dim(ivory, 0.62),
    },
    card: {
      ink: hex(warmWhite),
      soft: css(dim(warmWhite, 255), 0.6),
      gold: hex(dim(paleGold, 0.86)),
      glow: css(dim(blend(lightHue, WHITE, 0.3), 255), 0.45),
      paper: [hex(dim(tree, 0.3)), hex(dim(tree, 0.1))],
      frame: css(dim(paleGold, 220), 0.5),
    },
    css: { '--gold': hex(dim(paleGold, 0.88)), '--sky-a': `${hex(skyHue)}24`, '--sky-b': `${hex(treeHue)}1a` },
  };
}

/** 主题对应的调色板数据（交给着色器）、贺卡配色与界面颜色 */
export function themeOf(name, palette) {
  const theme = (name === 'custom' && customTheme(palette)) || THEMES[name] || THEMES[DEFAULT];
  const data = new Float32Array((COLORS + Object.keys(MATERIALS).length) * 4);
  Object.values(theme.colors).forEach((color, i) => data.set(color, i * 4));
  Object.entries(MATERIALS).forEach(([material, [r, g, b, gloss]], i) => data.set([...(theme.surfaces[material] ?? [r, g, b]), gloss], (COLORS + i) * 4));
  return { data, card: theme.card, css: theme.css };
}

const names = Object.keys(MATERIALS);
const glslArray = (type, name, values) => `const ${type} ${name}[${values.length}] = ${type}[](${values.join(', ')});`;

/** 着色器里按材质编号取的常量 */
export const materialGlsl = {
  finish: [
    glslArray(
      'vec2',
      'FINISH',
      names.map((name) => `vec2(${MATERIALS[name].slice(4).map((value) => value.toFixed(3)).join(', ')})`),
    ),
    `const int MATERIAL_SNOW = ${MATERIAL.snow};`,
    `const int MATERIAL_GLOW = ${MATERIAL.glow};`,
  ].join('\n'),
  fur: glslArray('float', 'FUR', names.map((name) => (FUR[name] ?? 0).toFixed(3))),
};
