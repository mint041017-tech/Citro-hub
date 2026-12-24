#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aTree;
layout(location = 1) in vec3 aGalaxy;
layout(location = 2) in vec4 aData;

uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uMorph;
uniform float uBlast;
uniform float uYaw;
uniform float uPixelScale;
uniform float uFocus;
uniform float uAperture;
uniform float uMaxBlur;
uniform float uMaxPoint;
uniform float uDim;
uniform float uGlow;
uniform float uIgnite;
uniform vec2 uBursts;
uniform vec4 uPointer;
uniform float uPulse;
uniform float uReflect;

out vec3 vColor;
out float vSharp;
out float vScale;
flat out int vKind;
flat out int vVariant;

#include <constants>
#include <palette>
#include <spin>

float hash(float n) {
  return fract(sin(n * 91.3458) * 47453.5453);
}

/** 炸开后的位置：一盘朝镜头倾斜的星河，跟着树一起转，各自再轻轻漂浮 */
vec3 galaxy(vec3 g) {
  vec3 drift = vec3(sin(uTime * 0.31 + g.y * 7.0), cos(uTime * 0.27 + g.y * 13.0), sin(uTime * 0.23 + g.y * 19.0));
  vec3 disc = spinY(vec3(cos(g.y) * g.x, g.z - BLAST_Y, sin(g.y) * g.x), uYaw);
  return vec3(disc.x, BLAST_Y + disc.y * 0.88 - disc.z * 0.47, disc.z * 0.88 + disc.y * 0.47) + drift * 0.16;
}

float heightOf(vec3 p) {
  return clamp((p.y - BASE) / HEIGHT, 0.0, 1.0);
}

/** 光随点亮的波前从下往上亮起，波前经过时迸发一道暖金流光 */
float lit(float h) {
  float front = uIgnite * 1.25 - 0.08 - h;
  return mix(0.08, 1.0, clamp(front / 0.08, 0.0, 1.0)) + 1.55 * exp(-front * front / 0.004);
}

/** 正弦的波峰收窄成一下一下的闪光；底数先钳到非负，负底数的 pow 在 D3D 上是 NaN */
float flash(float x, float sharpness) {
  return pow(max(0.5 + 0.5 * sin(x), 0.0), sharpness);
}

