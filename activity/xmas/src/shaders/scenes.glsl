// 背景场景：画在星空之后、树的光之前。各场景的画法在 scene-*.glsl，这里是共用的噪声、地面与远景
// 颜色取自主题调色板，换主题时场景跟着换色。PLACE：0 星夜 1 极光 2 小镇 3 雪景 4 烟花
// 每个场景编译成单独的程序，选到时才编译；全放在一起的话，Windows 上的驱动要编译很久
// 地面是真实相机下的水平面，与树、礼物、玩偶同一个高度；远景立在树后 SHORE 处的地面上，大小与离镜头的远近相称
uniform float uVeil;

/** 格点上的随机数预先算好放在贴图里，一次取到四个角 */
uniform sampler2D uNoise;

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 corner = texelFetch(uNoise, ivec2(i) & (NOISE - 1), 0);
  vec2 edge = mix(corner.xz, corner.yw, f.x);
  return mix(edge.x, edge.y, f.y);
}

float fbm(vec2 p) {
  return 0.52 * vnoise(p) + 0.27 * vnoise(p * 2.07 + 3.1) + 0.14 * vnoise(p * 4.3 + 7.7) + 0.07 * vnoise(p * 8.9 + 1.9);
}

/** 散开后的星云：d 是离星河中心的屏幕位置，与光点同样的倾角和旋臂 */
vec3 galaxyGlow(vec2 d) {
  if (uMorph < 0.35) return vec3(0.0);
  vec2 q = vec2(d.x, d.y / 0.56) * 21.0;
  float r = length(q);
  float phase = atan(-q.y, q.x) - 2.5 * log(1.0 + r * 0.75) + uYaw;
  float cloud = fbm(q * 0.42 + vec2(uTime * 0.02, 3.0));
  float arms = pow(0.5 + 0.5 * cos(3.0 * phase + 1.6 * (cloud - 0.5)), 1.6);
  vec3 dust = mix(mix(ROSE, BLUSH, 0.3), mix(NEBULA, AURORA, 0.35), smoothstep(1.5, 8.0, r));
  vec3 light = dust * (0.03 + 0.17 * arms * (0.4 + 0.9 * cloud)) * exp(-r * 0.24);
  light += mix(CHAMPAGNE, BLUSH, 0.4) * 0.34 * exp(-r * 0.85) + IVORY * 0.16 * exp(-r * r * 0.7);
  return light;
}

#if PLACE > 0
uniform sampler2D uYear;
uniform vec3 uEye;
uniform mat4 uView;

/** 镜头推近时远景放大多少，与树一起变大才不会在地上滑 */
uniform float uScale;
/** 地景的浓度：散成星河时淡出 */
float gLand;
/** 远景里一个像素有多大 */
float gPixel;
/** 这个像素看到的远景：横向位置、离地平线的高度，以及地平线在屏幕上的高度 */
float gX;
float gUp;
float gGround;
/** 视线与地面相交处的真实位置，以及离镜头多远 */
vec2 gAt;
float gReach;

void survey(vec2 p) {
  gLand = 1.0 - smoothstep(0.05, 0.75, uMorph);
  mat3 turn = mat3(uView);
  vec3 ray = transpose(turn) * vec3(p.x * 2.0 * HALF_FOV, (p.y * 2.0 - 1.0) * HALF_FOV, -1.0);
  gReach = (FLOOR - uEye.y) / min(ray.y, -1e-3);
  gAt = uEye.xz + ray.xz * gReach;
  // 远景的脚线：树后 SHORE 处的地面投到屏幕上的高度
  vec2 back = -normalize(uEye.xz + vec2(0.0, 1e-4)) * SHORE;
  vec3 shore = turn * (vec3(back.x, FLOOR, back.y) - uEye);
  gGround = 0.5 + 0.5 * shore.y / max(-shore.z, 0.1) / HALF_FOV;
  gX = p.x / uScale + uYaw * 0.045;
  gUp = (p.y - gGround) / uScale;
  gPixel = fwidth(vUv.y) / uScale;
}

