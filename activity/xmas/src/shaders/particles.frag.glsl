#version 300 es
precision highp float;
precision highp int;

in vec3 vColor;
in float vSharp;
in float vScale;
flat in int vKind;
flat in int vVariant;
out vec4 outColor;

#include <constants>
#include <palette>

/** 清晰时是一颗边缘利落的实心亮点，外面几乎不带光晕；失焦后是无边框柔雾 */
float spot(float d2) {
  float core = 1.0 - smoothstep(0.17, 0.3, d2);
  float halo = pow(max(1.0 - d2, 0.0), 3.0);
  float sharpGlow = 0.95 * core + 0.05 * halo;
  float softMist = pow(max(1.0 - d2, 0.0), 3.0) * 0.48;
  return mix(softMist, sharpGlow, smoothstep(0.25, 0.85, vSharp));
}

/** 一道从中心向两端收尖的细光芒，reach 是长度，越往外越细越淡 */
float ray(vec2 c, float angle, float reach) {
  vec2 dir = vec2(cos(angle), sin(angle));
  float t = max(1.0 - abs(dot(c, dir)) / reach, 0.0);
  float across = abs(dot(c, vec2(-dir.y, dir.x))) / (0.2 + 0.8 * t);
  return t * t * t * (exp(-across * 160.0) + 0.14 * exp(-across * 28.0));
}

void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(c, c);

  if (vKind == FLARE) {
    // 冠顶的五角星：每个角折成一明一暗两个面，外面一圈柔光和纤细的星芒
    float r = sqrt(d2);
    float slice = mod(atan(c.x, -c.y) + PI / 5.0, TAU / 5.0) - PI / 5.0;
    float edge = 0.150 * 0.42 * sin(PI / 5.0) / (0.42 * sin(PI / 5.0 - abs(slice)) + sin(abs(slice)));
    float aa = fwidth(r);
    float body = 1.0 - smoothstep(-aa, aa, r - edge);
    float facet = slice > 0.0 ? 0.95 : 0.5;
    vec3 gold = mix(GOLD, IVORY, 0.35 + 0.5 * smoothstep(0.12, 0.0, r)) * (facet + 0.5 * smoothstep(edge * 0.55, edge, r));
    float light = 0.34 * exp(-r * 13.0) + 0.06 * exp(-r * 3.8);
    light += 0.55 * ray(c, 0.5 * PI, 0.9) + 0.42 * ray(c, 0.0, 0.62);
    light += 0.2 * (ray(c, 0.25 * PI, 0.36) + ray(c, 0.75 * PI, 0.36));
    outColor = vec4(gold * body * length(vColor) * 0.62 + vColor * light, 1.0);
    return;
  }

  if (vKind == SNOW) {
    // 雪片是一小团没有硬核的绒，和树上颗粒分明的光点区分开
    outColor = vec4(vColor * exp(-d2 * 4.5) * (1.0 - smoothstep(0.7, 1.0, d2)), 1.0);
    return;
  }

  if (vKind == ORNAMENT) {
    // 单色的圣诞球，顶上一个金色小帽；另有一种是鼓鼓的心。透明度交给多重采样的覆盖率，边缘平滑
    vec2 p = vec2(c.x, -c.y);
    vec2 b;
    float alpha;
    if (vVariant == 3) {
      vec2 q = vec2(p.x, p.y + 0.1) * 1.3;
      float a = dot(q, q) - 1.0;
      float f = a * a * a - q.x * q.x * q.y * q.y * q.y;
      if (f > 0.0) discard;
      b = q * 0.72;
      alpha = 1.0 - smoothstep(-0.06, 0.0, f);
    } else {
      b = (p - vec2(0.0, -0.08)) / 0.88;
      float cap = max(abs(p.x) - 0.12, abs(p.y - 0.84) - 0.08);
      if (dot(b, b) > 1.0 && cap > 0.0) discard;
      if (dot(b, b) > 0.92 && cap < 0.0) {
        outColor = vec4(GOLD * vColor * (0.3 + 0.9 * (1.0 - abs(p.x) / 0.12)), 1.0);
        return;
      }
      alpha = 1.0 - smoothstep(0.88, 1.0, dot(b, b));
    }
    float r2 = min(dot(b, b), 1.0);
    vec3 n = vec3(b, sqrt(1.0 - r2));
    float key = max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0);
    float fresnel = pow(max(1.0 - n.z, 0.0), 3.0);
    // 左上一块柔光、一颗锐利的亮点，右下映着树里的暖光，外缘接一抹蓝粉极光反光
    vec2 soft = (b - vec2(-0.34, 0.36)) * vec2(1.0, 0.7);
    vec2 point = b - vec2(-0.3, 0.42);
    vec2 bounce = b - vec2(0.4, -0.5);
    float sheen = exp(-dot(soft, soft) * 18.0);
    float spark = exp(-dot(point, point) * 500.0);
    float warm = exp(-dot(bounce, bounce) * 14.0);
    vec3 skyRim = mix(AURORA, ROSE, 0.38);
    vec3 color;
    if (vVariant == 0) {
      // 香槟金属：几乎没有漫反射，明暗全靠反射
      color = GOLD * (0.1 + 0.3 * key + 1.4 * sheen + 1.1 * warm + 0.5 * fresnel) + skyRim * 0.28 * fresnel + IVORY * 2.2 * spark;
    } else if (vVariant == 1) {
      // 珍珠：柔和的漫反射，一层宽宽的光泽
      color = IVORY * (0.14 + 0.55 * key + 0.45 * sheen + 1.1 * spark) + CHAMPAGNE * 0.3 * warm + mix(PLATINUM, skyRim, 0.4) * 0.28 * fresnel;
    } else if (vVariant == 2) {
      // 玫瑰玻璃：通透的深玫瑰色球身，边缘一圈腮红粉与极光交织的反光
      color = BAUBLE * (0.16 + 0.42 * key + 0.5 * sheen) + BAUBLE_SOFT * (0.6 * fresnel + 0.7 * warm) + skyRim * 0.3 * fresnel + IVORY * (0.35 * sheen + 2.4 * spark);
    } else {
      // 心：腮红粉的珠光漆面
      color = BAUBLE_SOFT * (0.22 + 0.6 * key + 0.7 * sheen + 0.5 * warm) + IVORY * (0.3 * fresnel + 2.0 * spark);
    }
    outColor = vec4(color * vColor, alpha);
    return;
  }

  if (vScale > 1.0) {
    // 放大过的闪光点：中心光核 + 十字主星芒 + 45° 细微斜芒
    vec2 a = abs(c);
    vec2 reach = pow(max(1.0 - a, 0.0), vec2(2.0));
    float spikes = exp(-a.x * 42.0) * reach.y + exp(-a.y * 42.0) * reach.x;
    vec2 diag = abs(vec2(c.x + c.y, c.x - c.y)) * 0.7071;
    vec2 dReach = pow(max(1.0 - diag * 1.4, 0.0), vec2(2.0));
    float crossDiag = exp(-diag.x * 46.0) * dReach.y + exp(-diag.y * 46.0) * dReach.x;
    float q2 = d2 * vScale * vScale;
    float body = q2 < 1.0 ? spot(q2) : 0.0;
    outColor = vec4(vColor * (body + (0.52 * spikes + 0.24 * crossDiag) * smoothstep(0.5, 0.88, vSharp)), 1.0);
    return;
  }

  if (d2 > 1.0) discard;
  outColor = vec4(vColor * spot(d2), 1.0);
}
