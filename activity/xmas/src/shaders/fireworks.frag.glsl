#version 300 es
precision highp float;

uniform float uStrength;
in vec3 vLight;
in float vAcross;
out vec4 outColor;

void main() {
  outColor = vec4(vLight * exp(-vAcross * vAcross * 3.2) * uStrength, 1.0);
}
