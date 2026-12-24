#version 300 es
precision highp float;
precision highp int;

// 烟花的弹道：每颗星一条拖尾。星点带着初速飞出去，被空气拖慢，再一起往下坠；尾巴就是它刚走过的路，越旧越暗
uniform float uTime;
uniform float uAspect;
uniform float uGround;
uniform float uPixel;
uniform float uScale;
uniform int uShell;

out vec3 vLight;
out float vAcross;

#include <constants>
#include <palette>

#include <hash>

#include <shells>

const float SPINE = 15.0;

/** 花型：一颗星炸开时朝哪飞、飞多快 */
vec2 launch(Shell s, float n, float total, float own, out float core) {
  core = 0.0;
  float turn = n * 2.39996 + s.seed * 6.28;
  if (s.kind == 5.0) {
    // 喷花朝上张开一个扇面，中间高、两边低
    float lean = (fract(n * 0.618) - 0.5) * 1.05;
    return vec2(sin(lean), cos(lean)) * (0.5 + 0.5 * own) * (1.0 - 0.3 * abs(lean));
  }
  if (s.kind == 2.0 || s.kind == 3.0) {
    // 图形：三圈轮廓，越往里越小
    float ring = mod(n, 3.0);
    float scale = ring < 1.0 ? 1.0 : ring < 2.0 ? 0.72 : 0.44;
    float a = floor(n / 3.0) / 50.0 * 6.2831853;
    core = 1.0 - scale;
    if (s.kind == 2.0) return vec2(sin(a) * sin(a) * sin(a), (13.0 * cos(a) - 5.0 * cos(2.0 * a) - 2.0 * cos(3.0 * a) - cos(4.0 * a) + 2.0) / 16.0) * scale * 1.05;
    const float K = 0.62831853;
    float b = abs(mod(a + K, 2.0 * K) - K);
    return vec2(sin(a), cos(a)) * scale * 0.62 * sin(K) / (0.5 * sin(K - b) + sin(b)) * 0.95;
  }
  if (s.kind == 4.0 && n >= 104.0) {
    // 斜斜一道光环套在球外面
    float a = (n - 104.0) / 46.0 * 6.2831853;
    float tilt = 0.35 * (s.seed - 0.5) + s.side * 0.3;
    vec2 e = vec2(cos(a), sin(a) * 0.3) * 1.45;
    return vec2(cos(tilt) * e.x - sin(tilt) * e.y, sin(tilt) * e.x + cos(tilt) * e.y);
  }
  // 均匀铺满一个球面，投影过来才有前后；两成是里面一层小花心
  float z = 1.0 - 2.0 * (n + 0.5) / total;
  core = step(own, 0.2);
  return vec2(cos(turn), sin(turn)) * sqrt(1.0 - z * z) * mix(mix(0.86, 1.0, fract(own * 7.0)), 0.42, core);
}