vec3 tint(int kind, float phase, float seed) {
  float h = heightOf(aTree);
  int variant = int(phase);
  if (kind == FOLIAGE) {
    float inner = 1.0 - clamp(length(aTree.xz) / max(RADIUS * (1.0 - h), 0.25), 0.0, 1.0);
    // 外层在香槟与腮红粉之间，内芯沉成暖琥珀金，伴随一道螺旋光波向上流转
    // 树脚偏玫瑰金，越往上越接近香槟与暖白，像被树顶的星照亮
    vec3 outer = mix(mix(BLUSH, ROSE, 0.3), mix(CHAMPAGNE, IVORY, 0.35), clamp(h * 1.15 + (seed - 0.5) * 0.7, 0.0, 1.0));
    vec3 c = mix(outer, GOLD * 0.9, inner) * (0.45 + 0.55 * seed) * (1.0 - 0.55 * inner) * 0.9;
    // 每层裙摆的上半截藏在上一层底下，压暗一些，一层一层才分得出来
    c *= 1.0 - 0.5 * smoothstep(0.5, 1.0, fract(h * TIERS)) * (1.0 - h);
    c = c * 1.6 + mix(GOLD, BLUSH, 0.4) * 0.3 * (1.0 - smoothstep(0.0, 0.3, h)) * (0.4 + 0.6 * seed);
    // 裙摆边缘一圈暖白光珠勾勒层次，两成粉色小灯缓缓呼吸，一成蓝粉极光微闪呼应天穹
    if (variant == 1) c = IVORY * (0.6 + 0.5 * seed);
    else if (variant == 3) c = mix(BULB_A, BULB_B, 0.3 * seed) * (0.75 + 0.55 * flash(uTime * 0.5 + phase * TAU, 3.0));
    else if (variant == 2) c = mix(PLATINUM, mix(AURORA, ROSE, seed), 0.65) * (0.52 + 0.58 * flash(uTime * 0.75 + phase * TAU, 6.0));
    float wave = 0.80 + 0.32 * sin(h * 14.0 - uTime * 1.5 + atan(aTree.z, aTree.x + 1e-5) * 2.0 + phase * TAU);
    return c * wave * 1.7 * (0.3 + 0.7 * uIgnite);
  }
  if (kind == GARLAND) {
    float s = fract(phase);
    float apexCalm = 1.0 - 0.35 * h * h;
    if (variant == 0) {
      float chase = flash(s * TAU * 4.0 - uTime * 0.95, 11.0);
      return (CHAMPAGNE * 0.58 + IVORY * 1.25 * chase) * lit(h) * apexCalm;
    }
    float chase = flash(s * TAU * 3.0 + uTime * 0.85, 11.0);
    vec3 ribbonHue = mix(AURORA, ROSE, 0.5 + 0.5 * sin(s * TAU * 2.0 - uTime * 0.4));
    return (ribbonHue * 0.65 + IVORY * 1.10 * chase) * lit(h) * apexCalm;
  }
  if (kind == PEARL) {
    // 珍珠链：饱满暖白珠光，错落闪烁
    return IVORY * (0.32 + 0.90 * flash(uTime * (0.25 + seed * 0.4) + phase * TAU, 26.0)) * lit(h) * (1.0 - 0.25 * h * h);
  }
  // 球饰本身不发光，这里给的是照到它身上的树光，颜色由片元按材质决定
  if (kind == ORNAMENT) return IVORY * 0.85 * (0.25 + 0.75 * uIgnite);
  if (kind == GLINT) {
    // 钻石般的闪光，随时间和转动角度点亮纤细十字星芒
    float twinkle = flash(uTime * (0.35 + seed * 0.65) + uYaw * 5.0 + phase * TAU, 12.0);
    return mix(IVORY, mix(PLATINUM, ROSE, seed * 0.35), 0.45) * (0.16 + 2.15 * twinkle) * lit(h);
  }
  if (kind == STAR) return mix(CHAMPAGNE, IVORY, seed) * (0.38 + 0.95 * flash(uTime * (0.45 + seed * 0.9) + phase * TAU, 5.0)) * uGlow * (1.0 - 0.55 * smoothstep(0.1, 0.7, uMorph));
  if (kind == GROUND) {
    float r = length(aTree.xz);
    float glint = flash(uTime * (0.35 + seed * 0.65) + phase * 40.0, 22.0);
    float wave = 0.5 + 0.5 * sin(r * 2.4 - uTime * 1.2);
    float burstAge = min(uBursts.x, uBursts.y);
    float surge = exp(-pow(r - burstAge * 3.2, 2.0) * 0.8) * exp(-burstAge * 0.9);
    // 内圈光环：暖光绕树巡行；外圈星轨：蓝粉极光反向扫过
    if (variant == 1) {
      float sweep = flash(atan(aTree.z, aTree.x + 1e-5) - uTime * 0.28, 4.0);
      return CHAMPAGNE * (0.34 + 0.88 * sweep + 0.55 * glint + 0.75 * surge) * uIgnite;
    }
    if (variant >= 2) {
      float ang = atan(aTree.z, aTree.x + 1e-5);
      float sweep = flash(-ang - uTime * 0.2, 4.0);
      return mix(AURORA, ROSE, 0.5 + 0.5 * sin(ang * 2.0 + uTime * 0.3)) * (0.28 + 0.78 * sweep + 0.48 * glint + 0.6 * surge) * uIgnite;
    }
    // 树脚下的光毯被树映成香槟色，往外渐融进蓝粉极光星尘
    return mix(CHAMPAGNE, mix(AURORA, ROSE, 0.45), smoothstep(1.4, 5.8, r)) *
      ((0.5 + 0.25 * wave) * exp(-r * 0.4) + 0.1 * exp(-r * 0.15) + 1.05 * glint + 0.8 * surge) *
      (0.35 + 0.65 * uIgnite);
  }
  if (kind == SNOW) return vec3(0.9, 0.94, 1.0) * (0.5 + 0.4 * seed) * (1.0 - smoothstep(0.0, 0.35, uMorph));
  if (kind == BOKEH) return vec3(0.0);
  return mix(CHAMPAGNE, IVORY, 0.6) * 1.45 * uGlow * (1.0 - 0.6 * smoothstep(0.15, 0.75, uMorph));
}

