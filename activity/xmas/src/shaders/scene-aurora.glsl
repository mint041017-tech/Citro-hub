#ifdef GLOW
const int LAYERS = 44;
const float STEP = 0.8 / float(LAYERS);

/** 极光：一张张竖立的薄幕，从下沿起逐层往上累积，所以下沿锐利、上方散成光束 */
vec3 auroraLight(float x, float up) {
  if (up <= 0.0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  // 相邻像素错开一点起点，交错的排法铺大以后互相抵消，看不出颗粒
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * STEP * 0.5;
  vec3 low = mix(AURORA, vec3(0.12, 1.0, 0.62), 0.5);
  vec3 mid = mix(NEBULA, AURORA, 0.25);
  vec3 high = mix(ROSE, BLUSH, 0.35);
  float t = uTime * 0.12;
  for (int i = 0; i < LAYERS; i++) {
    float h = float(i) * STEP + jitter;
    vec2 q = vec2(x * 1.6, 1.0) * (1.0 + h) / (up + 0.24);
    float s = q.y * 1.5 + 1.0 * sin(q.x * 0.6 + t) + 0.42 * sin(q.x * 1.6 - t * 1.3 + q.y * 0.5) + 0.12 * sin(q.x * 4.7 + t * 2.1);
    float sheet = sin(s);
    sheet = exp(-sheet * sheet * 34.0);
    // 不在光幕上的多半是空的
    if (sheet < 0.001) continue;
    float patches = 0.3 + 0.7 * smoothstep(-0.8, 0.6, sin(q.x * 0.5 - t * 0.7 + 1.4 * sin(q.y * 0.5 + 1.0)));
    float rays = 0.5 + 0.5 * sin(q.x * 11.0 + 2.6 * sin(q.x * 3.7 + t * 3.0));
    vec3 hue = mix(mix(low, mid, smoothstep(0.04, 0.24, h)), high, smoothstep(0.22, 0.6, h));
    sum += hue * sheet * patches * mix(0.4, 1.0, rays) * exp(-h * 3.3);
  }
  // 光幕之间弥漫的一层柔光
  float veil_ = fbm(vec2(x * 1.6 + t * 0.4, up * 2.2 - t * 0.3));
  vec3 mist = mix(mid, high, smoothstep(0.1, 0.6, up)) * 0.1 * veil_ * veil_ * mix(smoothstep(0.0, 0.25, up), 1.0, gLand);
  return sum * 8.68 / float(LAYERS) * smoothstep(0.02, 0.14, up) + mist;
}

#else
/** 极光已经先画在一张小图里，x、up 是远景里的位置；湖面倒影也从这里取 */
uniform sampler2D uGlow;
vec3 auroraLight(float x, float up) {
  return texture(uGlow, vec2((x - uYaw * 0.045) * uScale / uAspect + 0.5, gGround + up * uScale)).rgb;
}

vec3 auroraScene(vec3 c, float x, float up, vec2 at, float reach) {
  // 冰湖：把天和山倒过来看，冰面有细纹、裂隙和薄雪
  bool lake = up < 0.0;
  if (lake && gLand <= 0.0) return c;
  float ripple = lake ? vnoise(at * vec2(0.5, 1.4) + uTime * 0.05) - 0.5 : 0.0;
  float sx = x + ripple * 0.02;
  float sy = lake ? -up * 1.1 + abs(ripple) * 0.02 : up;
  vec3 glow = mix(AURORA, mix(vec3(0.12, 1.0, 0.62), ROSE, 0.4), 0.45);
  vec3 col = (lake ? NIGHT_LOW : c) + auroraLight(sx, sy) + glow * 0.05 * exp(-sy * 5.0) * gLand;
  vec3 haze = mix(mix(glow, SAPPHIRE, 0.35), ROSE, 0.2) * 0.085 + NIGHT_LOW;
  vec3 snow = mix(PLATINUM, glow, 0.35);
  col = mountain(col, sy, sx * 1.5 + 40.0, 0.0, 0.25, haze * 0.7, snow * 0.17, haze);
  col = mountain(col, sy, sx * 2.2 + 11.3, 0.0, 0.15, haze * 0.3, snow * 0.34, haze * 0.8);
  if (!lake) return col;
  float near = smoothstep(55.0, 15.0, reach);
  vec2 warp = at * 0.35 + vec2(vnoise(at * 0.8), vnoise(at * 0.8 + 9.0)) * 1.2;
  float crack = pow(1.0 - abs(2.0 * vnoise(warp) - 1.0), 60.0) + 0.5 * pow(1.0 - abs(2.0 * vnoise(warp * 2.3 + 4.0) - 1.0), 50.0);
  float frost = smoothstep(0.48, 0.74, fbm(at * vec2(0.16, 0.3) + 2.0));
  vec3 ice = col * mix(0.8, 0.55, near) + mix(PLATINUM, glow, 0.4) * 0.05 * crack * near;
  ice += mix(CHAMPAGNE, BLUSH, 0.35) * 0.06 * exp(-dot(at, at) / 30.0) * uIgnite * (1.0 + 2.0 * crack);
  col = mix((ice + lamplight(at) * 0.6) * (1.0 - 0.6 * contact(at)), snowfield(at, reach, mix(PLATINUM, AURORA, 0.45) * 0.035), frost * 0.7);
  return mix(c, col, gLand);
}
#endif
