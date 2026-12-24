/** 一排小屋。height 为离地高度，size 是一格的宽度，haze 是远处的空气色 */
vec3 houses(vec3 c, float x, float height, float size, float seed, vec3 haze, float dim) {
  float cell = floor(x / size);
  float pick = hash(vec2(cell, seed));
  vec2 q = vec2(fract(x / size) - 0.5 - 0.12 * (hash(vec2(cell, seed + 2.0)) - 0.5), height / size);
  // 空地，或者高过炊烟
  if (pick < 0.2 || q.y > 5.0) return c;
  float church = step(0.88, pick);
  float wide = mix(0.2 + 0.12 * hash(vec2(cell, seed + 3.0)), 0.13, church);
  float wall = mix(0.24 + 0.16 * pick, 0.62, church);
  float pitch = mix(1.05, 3.4, church);
  float ax = abs(q.x);
  float px = 0.0016 / size;
  float inWall = smoothstep(px, -px, ax - wide) * step(q.y, wall + 0.05);
  float roof = wall + (wide + 0.05 - ax) * pitch;
  float eave = step(ax, wide + 0.05) * step(wall - 0.02 + 0.03 * ax, q.y);
  float inRoof = eave * smoothstep(px, -px, q.y - roof);
  float stack = step(abs(q.x - wide * 0.5), 0.032) * step(q.y, wall + wide * 0.95) * step(wall, q.y) * (1.0 - church);
  vec3 timber = mix(GOLD, NEBULA, 0.4) * (0.010 + 0.006 * step(0.5, fract(q.y * 26.0)));
  c = mix(c, mix(timber, haze, dim), max(inWall, stack) * gLand);
  // 屋顶一层厚雪，沿坡面有明暗，檐口挂一圈小灯
  float thick = smoothstep(0.0, 0.09, roof - q.y);
  vec3 cap = mix(PLATINUM, SAPPHIRE, 0.4) * mix(0.2, 0.09, thick) * (q.x < 0.0 ? 1.15 : 0.7);
  c = mix(c, mix(cap, haze, dim), inRoof * gLand);
  float bulb = exp(-pow((q.y - wall + 0.025) / 0.014, 2.0)) * smoothstep(0.32, 0.1, abs(fract(q.x * 21.0) - 0.5)) * step(ax, wide + 0.04);
  vec3 tint = hash(vec2(floor(q.x * 21.0), cell)) > 0.5 ? BULB_A : BULB_B;
  float flicker = 0.85 + 0.15 * sin(uTime * (0.7 + pick) + pick * 40.0);
  float glow = (1.0 - dim) * gLand;
  c += tint * bulb * 0.75 * glow * (0.7 + 0.3 * sin(uTime * 2.0 + q.x * 60.0));
  // 窗：带十字窗棂；中间一扇门
  vec2 pane = abs(vec2(ax - wide * 0.56, q.y - wall * 0.52)) / vec2(0.05, 0.07);
  float glass = step(max(pane.x, pane.y), 1.0) * smoothstep(0.08, 0.16, min(pane.x, pane.y));
  c += mix(GOLD, CHAMPAGNE, 0.45) * glass * (0.62 + 0.3 * pane.y) * flicker * glow;
  c += GOLD * 0.06 * exp(-dot(pane, pane) * 0.07) * flicker * glow;
  float door = step(abs(q.x), 0.034) * step(q.y, wall * 0.62);
  c = mix(c, ROSE * 0.05 + haze * dim, door * inWall * gLand);
  // 炊烟
  float rising = q.y - wall - wide * 0.95;
  float drift = q.x - wide * 0.5 - 0.16 * rising - 0.05 * sin(rising * 5.0 - uTime * 0.6);
  float puff = 0.6 + 0.4 * vnoise(vec2(drift * 9.0, rising * 5.0 - uTime * 0.5));
  c += PLATINUM * 0.022 * puff * step(0.0, rising) * exp(-rising * 1.7) * exp(-pow(drift / (0.025 + 0.09 * max(rising, 0.0)), 2.0)) * glow * (1.0 - church);
  return c;
}

vec3 villageScene(vec3 c, float x, float up, vec2 at, float reach) {
  vec3 haze = mix(SAPPHIRE, NEBULA, 0.55) * 0.062 + GOLD * 0.008;
  vec3 snow = mix(PLATINUM, SAPPHIRE, 0.4);
  if (up < 0.0) {
    vec3 field = snowfield(at, reach, snow * 0.05);
    // 窗光洒在屋前的雪上
    field += GOLD * 0.09 * exp(up * 30.0) * (0.6 + 0.4 * noise1(x * 14.0));
    return mix(c, field, gLand);
  }
  c += haze * 1.1 * exp(-up * 7.0) * gLand;
  c = mountain(c, up, x * 1.3 + 71.0, 0.0, 0.26, haze * 0.5, snow * 0.07, haze);
  // 三层由远及近：山坡上的人家、松林、村口的小屋
  float slope = 0.055 + 0.03 * sin(x * 3.1 + 1.0) + 0.012 * sin(x * 9.0);
  vec2 wood = pines(x + 2.0, up - slope, 0.026, 3.0);
  c = mix(c, haze * 0.55 + snow * 0.05 * wood.y, wood.x * step(slope, up) * gLand);
  c = houses(c, x + 0.02, up - slope, 0.062, 5.0, haze, 0.42);
  float hillside = below(up, slope);
  if (hillside > 0.0) c = mix(c, mix(snow * 0.07, haze, 0.35) * (0.8 + 0.4 * fbm(vec2(x * 9.0, up * 40.0))), hillside);
  float bank = 0.012 + 0.01 * sin(x * 5.0 + 2.0);
  vec2 firs = pines(x + 7.3, up - bank + 0.14 * smoothstep(0.56, 0.4, noise1(x * 5.0 + 3.0)), 0.05, 9.0);
  c = mix(c, NIGHT_LOW + haze * 0.2 + snow * 0.11 * firs.y, firs.x * step(bank, up) * gLand);
  c = houses(c, x + 0.31, up - bank, 0.125, 11.0, haze, 0.0);
  return mix(c, snow * 0.056, below(up, bank));
}
