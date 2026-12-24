#include <shells>
/** 已经炸开的有几朵，排在最前面 */
uniform int uBurstShells;

/** 开头这几秒写年份，写着的时候不放别的，免得盖住字 */
const float SHOW = 7.0;

/** 年份：细密的光点拼成手写体数字。以树为中心，左右两半紧挨着树身。p 是屏幕位置 */
vec3 yearLights(vec2 p, float px) {
  float clock = mod(uTime, CYCLE) - 1.2;
  if (clock < 0.0 || clock > SHOW) return vec3(0.0);
  bool wide = uAspect > 0.95;
  p.x -= (uStar.x - 0.5) * uAspect;
  float side = p.x < 0.0 ? -1.0 : 1.0;
  // 贴图左半是前两位、右半是后两位，每半幅 1.6 比 1，数字居中约占六成宽
  float tall = wide ? 0.21 : 0.27 * uAspect;
  // 竖屏的标题在树的上方，数字放低一些
  float level = wide ? 0.8 : clamp(uStar.y - 0.08, 0.55, 0.65);
  // 树尖往下多远，树身就有多宽
  float tree = 0.36 * max(uStar.y - level + 0.25 * tall, 0.0);
  vec2 centre = vec2(side * min(tree + 0.61 * tall, 0.5 * uAspect - 0.5 * tall), level);
  float open = 1.0 - exp(-clock * 2.6);
  float drop = max(clock - 5.0, 0.0);
  vec2 q = p - centre;
  vec3 glow = mix(ROSE, NEBULA, 0.4) * 0.07 * exp(-dot(q, q) / (tall * tall * 0.3)) * open * exp(-drop * 1.4);
  glow += IVORY * 0.4 * exp(-clock * 6.0) * exp(-dot(q, q) / 0.005);
  q.y += 0.012 * drop * drop;
  q /= 0.3 + 0.7 * open;
  float unit = max(tall / 34.0, 3.4 * px);
  vec2 grid = q / unit;
  grid.x += 0.5 * mod(floor(grid.y), 2.0);
  vec2 cell = floor(grid);
  vec2 at = (cell + 0.5 - vec2(0.5 * mod(cell.y, 2.0), 0.0)) * unit / vec2(tall * 1.6, tall) + 0.5;
  if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) return glow;
  float ink = textureLod(uYear, vec2((at.x + step(0.0, side)) * 0.5, 1.0 - at.y), 0.0).r;
  float own = hash(cell + side * 40.0);
  vec2 d = (fract(grid) - 0.5) * unit;
  float w = max(unit * 0.24, 0.9 * px);
  float dot_ = exp(-dot(d, d) / (w * w));
  float twinkle = 0.78 + 0.22 * sin(uTime * (2.0 + own * 2.5) + own * 40.0);
  vec3 hue = mix(mix(GOLD, CHAMPAGNE, 0.6), mix(ROSE, BLUSH, 0.55), smoothstep(0.75, 0.15, at.y + 0.2 * own));
  return glow + hue * (0.24 + 2.1 * dot_) * smoothstep(0.35, 0.6, ink) * twinkle * open * exp(-drop * (0.8 + own * 1.4));
}

/** 绽开那一下照亮楼群、江面和雪地；之后随着花一起暗下去 */
vec3 flashes(float x) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < uBurstShells; i++) {
    Shell s = SHELL[i];
    float d = (x - s.at.x) / 0.5;
    sum += mix(s.hue, NEBULA, 0.35) * s.blaze * exp(-d * d) * s.size * 2.4;
  }
  return sum;
}

/** 花心的一团光和散在空中的薄烟 */
vec3 halos(vec2 p) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < uBurstShells; i++) {
    Shell s = SHELL[i];
    vec2 d = (p - s.at + vec2(0.0, 0.02 * s.age)) / s.size;
    float r = dot(d, d);
    sum += s.hue * (0.55 * exp(-r * 9.0 - s.age * 7.0) + 0.05 * exp(-r * 1.3) * s.blaze);
    sum += mix(s.hue, NEBULA, 0.6) * 0.012 * exp(-r * 0.9) * smoothstep(0.2, 1.2, s.age) * exp(-s.age * 0.55);
  }
  return sum;
}

