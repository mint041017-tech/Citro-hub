#version 300 es
precision highp float;

uniform vec3 uEye;
uniform float uIgnite;
uniform float uDim;
uniform float uTime;
uniform float uPulse;
uniform int uPlace;
uniform int uFrom;
uniform float uVeil;

in vec2 vLeaf;
in vec3 vWorld;
in vec3 vNormal;
flat in vec4 vLook;
flat in float vCount;
out vec4 outColor;

#include <constants>
#include <palette>

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

/** 身后那片天映在枝梢上的颜色，树才像站在景里 */
vec3 air(int place) {
  if (place == 1) return mix(AURORA, NEBULA, 0.5 + 0.5 * sin(vWorld.x * 0.7 + uTime * 0.12)) * 1.15;
  if (place == 2) return mix(GOLD, SAPPHIRE, smoothstep(BASE, BASE + 3.5, vWorld.y)) * 0.6;
  if (place == 3) return mix(PLATINUM, SAPPHIRE, 0.35) * (0.6 + 0.5 * smoothstep(-2.0, 3.0, vWorld.x));
  if (place == 4) return mix(ROSE, NEBULA, 0.5 + 0.5 * sin(uTime * 0.5 + vWorld.x)) * (0.75 + 0.35 * sin(uTime * 0.83));
  return mix(SAPPHIRE, NEBULA, 0.5) * 0.7;
}

void main() {
  float across = abs(vLeaf.y);
  float bank = vLeaf.y < 0.0 ? 1.0 : 2.0;
  // 针叶从中间的枝条两侧斜着往前长
  float comb = vLeaf.x * vCount - across * vCount * 0.36;
  float own = hash(vec2(floor(comb) + vLook.y * 91.0, bank));
  float outline = (0.45 + 0.55 * smoothstep(0.0, 0.22, vLeaf.x)) * pow(max(1.0 - vLeaf.x, 0.0), 0.5) * (0.72 + 0.28 * own);
  float along = across / max(outline, 1e-3);
  float thick = 0.3 * (1.0 - along);
  float soft = max(fwidth(vLeaf.x) * vCount + fwidth(vLeaf.y) * vCount * 0.36, 1e-3);
  float needle = smoothstep(-soft * 0.5, soft * 0.5, thick - abs(fract(comb) - 0.5));
  float cover = mix(needle, 2.0 * max(thick, 0.0), smoothstep(0.4, 1.1, soft));
  cover = max(cover, 1.0 - smoothstep(0.04, 0.12, along)) * step(along, 1.0);
  if (cover < 0.08) discard;

  vec3 n = normalize(vNormal);
  vec3 v = normalize(uEye - vWorld);
  float bark = vLook.z;
  float h = vLook.w;
  // 底色从树脚的玫瑰过渡到树顶的香槟，像被身上的灯从里面照透；压得很暗，只托着光点
  vec3 color = mix(mix(ROSE, NEBULA, 0.4), mix(BLUSH, CHAMPAGNE, 0.5), h) * mix(0.05, 0.14, bark * vLeaf.x);
  color += mix(GOLD, BLUSH, 0.4) * 0.09 * (1.0 - bark) * (0.6 + 0.4 * uPulse);
  // 每层的上半截压在上一层底下，暗一些，层次就出来了
  color *= 1.0 - 0.6 * smoothstep(0.2, 1.0, fract(h * TIERS));
  color += mix(ROSE, CHAMPAGNE, 0.45) * 0.34 * exp(-(TOP.y - vWorld.y) * 1.1);
  float edge = pow(1.0 - max(dot(n, v), 0.0), 2.0);
  color += mix(air(uFrom), air(uPlace), uVeil) * edge * 0.05 * bark;
  color *= 0.12 + 0.88 * smoothstep(0.0, 0.12, uIgnite * 1.2 - h);
  outColor = vec4(max(color, 0.0) * uDim * uDim, cover);
}
