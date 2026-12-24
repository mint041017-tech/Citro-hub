#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform float uBloomStrength;
uniform vec2 uStar;
uniform float uStarGlow;
uniform float uBurst;
out vec4 outColor;
#include <palette>
const float SHOULDER = 0.8;

void main() {
  vec2 d = vUv - 0.5;
  vec2 shift = d * dot(d, d) * 0.004;
  vec3 bloom = vec3(
    texture(uBloom, vUv + shift).r,
    texture(uBloom, vUv).g,
    texture(uBloom, vUv - shift).b
  );
  vec3 color = texture(uScene, vUv).rgb + bloom * uBloomStrength;

  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 s = (vUv - uStar) * vec2(aspect, 1.0);
  float pulse = 1.0 + 0.5 * exp(-uBurst * 2.2);
  float flareCore = exp(-length(s) * 7.0) * 0.07;
  float anamorphic = exp(-abs(s.y) * 260.0) * exp(-abs(s.x) * 4.2) * 0.12;
  color += (IVORY * flareCore + mix(CHAMPAGNE, PLATINUM, 0.35) * anamorphic) * uStarGlow * pulse;

  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color *= mix(GRADE_LOW, GRADE_HIGH, smoothstep(0.01, 0.5, luma));

  float edge = length(d * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  color *= 1.0 - 0.6 * smoothstep(0.3, 1.0, edge);

  // 压一压暗部、提一提亮部：光点之间是干净的黑，亮处才亮得起来
  color = pow(max(color, 0.0), vec3(1.22)) * 1.18;
  float peak = max(color.r, max(color.g, color.b));
  if (peak > SHOULDER) {
    float compressed = SHOULDER + (1.0 - SHOULDER) * (1.0 - exp(-(peak - SHOULDER) / (1.0 - SHOULDER)));
    color *= compressed / peak;
    color = mix(color, vec3(compressed), smoothstep(1.8, 6.0, peak) * 0.28);
  }

  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  outColor = vec4(pow(max(color, 0.0), vec3(1.0 / 2.2)) + dither / 255.0, 1.0);
}
