#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uHalf;
out vec4 outColor;

void main() {
  vec2 h = uHalf;
  vec3 c = texture(uSource, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
  c += texture(uSource, vUv + vec2(-h.x, h.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(0.0, h.y * 2.0)).rgb;
  c += texture(uSource, vUv + vec2(h.x, h.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(h.x * 2.0, 0.0)).rgb;
  c += texture(uSource, vUv + vec2(h.x, -h.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(0.0, -h.y * 2.0)).rgb;
  c += texture(uSource, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
  outColor = vec4(c / 12.0, 1.0);
}