/** 水里没有第二朵烟花，只有一道被波纹揉碎的光：跟着天上的那朵一起亮、一起灭 */
vec3 gleams(float x, float depth, float wave, float glint) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < uBurstShells; i++) {
    Shell s = SHELL[i];
    float d = (x - s.at.x + wave * 0.05 * (0.4 + depth * 6.0)) / (s.size * 0.42 + depth * 0.25);
    sum += s.hue * s.blaze * exp(-d * d) * s.size;
  }
  return sum * (0.12 + 1.5 * glint) * exp(-depth * 5.0);
}

/** 一格一条界线，左右错开，楼才有宽有窄 */
float lot(float cell, float seed) {
  return cell + 0.5 + 0.55 * (hash(vec2(cell, seed + 9.0)) - 0.5);
}

/** 一排楼。size 是平均的楼宽，tall 是最高的楼，fade 是融进雾里多少 */
vec3 towers(vec3 c, float x, float up, float px, float size, float tall, float seed, float fade, vec3 haze, vec3 flash) {
  if (up > tall * 1.35) return c;
  float slot = x / size;
  float cell = floor(slot);
  if (slot < lot(cell, seed)) cell -= 1.0;
  float left = lot(cell, seed);
  float w = (lot(cell + 1.0, seed) - left) * size;
  float u = (slot - left) * size / w - 0.5;
  float rank = hash(vec2(cell, seed));
  float style = hash(vec2(cell, seed + 3.0));
  float tone = hash(vec2(cell, seed + 5.0));
  float height = tall * (0.3 + 0.7 * rank * rank) * (0.5 + 0.6 * noise1(cell * 0.27 + seed));
  float half_ = 0.47;
  float ax = abs(u);

  // 屋顶的样子：层层收进的老派高楼、斜切的玻璃楼、方正带机房的写字楼、收尖的塔楼
  float roof = height;
  if (style < 0.34) {
    roof = ax < 0.15 ? height * 1.06 : ax < 0.28 ? height * 0.94 : ax < 0.39 ? height * 0.8 : height * 0.62;
  } else if (style < 0.55) {
    roof = height * (1.0 - 0.16 * (style < 0.45 ? u + 0.5 : 0.5 - u));
  } else if (style < 0.82) {
    roof += 0.0045 * step(abs(u - 0.14), 0.13) + 0.0025 * step(abs(u + 0.2), 0.08);
  } else {
    roof = height * (1.0 - 1.5 * max(ax - 0.12, 0.0) * step(0.0, ax));
    half_ = 0.4;
  }
  float mast = height * 1.06 + 0.02 + 0.014 * tone;
  bool spire = rank > 0.62 && (style < 0.34 || style > 0.82);
  float edge = 0.75 * px / w;
  float body = (1.0 - smoothstep(half_ - edge, half_ + edge, ax)) * (1.0 - smoothstep(-0.7 * px, 0.7 * px, up - roof));
  float needle = spire ? (1.0 - smoothstep(0.4 * px, 1.3 * px, ax * w)) * step(up, mast) * step(height * 0.9, up) : 0.0;

  // 墙面分成受光和背光两面，底下映着街灯，楼顶沉进夜色；竖向的窗间柱压出一道道细纹
  float turn = 0.34 * (tone - 0.5);
  float facing = mix(0.5, 1.0, smoothstep(edge, -edge, (u - turn) * (rank > 0.5 ? 1.0 : -1.0)));
  float rise = clamp(up / height, 0.0, 1.0);
  vec3 stone = mix(mix(SAPPHIRE, NEBULA, tone) * 0.03, mix(ROSE, NEBULA, 0.5) * 0.034, step(0.6, tone));
  vec3 wall = stone * facing * (0.55 + 0.35 * rise) + mix(GOLD, BLUSH, 0.4) * 0.05 * exp(-up * 34.0);
  vec2 bay = vec2(u * w / 0.0044, up / 0.0058);
  float crisp = clamp(1.6 - px / 0.0024, 0.0, 1.0);
  wall *= 1.0 - 0.22 * crisp * smoothstep(0.3, 0.46, abs(fract(bay.x) - 0.5));
  wall += flash * facing * (0.05 + 0.09 * rise);

  // 窗灯：一层里常常连着几间一起亮，深夜多半是暗的；偶尔有整层加班的
  vec2 room = floor(bay);
  vec2 pane = abs(fract(bay) - 0.5);
  float busy = hash(vec2(room.y + seed * 3.0, cell));
  float run = hash(vec2(floor(room.x / 3.0) + cell * 5.0, room.y + seed));
  float each = hash(room + cell * 13.0 + seed);
  float on = step(0.955, busy) + step(0.7, run) * step(0.35, each) + step(0.9, each);
  float glass = smoothstep(0.42, 0.3, pane.x) * smoothstep(0.4, 0.26, pane.y);
  vec3 lamp = each > 0.93 ? mix(AURORA, PLATINUM, 0.4) : mix(mix(GOLD, CHAMPAGNE, 0.5), BLUSH, 0.4 * run);
  float inside = step(ax, half_ - 0.06) * step(up, roof - 0.005) * step(0.006, up);
  vec3 lights = lamp * min(on, 1.0) * mix(0.3, glass, crisp) * inside * (0.05 + 0.2 * each * each) * mix(0.7, 1.0, facing);
  // 楼冠的轮廓灯，缓缓地换着亮
  float crown = step(0.66, tone) * exp(-abs(up - roof + 0.0015) / 0.0011) * step(ax, half_) * step(0.55, abs(style - 0.445) / 0.105 * 0.55 + step(0.55, style) + step(style, 0.34));
  lights += mix(ROSE, AURORA, 0.5 + 0.5 * sin(cell * 2.0 + uTime * 0.35)) * crown * 0.2;

  vec3 col = mix(wall + lights, haze, fade * (1.0 - 0.45 * rise));
  c = mix(c, col, max(body, needle * 0.8) * gLand);
  // 塔尖的航空灯，一明一灭
  vec2 tip = vec2(u * w, up - mast);
  if (spire) c += vec3(1.0, 0.16, 0.14) * exp(-dot(tip, tip) / (4.0 * px * px)) * (0.15 + 0.85 * pow(0.5 + 0.5 * sin(uTime * 1.9 + cell * 2.4), 6.0)) * (1.0 - fade) * gLand;
  return c;
}

