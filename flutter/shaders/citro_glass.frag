// Citro 桌面端（Windows / Linux，无 Flutter GPU）的液态玻璃着色器。
//
// 采样「背景捕获图」（CitroBackdropRegion 用 toImageSync 抓下来的壁纸层），
// 在玻璃圆角轮廓的斜面里做折射位移 + 逐通道色散 + 磨砂 + 边缘高光，
// 不依赖 ImageFilter.shader / BackdropFilter（Windows Impeller GLES 上不可用
// 或会触发 SetInheritedOpacity 断言）。
//
// 约定：所有 uniform 长度都是「物理像素」，与 FlutterFragCoord() 同一坐标系
// （渲染对象自己是 RepaintBoundary，FlutterFragCoord 以玻璃左上角为原点）。

#include <flutter/runtime_effect.glsl>

precision highp float;

uniform vec2 uSize; // 玻璃尺寸（物理像素）
uniform vec2 uOrigin; // 玻璃左上角在背景捕获图中的位置（捕获图像素）
uniform vec2 uImageSize; // 背景捕获图尺寸（像素）
uniform float uRadius; // 圆角半径（物理像素）
uniform float uRefraction; // 轮廓处最大折射位移（物理像素）
uniform float uBevel; // 斜面宽度（物理像素）
uniform float uDispersion; // 色散强度 0..1
uniform float uFrost; // 磨砂混合 0..1（0 = 只折射不磨砂）
uniform float uBlurRadius; // 磨砂采样半径（物理像素）
uniform float uSaturation; // 背景饱和度
uniform float uRimLight; // 受光侧边缘高光强度
uniform float uRimShade; // 背光侧边缘压暗强度
uniform vec4 uTintTop; // 玻璃本体着色（上）
uniform vec4 uTintBottom; // 玻璃本体着色（下）
uniform sampler2D uBackdrop;

out vec4 fragColor;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec2 sdfNormal(vec2 p, vec2 b, float r) {
  const float e = 0.75;
  float dx =
      sdRoundBox(p + vec2(e, 0.0), b, r) - sdRoundBox(p - vec2(e, 0.0), b, r);
  float dy =
      sdRoundBox(p + vec2(0.0, e), b, r) - sdRoundBox(p - vec2(0.0, e), b, r);
  vec2 n = vec2(dx, dy);
  float len = length(n);
  return len > 1e-5 ? n / len : vec2(0.0);
}

vec3 backdrop(vec2 p) {
  vec2 uv = clamp((p + uOrigin) / uImageSize, vec2(0.0), vec2(1.0));
  return texture(uBackdrop, uv).rgb;
}

void main() {
  vec2 frag = FlutterFragCoord().xy;
  vec2 halfSize = uSize * 0.5;
  vec2 p = frag - halfSize;
  float d = sdRoundBox(p, halfSize, uRadius);
  vec2 n = sdfNormal(p, halfSize, uRadius);

  // 斜面进度 t：0 = 轮廓线，1 = 斜面内缘。
  float bevel = max(uBevel, 1.0);
  float t = clamp(-d / bevel, 0.0, 1.0);
  float rim = 1.0 - t;
  // 圆弧斜面高度 h(t) = sqrt(1 - (1-t)^2) 的斜率，轮廓处最陡、向内快速衰减。
  float slope = rim / sqrt(max(1.0 - rim * rim, 0.02));
  float bend = clamp(slope, 0.0, 2.5) / 2.5;

  // 折射：凸面玻璃把轮廓外的背景「拉」进边缘，采样点沿外法线向外偏移。
  float disp = bend * uRefraction;
  vec2 base = frag + n * disp;

  // 逐通道色散：蓝光偏折最大、红光最小。
  vec3 sharp;
  sharp.r = backdrop(base - n * disp * 0.16 * uDispersion).r;
  sharp.g = backdrop(base).g;
  sharp.b = backdrop(base + n * disp * 0.22 * uDispersion).b;

  vec3 col = sharp;
  float blur = max(uBlurRadius, 0.0);
  if (uFrost > 0.001 && blur > 0.2) {
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float r = sqrt((fi + 0.5) / 12.0) * blur;
      float a = fi * 2.39996323;
      float w = 1.0 - r / (blur * 1.3);
      sum += backdrop(base + vec2(cos(a), sin(a)) * r) * w;
      total += w;
    }
    col = mix(sharp, sum / max(total, 1e-4), clamp(uFrost, 0.0, 1.0));
  }

  // 背景饱和度。
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, uSaturation);

  // 玻璃本体着色（上→下渐变，透明度由 Dart 侧折算好）。
  vec4 tint = mix(
      uTintTop, uTintBottom, clamp(frag.y / max(uSize.y, 1.0), 0.0, 1.0));
  col = mix(col, tint.rgb, clamp(tint.a, 0.0, 1.0));

  // 边缘光：法线朝左上（受光）最亮，背光侧压暗，形成双圈玻璃边。
  float ring = smoothstep(0.45, 1.0, rim);
  vec2 lightDir = normalize(vec2(-0.35, -1.0));
  float lit = clamp(dot(n, lightDir) * 0.5 + 0.5, 0.0, 1.0);
  float spec = lit * lit;
  col += vec3(1.0) * ring * spec * 0.6 * uRimLight;
  col *= 1.0 - ring * (1.0 - spec) * 0.28 * uRimShade;

  // 轮廓发丝亮线。
  float hair = 1.0 - smoothstep(0.0, 1.6, -d);
  col = mix(col, vec3(1.0), hair * 0.28 * uRimLight);

  // 1 物理像素抗锯齿覆盖。
  float cov = clamp(0.5 - d, 0.0, 1.0);
  col = clamp(col, 0.0, 1.0);
  fragColor = vec4(col * cov, cov);
}