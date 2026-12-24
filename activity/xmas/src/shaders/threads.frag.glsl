#version 300 es
precision highp float;

in float vAlpha;
out vec4 outColor;
#include <palette>
void main() {
  outColor = vec4(CHAMPAGNE * 0.35 * vAlpha, 1.0);
}