/** 江边的摩天轮：细细的轮辐和一圈慢慢转的彩灯 */
vec3 wheel(vec3 c, vec2 p, float px) {
  const float R = 0.062;
  p -= vec2(0.0, R + 0.012);
  float r = length(p);
  if (r > R * 1.7) return c;
  float a = atan(p.y, p.x) + uTime * 0.05;
  float w = max(0.0007, 0.7 * px);
  float spoke = abs(fract(a / 6.2831853 * 20.0) - 0.5) * 6.2831853 / 20.0 * r;
  spoke = (0.5 * 6.2831853 / 20.0 * r) - spoke;
  float frame = exp(-pow((r - R) / w, 2.0)) + 0.7 * exp(-pow((r - R * 0.9) / w, 2.0)) + 0.35 * exp(-pow(spoke / w, 2.0)) * step(r, R);
  float legs = exp(-pow((abs(p.x) + p.y * 0.42) / (w * 1.4), 2.0)) * step(p.y, 0.0) * step(-R - 0.012, p.y);
  vec3 hue = mix(ROSE, mix(AURORA, NEBULA, 0.4), 0.5 + 0.5 * sin(a * 2.0 - uTime * 0.6));
  c += (hue * frame * 0.16 + mix(PLATINUM, ROSE, 0.5) * 0.05 * legs) * gLand;
  // 轿厢
  float slot = (floor(a / 6.2831853 * 20.0) + 0.5) / 20.0 * 6.2831853 - uTime * 0.05;
  vec2 cab = p - vec2(cos(slot), sin(slot)) * R * 1.05;
  c += mix(CHAMPAGNE, hue, 0.4) * exp(-dot(cab, cab) / (w * w * 5.0)) * 0.5 * gLand;
  return c + hue * 0.012 * exp(-r * r / (R * R * 0.8)) * gLand;
}

