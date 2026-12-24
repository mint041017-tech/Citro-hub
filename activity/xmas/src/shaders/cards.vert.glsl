#version 300 es
precision highp float;

layout(location = 0) in vec3 aCenter;
layout(location = 1) in vec3 aRight;
layout(location = 2) in vec3 aUp;
layout(location = 3) in vec4 aMeta;

uniform mat4 uViewProj;

out vec2 vUv;
out vec3 vWorld;
out vec3 vNormal;
flat out vec4 vMeta;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) - 0.5;
  vWorld = aCenter + aRight * corner.x + aUp * corner.y;
  vUv = vec2(corner.x + 0.5, 0.5 - corner.y);
  vNormal = cross(aRight, aUp);
  vMeta = aMeta;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