/** 金粉从星星散开，略带螺旋卷曲，悬停空气中末段明灭着熄掉 */
vec3 spark(float seed, out vec3 position) {
  float t = aGalaxy.x < 0.5 ? uBursts.x : uBursts.y;
  float morph = smoothstep(0.0, 1.0, clamp(uMorph / 0.6, 0.0, 1.0));
  float curl = t * (0.8 + seed * 1.2);
  vec3 vel = spinY(aTree, curl);
  position = mix(TOP, vec3(0.0), morph) + vel * (1.0 - exp(-2.0 * t)) / 2.0 - vec3(0.0, 0.22 * t * t, 0.0);
  float life = aGalaxy.y;
  if (t > life) return vec3(0.0);
  float fade = exp(-0.68 * t) * (1.0 - smoothstep(life * 0.5, life, t));
  float flicker = t > life * 0.35 ? 0.35 + 0.65 * step(0.28, hash(seed * 7.0 + floor(t * 14.0))) : 1.0;
  vec3 tintSpark = seed > 0.78 ? mix(AURORA, ROSE, fract(seed * 7.3)) : mix(GOLD, IVORY, aGalaxy.z);
  return tintSpark * 2.6 * fade * flicker + IVORY * 1.6 * exp(-8.5 * t);
}

/** 光尘沿螺旋从树脚升到树顶，散成星河时仍在星云中轻轻流转 */
vec3 dust(float phase, float seed, out vec3 position) {
  float h = fract(phase + uTime * aTree.y);
  float angle = aTree.x + h * TAU * 1.6;
  float radius = mix(RADIUS * (1.0 - h) * 1.08 + aTree.z, 3.5 + aTree.z * 4.5, uMorph);
  float y = mix(BASE + h * HEIGHT, (h - 0.5) * 4.5, uMorph);
  position = spinY(vec3(cos(angle) * radius, y, sin(angle) * radius), uYaw);
  float shimmer = 0.65 + 0.35 * sin(uTime * (0.7 + seed * 1.4) + phase * TAU);
  vec3 hue = int(phase) >= 1 ? mix(AURORA, ROSE, seed) : mix(CHAMPAGNE, IVORY, seed);
  return hue * 1.15 * sin(h * PI) * shimmer * uIgnite * mix(1.0, 0.42, smoothstep(0.0, 0.6, uMorph));
}