float noise1(float x) {
  float i = floor(x);
  float f = fract(x);
  return mix(hash(vec2(i, 3.7)), hash(vec2(i + 1.0, 3.7)), f * f * (3.0 - 2.0 * f));
}

/** 剪影的边：线以下为 1，边缘约一个像素宽 */
float below(float y, float edge) {
  return (1.0 - smoothstep(-0.001, 0.001, y - edge)) * gLand;
}

/** 山脊线：几层尖锐的折线叠在一起，0 到 1 */
float crag(float x) {
  float sum = 0.0;
  float gain = 0.5;
  for (int i = 0; i < 5; i++) {
    float r = 1.0 - abs(2.0 * noise1(x) - 1.0);
    sum += gain * r * r;
    x = x * 2.13 + 5.3;
    gain *= 0.47;
  }
  return sum;
}

/** 一重雪山：左右两侧往下错开取山脊线，差值就是坡面朝向，迎光的一侧积雪发亮 */
vec3 mountain(vec3 c, float y, float mx, float foot, float tall, vec3 rock, vec3 snow, vec3 haze) {
  // 山脊最高也不到 0.95
  if (y > foot + tall) return c;
  float ridge = foot + tall * crag(mx);
  float depth = (ridge - y) / tall;
  if (depth < -0.02) return c;
  float slide = max(depth, 0.0) * 0.85 + 0.035;
  float lit = smoothstep(-0.1, 0.2, crag(mx - slide) - crag(mx + slide));
  float cover = smoothstep(0.95, 0.15, depth + 0.4 * noise1(mx * 23.0 + depth * 9.0));
  vec3 face = mix(rock, snow * mix(0.18, 1.0, lit), cover);
  face = mix(face, haze, smoothstep(0.32, 0.0, (y - foot) / tall));
  return mix(c, face, below(y, ridge));
}

/** 一排松树：x 是有没有树，y 是枝上的积雪。height 为离地高度，unit 是一棵树占的宽度 */
vec2 pines(float x, float height, float unit, float seed) {
  vec2 hit = vec2(0.0);
  // 比最高的树还高
  if (height > unit * 2.9) return hit;
  for (int k = 0; k < 2; k++) {
    float shift = float(k) * 0.5;
    float cell = floor(x / unit + shift);
    float lean = x / unit + shift - cell - 0.5 - 0.24 * (hash(vec2(cell, seed + shift)) - 0.5);
    float tall = unit * (1.2 + 1.7 * hash(vec2(cell, seed + 4.0 + shift)));
    float up = height / tall;
    float ragged = 0.05 * sin(up * 90.0 + cell * 7.0) + 0.03 * sin(lean * 70.0);
    float tier = fract(up * 7.0 + abs(lean) * 1.6);
    float spread = 0.42 * pow(max(1.0 - up, 0.0), 0.85) * (1.0 - 0.45 * tier) * (1.0 + ragged);
    float tree = (1.0 - smoothstep(spread - 0.02, spread + 0.02, abs(lean))) * step(up, 1.0);
    float snow = smoothstep(0.42, 0.05, tier) * smoothstep(-0.32, 0.12, lean);
    hit = mix(hit, vec2(1.0, snow), tree);
  }
  return hit;
}

/** 树转了多少，地上的位置就转回多少，对着没转时的摆设算 */
vec2 unspin(vec2 at) {
  float s = sin(uYaw);
  float k = cos(uYaw);
  return vec2(k * at.x - s * at.y, s * at.x + k * at.y);
}

/** 礼物与玩偶脚下的接触阴影，跟着树一起转 */
float contact(vec2 at) {
  // 摆设都在树下，离远了没有影子
  if (dot(at, at) > 72.0) return 0.0;
  float shade = 0.0;
  at = unspin(at);
  for (int i = 0; i < PROPS; i++) {
    vec3 prop = PROP[i];
    vec2 d = (at - prop.xy) / prop.z;
    shade = max(shade, exp(-dot(d, d) * 1.1));
  }
  return shade;
}

