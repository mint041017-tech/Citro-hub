#version 300 es
precision highp float;
precision highp sampler2DArray;

uniform sampler2DArray uFaces;
uniform sampler2D uFocusFace;
uniform vec3 uEye;

in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
flat in vec4 vMeta;
out vec4 outColor;
#include <palette>

const vec3 KEY = vec3(-0.35, 0.75, 0.6);
/** 卡片 4:5，以高为 1 量圆角、边框与背面的细线 */
const vec2 HALF = vec2(0.4, 0.5);
const float CORNER = 0.016;
const float INLAY = 0.04;

/** 卡片背面：主题色的礼品卡纸，双道金边，正中一颗烫金的星 */
vec3 cardBack(vec2 p, float d, float aa, float sheen) {
  float grain = 0.92 + 0.08 * sin((p.x + p.y) * 260.0);
  vec3 paper = mix(BAUBLE, NEBULA, 0.35) * mix(0.07, 0.17, p.y + 0.5) * grain;
  float line = 1.0 - smoothstep(0.0022, 0.0022 + aa, abs(d + INLAY));
  line = max(line, 0.6 * (1.0 - smoothstep(0.0009, 0.0009 + aa, abs(d + INLAY + 0.012))));
  vec2 s = abs(p);
  vec2 t = abs(vec2(p.x + p.y, p.x - p.y)) * 0.7071;
  float star = min(sqrt(s.x) + sqrt(s.y) - 0.4, sqrt(t.x) + sqrt(t.y) - 0.28);
  float foil = max(line, 1.0 - smoothstep(-0.004, 0.004 + fwidth(star), star));
  return mix(paper, mix(GOLD, CHAMPAGNE, 0.5) * (0.42 + 0.9 * sheen), foil);
}

/** 圆角矩形的有向距离，里面为负 */
float roundedBox(vec2 p) {
  vec2 q = abs(p) - HALF + CORNER;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - CORNER;
}

void main() {
  vec2 p = (vUv - 0.5) * vec2(HALF.x * 2.0, 1.0);
  float d = roundedBox(p);
  float aa = max(fwidth(d), 1e-5);
  float alpha = clamp(0.5 - d / aa, 0.0, 1.0);
  if (alpha <= 0.0) discard;

  vec3 n = normalize(vNormal);
  vec3 key = normalize(KEY);
  vec3 view = normalize(uEye - vWorld);
  vec3 base;
  if (gl_FrontFacing) {
    base = vMeta.z > 0.5 ? texture(uFocusFace, vUv).rgb : texture(uFaces, vec3(vUv, vMeta.x)).rgb;
  } else {
    n = -n;
    base = cardBack(p, d, aa, pow(max(dot(n, normalize(key + view)), 0.0), 12.0));
  }
  base *= 1.0 - 0.16 * exp(d / 0.01);
  float light = 0.74 + 0.26 * max(dot(n, key), 0.0);
  float gloss = 0.16 * pow(max(dot(n, normalize(key + view)), 0.0), 80.0);
  outColor = vec4((base * light + gloss) * vMeta.y, alpha);
}
