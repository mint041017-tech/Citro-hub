#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uHalf;
uniform float uThreshold;
out vec4 outColor;

void main() {
  vec3 c = texture(uSource, vUv).rgb * 4.0;
  c += texture(uSource, vUv - uHalf).rgb;
  c += texture(uSource, vUv + uHalf).rgb;
  c += texture(uSource, vUv + vec2(uHalf.x, -uHalf.y)).rgb;
  c += texture(uSource, vUv - vec2(uHalf.x, -uHalf.y)).rgb;
  c /= 8.0;
#ifdef PREFILTER
  c = max(c, 0.0);
  float peak = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.45;
  float soft = clamp(peak - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  c *= max(soft, peak - uThreshold) / max(peak, 1e-4);
#endif
  outColor = vec4(max(c, 0.0), 1.0);
}
