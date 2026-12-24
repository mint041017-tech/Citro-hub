#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
uniform float uAspect;
uniform float uTime;
uniform float uIgnite;
uniform float uYaw;
uniform float uMorph;
uniform float uBurst;
uniform vec2 uBase;
uniform vec2 uStar;
uniform float uDim;
uniform vec4 uPointer;
uniform float uPulse;
out vec4 outColor;
#include <constants>
#include <palette>

#include <hash>

/** 一团椭圆的柔光，size 是两个方向的半径 */
float bloom(vec2 p, vec2 at, vec2 size) {
  vec2 q = (p - at) / max(size, vec2(1e-4));
  return exp(-dot(q, q));
}

#include <props>
#include <scenes>

#ifdef GLOW
void main() {
  survey(vec2((vUv.x - 0.5) * uAspect, vUv.y));
  outColor = vec4(auroraLight(gX, gUp), 1.0);
}
#else
void main() {
  vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y);
  // 近黑的暮夜，自底向上更深，把亮度让给树
  vec3 c = mix(NIGHT_LOW, NIGHT_HIGH, smoothstep(0.0, 0.9, vUv.y));

  // 蓝粉极光只留很淡的一层，给夜空一点冷暖变化；散成星河时浓一些
  vec2 q = vec2(p.x * 0.82 + uYaw * 0.07, vUv.y * 1.05);
  q += 0.28 * vec2(
    sin(q.y * 2.1 + uTime * 0.055 + 0.5),
    cos(q.x * 1.75 - uTime * 0.045)
  );
  q += 0.14 * vec2(
    cos(q.y * 3.3 - uTime * 0.07),
    sin(q.x * 2.7 + uTime * 0.05)
  );

  float skyMask = smoothstep(0.06, 0.48, vUv.y) * smoothstep(1.12, 0.58, vUv.y);
  float fold = 0.72 + 0.28 * sin(q.x * 3.1 + q.y * 1.8 - uTime * 0.09);
  float blueArc = exp(-pow((q.y - 0.64 - 0.16 * sin(q.x * 1.4 + 0.4)) / 0.34, 2.0)) *
    smoothstep(-1.05, 0.55, -p.x * 0.52 + 0.32);
  float pinkArc = exp(-pow((q.y - 0.50 + 0.19 * sin(q.x * 1.35 - 0.7)) / 0.32, 2.0)) *
    smoothstep(-0.95, 0.65, p.x * 0.52 + 0.28);
  float ribbon = pow(max(0.5 + 0.5 * sin(q.x * 3.6 - q.y * 1.4 - uTime * 0.11), 0.0), 2.4);

  float auroraBoost = 1.8 + 0.6 * uMorph;
  c += mix(SAPPHIRE, AURORA, 0.5 + 0.5 * sin(q.x * 1.6)) * (0.009 * blueArc * blueArc * fold) * skyMask * auroraBoost;
  c += mix(NEBULA, ROSE, 0.58 + 0.32 * cos(q.y * 2.0 - uTime * 0.04)) * (0.011 * pinkArc * pinkArc * fold) * skyMask * auroraBoost;
  c += mix(AURORA, ROSE, 0.5 + 0.5 * sin(q.x * 1.3 + uTime * 0.06)) * (0.004 * ribbon) * skyMask * auroraBoost;

  // 斜跨上空的一道银河：一条很淡的星云带，带里的星更密
  float band = exp(-pow((p.y - 0.8 - 0.2 * p.x + 0.035 * sin(p.x * 5.0 + 1.0)) / 0.12, 2.0));
  float grain = 0.6 + 0.4 * sin(p.x * 23.0 + p.y * 31.0) * sin(p.x * 13.0 - p.y * 17.0);
  c += mix(PLATINUM, mix(NEBULA, ROSE, 0.4), 0.55) * 0.006 * band * grain;

  // 三层视差星空：越往上越密，大小亮度各不相同，最亮的几颗带十字星芒
  float high = smoothstep(0.12, 0.8, vUv.y);
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float scale = layer == 0 ? 36.0 : layer == 1 ? 68.0 : 118.0;
    vec2 grid = (p + vec2(uYaw * (0.02 + fl * 0.018) + fl * 11.7, fl * 5.3)) * scale;
    vec2 cell = floor(grid);
    float h = hash(cell + fl * 37.0);
    float density = mix(0.003, 0.03, high) + 0.05 * band;
    if (h > 1.0 - density) {
      vec2 at = cell + 0.5 + (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.5;
      vec2 d = grid - at;
      float magnitude = 0.2 + 0.8 * pow(hash(cell + 5.5), 4.0);
      float twinkle = 0.55 + 0.45 * sin(uTime * (0.5 + h * 1.4) + h * 60.0);
      float tintPick = hash(cell + 1.3);
      vec3 starHue = tintPick > 0.8 ? BLUSH : tintPick > 0.45 ? PLATINUM : IVORY;
      float light = exp(-dot(d, d) * 70.0);
      if (layer == 0 && magnitude > 0.6) {
        vec2 a = abs(d);
        light += 0.55 * (exp(-a.x * 30.0 - a.y * 4.5) + exp(-a.y * 30.0 - a.x * 4.5));
      }
      c += starHue * light * magnitude * (0.42 - fl * 0.1) * twinkle;
    }
  }

  // 流星：三条轨道错开周期，从高空斜着划下，头亮尾长
  if (uTime > 0.0) {
    for (int slot = 0; slot < 3; slot++) {
      float fs = float(slot);
      float period = 5.3 + fs * 2.3;
      float phaseTime = uTime + fs * 3.9;
      float id = floor(phaseTime / period);
      float local = fract(phaseTime / period);
      if (local < 0.2) {
        float t = local / 0.2;
        float r0 = hash(vec2(id, fs + 1.7));
        float r1 = hash(vec2(id + 9.3, fs + 4.1));
        vec2 start = vec2((r0 - 0.5) * uAspect * 0.9, 0.8 + r1 * 0.2);
        vec2 dir = normalize(vec2(r0 > 0.5 ? -0.82 : 0.82, -0.36 - 0.2 * r1));
        vec2 head = start + dir * (t * 0.85);
        vec2 rel = p - head;
        float along = dot(rel, -dir);
        float perp = abs(dot(rel, vec2(-dir.y, dir.x)));
        float tail = step(0.0, along) * exp(-along * 9.0);
        float core = (exp(-perp * 520.0) + 0.06 * exp(-perp * 90.0)) * tail + 0.9 * exp(-dot(rel, rel) * 22000.0);
        c += mix(IVORY, mix(AURORA, BLUSH, r1), 0.35) * core * sin(t * 3.14159265) * 1.1;
      }
    }
  }

  c = scenery(c, p);

  // 树身体积辉光、丁达尔辐射光束、舞台蓝粉极光反射与指针互动天光
  float span = max(uStar.y - uBase.y, 0.2);
  vec2 base = vec2((uBase.x - 0.5) * uAspect, uBase.y);
  vec2 star = vec2((uStar.x - 0.5) * uAspect, uStar.y);
  c += galaxyGlow(p - star) * smoothstep(0.35, 1.0, uMorph) * (1.0 + 0.4 * uPulse);
  float treeMask = uIgnite * (1.0 - 0.9 * uMorph) * (1.0 + 0.4 * uPulse);
  c += mix(ROSE, NEBULA, 0.45) * 0.005 * bloom(p, mix(base, star, 0.45), vec2(0.55, 0.66) * span) * treeMask;
  c += mix(CHAMPAGNE, BLUSH, 0.45) * 0.01 * bloom(p, mix(base, star, 0.4), vec2(0.27, 0.48) * span) * treeMask;

  float rayAngle = atan(p.y - star.y, p.x - star.x + 1e-5);
  // 从树顶的星放出两组光束，一组慢慢顺转、一组反着转，交错时明暗流动
  float rayWave = (0.6 + 0.4 * sin(rayAngle * 7.0 + uTime * 0.22)) * (0.6 + 0.4 * sin(rayAngle * 11.0 - uTime * 0.31));
  c += mix(CHAMPAGNE, mix(BLUSH, IVORY, 0.5), 0.5) * 0.025 * rayWave * bloom(p, mix(base, star, 0.58), vec2(0.24, 0.62) * span) * treeMask;

  // 树脚一池暖光贴着地面铺开，再往上托起一层，像底下的光点把树照亮
  float footlight = uIgnite * (1.0 - uMorph) * (1.0 + 0.5 * uPulse);
  c += mix(CHAMPAGNE, BLUSH, 0.3) * 0.07 * bloom(p, base, vec2(0.72, 0.075) * span) * footlight;
  c += mix(GOLD, BLUSH, 0.45) * 0.012 * bloom(p, base + vec2(0.0, 0.1 * span), vec2(0.42, 0.2) * span) * footlight;
  c += mix(AURORA, ROSE, 0.5 + 0.4 * sin(p.x * 1.5)) * 0.012 * bloom(p, base, vec2(1.25, 0.16) * span);

  if (uPointer.z > 0.01) {
    vec2 cp = vec2(uPointer.x * 0.5 * uAspect, uPointer.y * 0.5 + 0.5);
    c += mix(AURORA, ROSE, 0.55) * exp(-dot(p - cp, p - cp) / 0.09) * 0.035 * uPointer.z;
  }

  if (uBurst < 2.2) {
    float ringR = uBurst * 0.55;
    float ring = exp(-pow((length(p - star) - ringR) / 0.075, 2.0)) * exp(-uBurst * 1.7);
    c += mix(CHAMPAGNE, mix(AURORA, ROSE, 0.45), 0.4) * ring * 0.085;
  }

  outColor = vec4(max(c, 0.0) * uDim, seep(p));
}
#endif