void main() {
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  vLight = vec3(0.0);
  vAcross = 0.0;
  float n = float(gl_InstanceID);
  Shell s = SHELL[uShell];
  bool last = s.index == float(SHELLS - 1);

  float back = floor(float(gl_VertexID) * 0.5) / SPINE;
  float side = float(gl_VertexID & 1) * 2.0 - 1.0;
  float own = hash(vec2(n + 0.5, s.index * 7.0 + s.seed * 50.0));
  vec2 here;
  vec2 ahead;
  vec3 light;
  float width;

  if (s.age < 0.0) {
    // 升空：一颗亮头拖一道火星，越升越慢
    if (n > 0.5) return;
    float now = 1.0 + s.age / RISE;
    float then = max(now - back * 0.34, 0.0);
    float sway = (s.seed - 0.5) * 0.05;
    here = vec2(s.at.x - sway * (1.0 - then), s.at.y * (1.0 - (1.0 - then) * (1.0 - then)));
    ahead = vec2(sway, max(s.at.y * 2.0 * (1.0 - then), 0.02));
    light = mix(CHAMPAGNE, GOLD, back) * pow(max(1.0 - back, 0.0), 2.2) * 1.5 * smoothstep(0.0, 0.1, now) * (1.0 - 0.6 * now);
    width = 0.0016;
  } else {
    bool willow = s.kind == 1.0;
    bool mine = s.kind == 5.0;
    bool shape = s.kind == 2.0 || s.kind == 3.0;
    float drag = willow ? 1.25 : mine ? 1.5 : shape ? 3.2 : 2.5;
    float fall = willow ? 0.105 : mine ? 0.16 : shape ? 0.035 : 0.06;
    float life = s.life * (0.68 + 0.32 * own);
    float trail = min(willow ? 1.5 : mine ? 0.75 : shape ? 0.22 : 0.5, EMBER);
    // 这一节尾巴是多久以前留下的
    float ago = back * trail;
    float then = s.age - ago;
    if (then < 0.0) { then = 0.0; }
    float core;
    vec2 speed = launch(s, n, last ? 320.0 : s.kind == 4.0 ? 104.0 : 150.0, own, core) * s.size;
    float spent = exp(-drag * then);
    here = s.at + speed * (1.0 - spent);
    here.y -= fall * (then - (1.0 - spent) / drag);
    // 余烬留在原地，也慢慢往下飘
    here.y -= 0.012 * ago * ago;
    ahead = speed * drag * spent - vec2(0.0, fall * (1.0 - spent)) + vec2(0.0, -1e-4);

    // 星点自己：白热、转成本色、烧成暗红，最后熄灭；早早留下的火星跟着变冷
    float burnt = then / life;
    float burning = exp(-burnt * 1.5) * (1.0 - smoothstep(0.4, 1.0, burnt));
    float cooled = pow(max(1.0 - back, 0.0), willow ? 1.3 : 1.9) * exp(-ago * (willow ? 0.9 : 1.8));
    vec3 tone = mix(s.hue, s.heart, max(core, willow ? 0.25 : 0.0));
    vec3 hot = mix(IVORY, tone, smoothstep(0.0, 0.3, then + 0.35 * ago));
    vec3 color = mix(hot, tone * vec3(0.9, 0.42, 0.34), smoothstep(0.45, 1.0, burnt + 0.35 * back));
    // 快熄灭时明灭不定，每颗的节奏不同
    float flicker = 1.0 - smoothstep(0.35, 0.8, burnt) * 0.7 * (0.5 + 0.5 * sin(uTime * (9.0 + 8.0 * own) + own * 60.0 + back * 9.0));
    float head = 1.0 + 2.6 * (1.0 - smoothstep(0.0, 0.09, back));
    // 刚炸开时上百颗挤在一起，收着点，别糊成一团白
    float crowd = mix(last ? 0.06 : 0.12, 1.0, smoothstep(0.0, 0.45, 1.0 - exp(-drag * s.age)));
    // 金柳和喷花一路洒金粉，尾巴是一粒一粒的
    float grain = willow || mine ? 0.45 + 0.9 * hash(vec2(floor(then * 34.0), n)) : 1.0;
    light = color * burning * cooled * flicker * head * crowd * grain * (0.6 + 0.6 * own) * (shape ? 1.9 : 1.6);
    width = mix(0.0024, 0.0013, back) * (last ? 1.15 : 1.0);
  }

  // 细到不足一个像素的，按覆盖的比例调暗，不会一闪一闪
  float wide = max(width, 1.3 * uPixel);
  light *= width / wide;
  vec2 way = normalize(ahead);
  here += (vec2(-way.y, way.x) * side + (back == 0.0 ? way : vec2(0.0))) * wide;
  // 坠到水面就没了
  light *= smoothstep(-0.002, 0.03, here.y);
  vAcross = side;
  vLight = light;
  gl_Position = vec4(here.x * 2.0 * uScale / uAspect, (here.y * uScale + uGround) * 2.0 - 1.0, 0.0, 1.0);
}
