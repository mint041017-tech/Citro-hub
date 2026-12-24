#version 300 es
precision highp float;

layout(location = 0) in vec4 aPoint;
uniform mat4 uViewProj;
out float vAlpha;

void main() {
  vAlpha = aPoint.w;
  gl_Position = uViewProj * vec4(aPoint.xyz, 1.0);
}