/** 提灯和蜡烛映在地上的一圈圈暖光 */
vec3 lamplight(vec2 at) {
  if (dot(at, at) > 72.0) return vec3(0.0);
  float sum = 0.0;
  at = unspin(at);
  for (int i = 0; i < LAMPS; i++) {
    vec2 d = at - LAMP[i];
    float flicker = 0.9 + 0.1 * sin(uTime * 5.0 + float(i) * 2.3) * sin(uTime * 3.1 + float(i));
    sum += flicker * exp(-dot(d, d) * 2.6);
  }
  return mix(GOLD, CHAMPAGNE, 0.45) * sum * 0.2 * uIgnite;
}

/** 雪地：起伏的雪面映着天光，树下是一片暖光；at 是地面上的真实位置 */
vec3 snowfield(vec2 at, float reach, vec3 sky) {
  float r = length(at);
  float dunes = fbm(at * vec2(0.22, 0.4) + 3.0);
  float relief = fbm(at * vec2(0.22, 0.4) + vec2(3.12, 3.2)) - dunes;
  float near = smoothstep(60.0, 18.0, reach);
  float grain = near > 0.0 ? (vnoise(at * 9.0) - 0.5) * near : 0.0;
  vec3 col = sky * (0.75 + 0.55 * dunes + relief * 3.2 + 0.16 * grain);
  float pool = exp(-r * r / 34.0) + 0.35 * exp(-r * r / 150.0);
  col += mix(CHAMPAGNE, BLUSH, 0.35) * 0.13 * pool * uIgnite * (0.8 + 0.5 * dunes + relief * 2.4 + 0.2 * grain);
  float glint = near <= 0.0 ? 0.0 : pow(vnoise(at * 31.0), 22.0) * near * (0.5 + 0.5 * sin(uTime * 1.7 + at.x * 9.0 + at.y * 5.0));
  col += IVORY * glint * (0.25 + 1.6 * pool);
  // 雪面带一点主题的粉，不发灰
  col *= mix(vec3(1.0), BLUSH / max(BLUSH.r, max(BLUSH.g, BLUSH.b)), 0.3) * 1.15;
  return (col + lamplight(at) * (0.7 + 0.6 * dunes)) * (1.0 - 0.72 * contact(at));
}

#if PLACE == 1
#include <scene-aurora>
#elif PLACE == 2
#include <scene-village>
#elif PLACE == 3
#include <scene-snowfall>
#else
#include <scene-fireworks>
#endif

#ifndef GLOW
vec3 scenery(vec3 c, vec2 p) {
  survey(p);
#if PLACE != 1
  // 散成星河时没有地景；极光留在天上
  if (gLand <= 0.0) return c;
#endif
  float x = gX;
  float up = gUp;
  vec2 at = gAt;
  float reach = gReach;
#if PLACE == 1
  c = auroraScene(c, x, up, at, reach);
#elif PLACE == 2
  c = villageScene(c, x, up, at, reach);
#elif PLACE == 3
  c = snowfallScene(c, p, x, up, at, reach);
#else
  c = fireworkScene(c, p, x, up, at, reach);
#endif
  // 地平线上一层粉紫的柔雾，把天地揉在一起
  float drift = 0.6 + 0.8 * fbm(vec2(x * 3.0 + uTime * 0.02, up * 6.0));
  c += mix(ROSE, NEBULA, 0.45) * 0.026 * exp(-abs(up) * 11.0) * gLand * drift;
#if PLACE != 1 && PLACE != 3
  vec3 dusk = mix(NEBULA, ROSE, 0.4 + 0.35 * sin(x * 1.3 + 0.6));
  c += dusk * dusk * 0.075 * exp(-max(up, 0.0) * 3.0) * step(0.0, up) * gLand * drift;
#endif
  return c;
}
#endif
#else
vec3 scenery(vec3 c, vec2 p) {
  return c;
}
#endif

/** 切换：新场景像雾气散开一样从旧场景里化出来，天空和地面一起交融 */
float seep(vec2 p) {
  if (uVeil >= 1.0) return 1.0;
  float mist = 0.3 * sin(p.x * 5.0 + 1.3) * cos(p.y * 4.0 - 0.7) + 0.35 + 0.35 * length(p - vec2(0.0, 0.45));
  return smoothstep(mist - 0.35, mist + 0.35, uVeil * 1.7 - 0.35);
}
