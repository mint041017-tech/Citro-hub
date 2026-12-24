/** 漫天的雪：近处大而慢地晃，远处细而密 */
float flurry(vec2 p) {
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float grid = 74.0 - 11.5 * fi;
    vec2 q = p * grid + vec2(uTime * (0.2 + 0.1 * fi) + fi * 7.3, uTime * (1.3 + 0.1 * fi));
    q.x += 0.6 * sin(q.y * 0.35 + uTime * 0.3 + fi * 1.7);
    vec2 cell = floor(q);
    float own = hash(cell + fi * 19.0);
    if (own < 0.55) continue;
    vec2 flake = cell + 0.5 + 0.5 * (vec2(own, hash(cell + 3.7 + fi)) - 0.5);
    float size = 0.045 + 0.06 * hash(cell + 8.1) + 0.012 * fi;
    float d = length(q - flake) / size;
    sum += exp(-d * d * 1.3) * (0.25 + 0.6 * own) * (0.95 - 0.11 * fi);
  }
  return sum;
}

/** 第 i 重雪坡的高度：远处的高而缓，近处的低 */
float snowhill(float slide, float i) {
  return 0.075 - 0.03 * i + (0.07 - 0.018 * i) * (noise1(slide * (1.3 + 0.35 * i)) - 0.4) + 0.012 * noise1(slide * 4.7 + 2.0);
}

/** 雪景：月光透过薄云，一重重披雪的松林隐在雾里，雪坡一直铺到树下 */
vec3 snowfallScene(vec3 c, vec2 p, float x, float up, vec2 at, float reach) {
  vec2 centre = uAspect > 0.95 ? vec2(0.29 * uAspect, 0.8) : vec2(0.33 * uAspect, 0.62);
  float radius = min(0.046, 0.1 * uAspect);
  vec3 silver = mix(PLATINUM, BLUSH, 0.1);
  vec3 night = mix(SAPPHIRE, NEBULA, 0.25);
  vec3 moonlit = mix(silver, night, 0.36);
  // 天与地在远处融进同一片雾里
  vec3 haze = night * 0.09 + silver * 0.06 + BLUSH * 0.016;
  vec3 snowing = silver * flurry(p) * 0.4 * gLand;
  // 月亮在右后方，朝它的一侧更亮
  float side = p.x - centre.x;
  float glow = exp(-side * side * 2.6);

  if (up < 0.0) {
    // 雪面近处有起伏，往远处渐渐抹平，接上雪坡和雾
    float far = smoothstep(20.0, 46.0, length(at - uEye.xz));
    vec3 light = mix(moonlit * 0.3, haze * 1.45, far) * (0.82 + 0.4 * glow);
    vec3 field = mix(snowfield(at, reach, light), light, 0.55 + 0.35 * far);
    return mix(c, field + snowing, gLand);
  }

  float r = length(p - centre) / radius;
  vec2 drift = vec2(p.x * 1.1 + uTime * 0.01, p.y * 2.8);
  float cloud = fbm(drift + 0.9 * fbm(drift * 1.5));
  float thick = smoothstep(0.4, 0.72, cloud);
  vec3 sky = mix(haze * 1.1, night * 0.022, pow(smoothstep(0.0, 0.6, up), 0.6));
  sky += c * (1.0 - thick) * smoothstep(0.1, 0.45, up) * 0.7;
  // 云只在月亮附近被照亮，边上镶一道银
  sky += mix(silver, BLUSH, 0.3) * thick * (0.012 + 0.11 * exp(-r * 0.3));
  vec2 q = (p - centre) / radius;
  float disc = 1.0 - smoothstep(1.0 - 3.0 * fwidth(r), 1.0, r);
  float maria = disc > 0.0 ? smoothstep(0.38, 0.66, fbm(q * 1.4 + 12.6 + 0.3 * fbm(q * 2.4))) : 0.0;
  sky += mix(IVORY, silver, 0.35) * (1.0 - 0.6 * thick) * (disc * (1.0 - 0.45 * maria) * 0.6 + 0.16 * exp(-max(r - 1.0, 0.0) * 1.1) + 0.05 * exp(-r * 0.24));
  c = mix(c, sky, gLand);

  // 三重松林与雪坡，越远越淡，林脚都没进雾里
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float near = 0.18 + 0.36 * fi;
    float slide = x + fi * 3.1;
    float hill = snowhill(slide, fi);
    float unit = 0.022 + 0.02 * fi + 0.006 * fi * fi;
    // 林子一丛一丛的：边上的树矮，空处没有树
    float clump = smoothstep(0.24 + 0.07 * fi, 0.62, noise1(slide * (3.4 - 0.3 * fi) + 4.0));
    float height = (up - hill) / (0.5 + 0.5 * clump) + unit * (0.12 + 3.2 * step(clump, 0.04));
    vec2 wood = pines(slide, height, unit, 31.0 + fi * 9.0);
    vec3 bough = mix(haze, night * 0.022, near * 0.95);
    bough = mix(bough, moonlit * (0.1 + 0.24 * near) * (0.8 + 0.6 * glow), wood.y * 0.8);
    bough = mix(bough, haze, 0.55 * exp(-max(up - hill, 0.0) / (unit * 0.8)));
    c = mix(c, bough, wood.x * gLand);

    float cover = below(up, hill);
    if (cover <= 0.0) continue;
    float rate = 1.3 + 0.35 * fi;
    float tilt = noise1((slide + 0.03) * rate) - noise1((slide - 0.03) * rate);
    float depth = max(hill - up, 0.0);
    vec3 slope = mix(haze * 1.25, moonlit * 0.24, near) * (0.82 + 0.4 * glow) * (1.0 + 2.6 * tilt + 0.35 * (fbm(vec2(slide * 5.0, up * 26.0)) - 0.5));
    slope = mix(slope, haze * 1.45 * (0.82 + 0.4 * glow), smoothstep(0.0, 0.06, depth) * 0.7);
    c = mix(c, slope, cover);
  }
  return c + snowing;
}
