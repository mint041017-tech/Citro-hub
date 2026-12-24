#version 300 es
precision highp float;
precision highp int;

uniform float uTime;
uniform vec3 uEye;
uniform float uIgnite;
uniform float uDim;

in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
flat in float vShell;
flat in int vMaterial;
out vec4 outColor;

#include <constants>
#include <palette>
#include <finish>
#include <fur>

vec3 hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
const vec3 SPOT = vec3(2.0, 9.0, 16.0);
const vec3 TREE_LIGHT = vec3(0.0, BASE + 1.0, 0.0);

void main() {
  if (vWorld.y < FLOOR - 0.01) discard;
  vec3 n = normalize(vNormal);
  // 绒毛：每个小格长一根，越往外越细越少，根部暗、毛尖亮；离远了格子小于像素，渐渐并成一片，免得闪
  float strand = 1.0;
  if (FUR[vMaterial] > 0.0) {
    vec3 grid = vLocal * 105.0;
    float fine = clamp(1.7 - length(fwidth(grid)), 0.0, 1.0);
    vec3 seed = mix(vec3(0.5), hash3(floor(grid) + 400.0), fine);
    float reach = length(fract(grid) - 0.5) * fine;
    if (vShell > 0.0 && (seed.x < vShell || reach > mix(0.68, 0.22, vShell))) discard;
    strand = (0.42 + 0.95 * vShell) * (0.78 + 0.44 * seed.y);
    n = normalize(n + (seed - 0.5) * 0.55);
  }
  vec3 v = normalize(uEye - vWorld);
  if (vMaterial == MATERIAL_GLOW) {
    // 烛火和车灯：自己发光，烛火轻轻跳
    float dance = 0.86 + 0.14 * sin(uTime * 7.0 + vLocal.x * 9.0) * sin(uTime * 4.3 + vLocal.z * 7.0);
    outColor = vec4(mix(GOLD, IVORY, 0.35) * 2.6 * dance * uIgnite * uDim * uDim, 1.0);
    return;
  }
  if (vMaterial == MATERIAL_SNOW) {
    // 树脚的雪堆：被树上的灯从里面照暖，往外渐渐透明，融进地面，没有硬边
    float r = length(vLocal.xz);
    float around = atan(vLocal.z, vLocal.x);
    float ragged = 0.16 * sin(around * 3.0 + 1.0) + 0.1 * sin(around * 7.0 + 2.0);
    vec3 grain = hash3(floor(vLocal * 90.0) + 400.0);
    float warm = exp(-r * r * 0.9);
    vec3 snow = mix(PLATINUM, BLUSH, 0.5) * (0.1 + 0.14 * max(dot(n, normalize(vec3(-0.4, 0.7, 0.6))), 0.0));
    snow += mix(CHAMPAGNE, BLUSH, 0.5) * 0.4 * warm * uIgnite;
    snow *= 0.94 + 0.12 * grain.y;
    snow += IVORY * step(0.992, grain.z) * 0.6 * uIgnite;
    outColor = vec4(snow * uDim * uDim, (1.0 - smoothstep(0.35, 1.65, r + ragged)) * (0.9 + 0.1 * grain.x));
    return;
  }
  vec4 surface = SURFACE[vMaterial] * vec4(vec3(strand), 1.0);
  vec2 finish = FINISH[vMaterial];
  float gloss = surface.a;
  float facing = max(dot(n, v), 0.0);
  float shininess = mix(6.0, 220.0, gloss * gloss);
  vec3 diffuse = surface.rgb * (1.0 - finish.x);
  vec3 reflectance = mix(vec3(0.04), surface.rgb, finish.x);

  // 正面补一点柔光，背着树的那一面也看得清五官
  vec3 color = diffuse * (mix(PLATINUM, SAPPHIRE, 0.45) * 0.04 + IVORY * 0.16 * facing * uIgnite);
  for (int i = 0; i < 2; i++) {
    vec3 toLight = (i == 0 ? SPOT : TREE_LIGHT) - vWorld;
    float dist = length(toLight);
    vec3 l = toLight / max(dist, 1e-4);
    vec3 radiance = i == 0 ? IVORY * 0.9 * (0.2 + 0.8 * uIgnite) : CHAMPAGNE * 8.0 / (1.0 + dist * dist * 0.14) * uIgnite * smoothstep(-0.4, 2.4, length(vWorld.xz));
    float lambert = max(dot(n, l), 0.0);
    float spec = pow(max(dot(n, normalize(l + v)), 0.0), shininess) * (shininess + 8.0) / 32.0;
    color += radiance * lambert * (diffuse + reflectance * spec * gloss);
  }

  vec3 r = reflect(-v, n);
  vec3 toTree = normalize(vec3(-vWorld.x, BASE + 2.0 - vWorld.y, -vWorld.z));
  vec3 environment = CHAMPAGNE * 1.25 * pow(max(dot(r, toTree), 0.0), 4.0) + IVORY * 0.6 * pow(max(r.y, 0.0), 40.0);
  color += environment * mix(reflectance, vec3(1.0), pow(max(1.0 - facing, 0.0), 5.0)) * gloss * uIgnite;
  // 蓝粉极光天光在轮廓边缘勾出一道柔美冷调反光
  color += mix(AURORA, ROSE, 0.38) * 0.24 * pow(max(1.0 - facing, 0.0), 3.0) * (0.4 + 0.6 * max(n.y, 0.0));
  // 绒毛与缎面：掠射角处泛一层柔光
  color += surface.rgb * finish.y * pow(max(1.0 - facing, 0.0), 2.0) * CHAMPAGNE * 0.72 * uIgnite;
  // 实心的东西没有景深，拿起照片时再多暗一层，退到虚化的树后面去
  // 树冠底下照不进多少光，越靠树干越暗
  color *= mix(0.3, 1.0, smoothstep(0.5, 2.5, length(vWorld.xz)));
  outColor = vec4(max(color, 0.0) * uDim * uDim, 1.0);
}