/** 对岸的城：远处的高楼融在雾里，近处的矮楼压在前面，江边一排路灯 */
vec3 city(vec3 c, float x, float up, float px, vec3 flash) {
  vec3 haze = mix(mix(SAPPHIRE, NEBULA, 0.6), ROSE, 0.25) * 0.05 + GOLD * 0.004;
  c += haze * 0.8 * exp(-up * 8.0) * gLand;
  c = towers(c, x + 0.013, up, px, 0.034, 0.2, 21.0, 0.6, haze, flash * 0.6);
  c += haze * 0.35 * exp(-up * 16.0) * gLand;
  c = towers(c, x, up, px, 0.043, 0.155, 47.0, 0.24, haze, flash);
  c = wheel(c, vec2(x - 0.47, up), px);
  c += haze * 0.4 * exp(-up * 26.0) * gLand;
  c = towers(c, x + 0.02, up, px, 0.052, 0.075, 83.0, 0.08, haze, flash);
  float post = (fract(x / 0.021) - 0.5) * 0.021;
  vec2 lamp = vec2(post, up - 0.0055);
  c += mix(GOLD, CHAMPAGNE, 0.5) * (0.5 * exp(-dot(lamp, lamp) / (2.6 * px * px)) + 0.05 * exp(-up * 70.0)) * gLand;
  return c;
}

vec3 fireworkScene(vec3 c, vec2 p, float x, float up, vec2 at, float reach) {
  bool river = up < 0.0;
  float px = gPixel;
  // 烟花贴着屏幕，不随树转
  float still = x - uYaw * 0.045;
  vec3 flash = flashes(still);
  if (!river) {
    c += (halos(vec2(still, up)) + yearLights(p, gPixel * uScale) + flash * 0.022 * exp(-up * 2.2)) * gLand;
    return city(c, x, up, px, flash);
  }
  // 江面：楼影只在对岸脚下，灯火被波纹拉成一条条；近处是结了薄冰的雪岸
  float depth = -up;
  float far = smoothstep(14.0, 40.0, reach);
  float slow = vnoise(at * vec2(0.5, 1.7) + vec2(uTime * 0.12, uTime * 0.5));
  float fast = vnoise(at * vec2(1.3, 5.5) - vec2(uTime * 0.2, uTime * 0.9));
  float wave = slow + 0.6 * fast - 0.8;
  float quay = smoothstep(105.0, 78.0, dot(at, at) + 9.0 * wave);
  vec3 col = vec3(0.0);
  if (quay < 1.0) {
    float glint = smoothstep(0.52, 0.82, 0.5 * slow + 0.5 * fast);
    float seen = max(depth * mix(1.0, 0.8, far) + wave * 0.016, 0.0);
    vec3 water = mix(NIGHT_LOW * 1.5, city(NIGHT_LOW, x + wave * 0.005, seen, px * 2.2, flash) * (0.35 + 0.5 * glint + 0.2 * slow), exp(-depth * 6.5));
    col += (water + gleams(still, depth, wave, glint) + flash * 0.012) * (1.0 - quay);
  }
  if (quay > 0.0) col += snowfield(at, reach, mix(PLATINUM, NEBULA, 0.5) * 0.032 + flash * 0.035) * quay;
  return mix(c, col, gLand);
}