void main() {
  int kind = int(aData.w + 0.5);
  float phase = aData.x;
  float seed = hash(fract(phase) * 13.7 + aData.z * 101.0 + aTree.x);
  vec3 position;
  vec3 color;
  float morphed = 0.0;
  vVariant = int(phase);

  if (kind == SPARK) {
    color = spark(seed, position);
  } else if (kind == DUST) {
    color = dust(phase, seed, position);
  } else if (kind == SNOW) {
    float y = mod(aTree.y - uTime * (0.45 + seed * 0.55) + 10.0, 20.0) - 10.0;
    position = vec3(
      aTree.x + sin(uTime * 0.5 + phase * TAU) * 0.5 + sin(uTime * 0.17 + seed * 9.0) * 0.4,
      y,
      aTree.z + cos(uTime * 0.14 + phase * TAU) * 0.5
    );
    color = tint(kind, phase, seed) * smoothstep(10.0, 6.8, abs(position.y));
  } else if (kind == BOKEH) {
    position = aTree + vec3(sin(uTime * 0.05 + phase * TAU) * 1.8, cos(uTime * 0.04 + phase * 9.0) * 1.0, 0.0);
    color = tint(kind, phase, seed);
  } else {
    vec3 tree = spinY(aTree, uYaw);
    vec3 far = galaxy(aGalaxy);
    // 每个光点按自己的延迟出发，走同一条变速曲线（与 math.js 的 blastOut、gatherIn 一致）：
    // 炸开时起手极快、冲过头再收回；聚拢时一开始就收得快，轻轻落定
    float q = clamp((uMorph - aData.y * STAGGER) / (1.0 - STAGGER), 0.0, 1.0);
    float s = 1.0 - q;
    float travel = uBlast > 0.5
      ? 1.0 - s * s * s * (1.0 - 3.2 * q)
      : q * q * q * (2.6 - 1.6 * q);
    float p = clamp(travel, 0.0, 1.0);
    // 从树上径直飞向落点，不绕圈
    position = mix(tree, far, travel);
    color = tint(kind, phase, seed);
    // 音乐响一下，灯串、珍珠链、星芒和粉色小灯跟着亮一下；树身只是微微起伏
    bool lamp = kind == GARLAND || kind == PEARL || kind == GLINT || (kind == FOLIAGE && vVariant == 3);
    color *= 1.0 + uPulse * (lamp ? 0.9 : 0.18);
    // 朝着镜头的一面亮，背面与侧面沉下去，树才有体积；散成星河后不再区分
    if (kind == FOLIAGE || kind == GARLAND || kind == PEARL || kind == GLINT) {
      float facing = tree.z / max(length(tree.xz), 0.2);
      color *= mix(1.0, mix(0.34, 1.12, smoothstep(-0.9, 0.75, facing)), 1.0 - p);
    }
    // 炸开后由内到外染成暖白、香槟金、腮红粉、极光蓝，像烟花一层层烧出去；球饰保持原色
    if (kind != ORNAMENT) {
      float out01 = length(vec2(aGalaxy.x, aGalaxy.z - BLAST_Y)) / BLAST_R;
      vec3 hue = mix(mix(IVORY, CHAMPAGNE, smoothstep(0.0, 0.35, out01)), mix(BLUSH, AURORA, smoothstep(0.75, 1.3, out01)), smoothstep(0.3, 0.8, out01));
      color = mix(color, hue * (0.7 + 1.4 * dot(color, vec3(0.3, 0.5, 0.2))), 0.7 * p);
    }
    // 光核里挤着很多颗，各自收一点，免得糊成一团白
    if (kind != ORNAMENT) color *= mix(1.0, mix(0.22, 1.0, smoothstep(0.4, 4.2, aGalaxy.x)), p);
    // 每颗光点各自明灭
    color *= mix(1.0, 0.7 + 0.75 * flash(uTime * (0.6 + seed * 1.6) + seed * 40.0, 2.5), p);
    // 离镜头近的亮、远的沉下去，前后才分得开
    color *= mix(1.0, mix(0.16, 1.5, smoothstep(-REACH * 0.8, REACH * 0.8, position.z)), p);
    morphed = p;
  }
  // 飞的途中光点挤在一起，叠起来会比两头都亮，收一点
  float flight = uMorph * (1.0 - uMorph) * (uBlast > 0.5 ? 1.0 - uMorph : 1.0);
  if (kind != ORNAMENT) color *= 1.0 - (uBlast > 0.5 ? 2.6 : 1.1) * flight;
  // 尺寸归一化：大颗的压暗一些，免得在树锥内叠成白斑
  if (kind == FOLIAGE || kind == GROUND) color *= min(1.0, 0.072 / max(aData.z, 0.03));
  if (kind == DUST || kind == STAR) color *= min(1.0, sqrt(0.095 / max(aData.z, 0.04)));
  color *= uDim;
  // 第二遍画倒影：只有贴近地面的树身、灯串与光尘照进地面，越高越淡，像一层磨过的暗镜
  if (uReflect > 0.5) {
    float height = position.y - FLOOR;
    bool mirrored = kind == FOLIAGE || kind == GARLAND || kind == PEARL || kind == GLINT || kind == DUST;
    color *= mirrored && height < 5.0 ? 0.3 * exp(-height * 0.5) * (1.0 - morphed) * (1.0 - uMorph) : 0.0;
    position.y = FLOOR - height;
  }
  vKind = kind;
  vScale = 1.0;

  // 不亮的点整个裁掉，不占填充
  if (color == vec3(0.0)) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = color;
    vSharp = 1.0;
    return;
  }

  vec4 view = uView * vec4(position, 1.0);
  vec4 clip = uProj * view;
  float depth = max(-view.z, 0.05);
  // 炸开后镜头在烟花里面：擦着镜头飞过的光点淡出，不糊成一块圆斑
  color *= mix(1.0, smoothstep(2.0, 7.0, depth), morphed);
  // 拉近看时，挡在照片前面的光点让开；正常距离下不受影响
  if (kind != ORNAMENT) color *= mix(mix(0.22, 1.0, smoothstep(6.0, 13.0, depth)), 1.0, morphed);
  float swell = 1.0;

  // 指针星尘力场：指针周围的发光光珠体积膨大并产生流光涡旋，亮度克制不刺眼
  if (kind != ORNAMENT && kind != FLARE && uPointer.z > 0.01 && clip.w > 0.1) {
    vec2 ndc = clip.xy / clip.w;
    float aspect = uProj[1][1] / max(uProj[0][0], 1e-4);
    vec2 dp = (ndc - uPointer.xy) * vec2(aspect, 1.0);
    float wake = exp(-dot(dp, dp) / 0.055) * uPointer.z;
    if (wake > 0.002) {
      vec2 swirlDir = normalize(vec2(-dp.y, dp.x) + dp * 0.35 + 1e-5);
      view.xy += swirlDir * wake * (0.12 + 0.24 * uPointer.w) * clamp(depth * 0.08, 0.25, 1.5);
      clip = uProj * view;
      color *= 1.0 + wake * (0.35 + 0.55 * uPointer.w);
      color += mix(CHAMPAGNE, mix(AURORA, ROSE, 0.5), 0.55) * wake * 0.12 * (0.4 + uPointer.w);
      swell = 1.0 + wake * (0.28 + 0.25 * uPointer.w);
    }
  }

  gl_Position = clip;
  // 炸开后光点大一圈，离得远也看得清
  float px = aData.z * swell * (1.0 + 0.2 * morphed) * uPixelScale / depth;

  // 球饰是实心的：不做景深，拿起照片时多暗一层
  if (kind == ORNAMENT) {
    gl_PointSize = min(aData.z * swell * uPixelScale / depth, uMaxPoint);
    vSharp = 1.0;
    vColor = color * uDim;
    return;
  }

  // 树顶的星自己画形状；远处的灯始终是失焦的圆斑
  if (kind == FLARE || kind == BOKEH) {
    gl_PointSize = min(px, uMaxPoint);
    vSharp = kind == FLARE ? 1.0 : 0.0;
    vColor = max(color, 0.0);
    return;
  }

  float sharp = max(px, 1.0);
  float blur = min(uAperture * uPixelScale * abs(1.0 / uFocus - 1.0 / depth), uMaxBlur);
  float size = sqrt(sharp * sharp + blur * blur);
  float coverage = min(px, 1.0);
  vSharp = sharp / size;
  vColor = max(color, 0.0) * coverage * coverage * vSharp * vSharp;
  // 对上焦的闪光点把精灵放大，留出画星芒的地方；失焦的不放大，免得白白填充
  float sprite = kind == GLINT && vSharp > 0.5 ? min(size * SPIKES, uMaxPoint) : size;
  vScale = sprite / size;
  gl_PointSize = sprite;
}
