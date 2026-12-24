#version 300 es
precision highp float;

layout(location = 0) in vec3 aRoot;
layout(location = 1) in vec3 aAxis;
layout(location = 2) in vec4 aLook;

uniform mat4 uViewProj;
uniform vec3 uEye;
uniform float uYaw;
uniform float uMorph;
uniform float uTime;

out vec2 vLeaf;
out vec3 vWorld;
out vec3 vNormal;
flat out vec4 vLook;
flat out float vCount;

#include <constants>
#include <palette>
#include <spin>

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1) * 2.0 - 1.0);
  // 散成星河时枝叶一簇簇收拢，聚拢时再长出来
  float grown = 1.0 - smoothstep(0.0, 1.0, clamp((uMorph - aLook.y * 0.12) / 0.26, 0.0, 1.0));
  vec3 root = spinY(aRoot, uYaw);
  vec3 axis = spinY(aAxis, uYaw);
  axis.y += 0.02 * sin(uTime * 0.9 + aLook.y * 40.0) * aLook.z;
  vec3 side = normalize(cross(axis, uEye - root));
  vWorld = root + (axis * corner.x + side * corner.y * aLook.x) * grown;
  vec3 radial = normalize(vec3(root.x, 0.0, root.z) + vec3(0.0, 1e-4, 0.0));
  vNormal = radial * 0.85 + vec3(0.0, 0.5, 0.0) + side * corner.y * 0.45;
  vLeaf = corner;
  vLook = aLook;
  vCount = length(aAxis) * 46.0;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
