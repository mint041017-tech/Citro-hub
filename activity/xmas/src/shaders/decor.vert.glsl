#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aMaterial;

uniform mat4 uViewProj;
uniform float uYaw;
uniform float uPresence;
// 0 画本体；否则是绒毛的层数，把毛茸茸的表面一层层往外撑，先画最外层
uniform int uShell;

out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
flat out float vShell;
flat out int vMaterial;
#include <spin>
#include <fur>

void main() {
  vMaterial = int(aMaterial + 0.5);
  vLocal = aPosition;
  vShell = float(uShell == 0 ? 0 : uShell - gl_InstanceID) / 10.0;
  float fur = FUR[vMaterial];
  vWorld = spinY(aPosition + aNormal * fur * vShell, uYaw) - vec3(0.0, (1.0 - uPresence) * 1.8, 0.0);
  vNormal = spinY(aNormal, uYaw);
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
