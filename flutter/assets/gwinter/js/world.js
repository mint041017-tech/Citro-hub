(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});
  const EXTENT = W.WORLD_EXTENT;
  const MAP_PX = 2200;
  const MAP_SCALE = MAP_PX / (EXTENT * 2);

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function ell(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, W.TAU);
  }

  function lg(ctx, x0, y0, x1, y1, stops) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }

  function segDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax;
    const vy = by - ay;
    const wx = px - ax;
    const wy = py - ay;
    const c1 = vx * wx + vy * wy;
    if (c1 <= 0) return Math.hypot(px - ax, py - ay);
    const c2 = vx * vx + vy * vy;
    if (c2 <= c1) return Math.hypot(px - bx, py - by);
    const t = c1 / c2;
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  }

  W.World = class World {
    constructor(seed) {
      this.seed = seed || 20261224;
      this.rng = new W.RNG(this.seed);
      this.beacons = [];
      this.trees = [];
      this.rocks = [];
      this.cabins = [];
      this.garlands = [];
      this.crystals = [];
      this.time = 0;
      this.trailTimer = 0;
      this.treeSprites = [];
      this.rockSprites = [];

      this.groundCanvas = makeCanvas(MAP_PX, MAP_PX);
      this.trailCanvas = makeCanvas(MAP_PX, MAP_PX);
      this.groundCtx = this.groundCanvas.getContext('2d');
      this.trailCtx = this.trailCanvas.getContext('2d');

      this.buildBeacons();
      this.buildDecor();
      this.buildCrystals();
      this.buildSprites();
      this.paintGround();
      this.resetForNight({ beacons: 3, emberNeed: 8 }, 1, false);
      this.setupShowcase();
    }

    buildBeacons() {
      this.beacons = W.BEACON_SPOTS.map((spot, index) => ({
        kind: 'beacon',
        index,
        x: spot.x,
        y: spot.y,
        r: 42,
        active: false,
        lit: false,
        progress: 0,
        need: 8,
        depositAcc: 0,
        pulseGlow: 0,
        flamePhase: this.rng.range(0, 6.28),
        beamTimer: this.rng.range(0.5, 2.5),
        healTick: 0,
        lightRadius: 0
      }));
    }

    nearPath(x, y, clearance) {
      for (const s of W.BEACON_SPOTS) {
        if (segDist(x, y, 0, 0, s.x, s.y) < clearance) return true;
      }
      return false;
    }

    nearBeacon(x, y, clearance) {
      return this.beacons.some((b) => W.dist(x, y, b.x, b.y) < clearance);
    }

    buildDecor() {
      const rng = this.rng;
      // 湖岸外圈的雪松森林
      for (let i = 0; i < 290; i++) {
        const a = (i / 290) * W.TAU + rng.range(-0.03, 0.03);
        const r = rng.range(1355, 1640);
        this.trees.push({
          kind: 'tree',
          x: Math.cos(a) * r,
          y: Math.sin(a) * r,
          scale: rng.range(0.85, 1.42),
          variant: i % 5,
          rot: rng.range(-0.08, 0.08),
          solid: false,
          outer: true
        });
      }

      // 湖内小型雪岛（树与岩石聚落，避开主路与灯塔）
      const islets = [
        { x: -470, y: -120, n: 3 },
        { x: 455, y: 130, n: 2 },
        { x: -180, y: 430, n: 3 },
        { x: 185, y: -445, n: 2 },
        { x: 960, y: 170, n: 3 },
        { x: -965, y: 160, n: 3 },
        { x: 250, y: 965, n: 3 },
        { x: -260, y: -965, n: 3 },
        { x: -760, y: 905, n: 2 },
        { x: 790, y: -900, n: 2 }
      ];
      for (const isl of islets) {
        this.islets = this.islets || [];
        this.islets.push({ x: isl.x, y: isl.y, r: 85 + isl.n * 12 });
        for (let j = 0; j < isl.n; j++) {
          const a = rng.range(0, W.TAU);
          const rr = rng.range(0, 58);
          const x = isl.x + Math.cos(a) * rr;
          const y = isl.y + Math.sin(a) * rr;
          if (this.nearPath(x, y, 88) || this.nearBeacon(x, y, 170)) continue;
          this.trees.push({
            kind: 'tree',
            x,
            y,
            scale: rng.range(0.9, 1.25),
            variant: (j + Math.floor(rng.next() * 3)) % 5,
            rot: rng.range(-0.06, 0.06),
            solid: true,
            r: 22,
            outer: false
          });
        }
        for (let k = 0; k < 2; k++) {
          const a = rng.range(0, W.TAU);
          const x = isl.x + Math.cos(a) * rng.range(45, 88);
          const y = isl.y + Math.sin(a) * rng.range(45, 88);
          if (this.nearPath(x, y, 72) || this.nearBeacon(x, y, 155)) continue;
          this.rocks.push({
            kind: 'rock',
            x,
            y,
            scale: rng.range(0.85, 1.3),
            variant: (k + isl.n) % 4,
            solid: true,
            r: 20,
            outer: false
          });
        }
      }

      // 沿岸零星岩石
      for (let i = 0; i < 56; i++) {
        const a = rng.range(0, W.TAU);
        const r = rng.range(1175, 1315);
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (this.nearBeacon(x, y, 110)) continue;
        this.rocks.push({
          kind: 'rock',
          x,
          y,
          scale: rng.range(0.8, 1.35),
          variant: i % 4,
          solid: false,
          r: 18,
          outer: true
        });
      }

      // 五座小木屋：位于相邻灯塔连线的外侧，亮起灯塔后窗户更暖
      for (let i = 0; i < 5; i++) {
        const ang = -Math.PI / 2 + (i + 0.5) * (W.TAU / 5);
        const x = Math.cos(ang) * 1095;
        const y = Math.sin(ang) * 1095;
        this.cabins.push({
          kind: 'cabin',
          x,
          y,
          r: 58,
          angle: Math.atan2(-y, -x) + Math.PI / 2,
          warm: 0.35,
          smokeTimer: rng.range(0, 1.2)
        });
      }

      // 中央火塘外围五段彩灯串
      const poles = [];
      for (let i = 0; i < 5; i++) {
        const ang = -Math.PI / 2 + (i + 0.5) * (W.TAU / 5);
        poles.push({ x: Math.cos(ang) * 265, y: Math.sin(ang) * 265 });
      }
      for (let i = 0; i < 5; i++) {
        const p1 = poles[i];
        const p2 = poles[(i + 1) % 5];
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        if (this.nearPath(mx, my, 55)) {
          // 小径穿过的绳灯自然垂在头顶，不阻挡通行
        }
        this.garlands.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, phase: i * 1.3 });
      }
      this.poles = poles;

      // 湖岸一圈老式铜罩引路灯（兼作世界边界提示）
      this.harborLights = [];
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * W.TAU + 0.055;
        const x = Math.cos(a) * 1282;
        const y = Math.sin(a) * 1282;
        this.harborLights.push({
          kind: 'harbor',
          x,
          y,
          angle: a,
          phase: i * 1.73
        });
      }
      this.solidTrees = this.trees.filter((t) => t.solid);
      for (const rock of this.rocks) rock.solid = true;
    }

    buildCrystals() {
      const rng = new W.RNG(this.seed + 77);
      this.crystals = [];
      let attempts = 0;
      while (this.crystals.length < 40 && attempts < 800) {
        attempts++;
        const a = rng.range(0, W.TAU);
        const r = rng.range(185, 1170);
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (this.nearBeacon(x, y, 150) || W.dist(x, y, 0, 0) < 145) continue;
        if (this.crystals.some((c) => W.dist(c.x, c.y, x, y) < 150)) continue;
        this.crystals.push({
          kind: 'crystal',
          x,
          y,
          r: 26,
          charges: 3,
          maxCharges: 3,
          respawn: 0,
          harvestCd: 0,
          hitFlash: 0,
          phase: rng.range(0, W.TAU),
          seed: Math.floor(rng.range(0, 9999))
        });
      }
    }

    resetForNight(config, nightNum, resetCrystals) {
      this.resetShowcasePositions();
      this.rebuildObstacles();
      const active = W.getActiveBeaconIndices(config.beacons, nightNum);
      for (const b of this.beacons) {
        b.active = active.includes(b.index);
        b.lit = false;
        b.progress = 0;
        b.need = config.emberNeed;
        b.depositAcc = 0;
        b.pulseGlow = 0;
        b.lightRadius = 0;
      }
      if (resetCrystals !== false) {
        for (const c of this.crystals) {
          c.charges = c.maxCharges;
          c.respawn = 0;
          c.harvestCd = 0;
        }
      }
    }

    clearTrails() {
      this.trailCtx.clearRect(0, 0, MAP_PX, MAP_PX);
    }

    setupShowcase() {
      this.resetShowcasePositions();
      // 标题页专属营地摆位；setupNight 会恢复标准位置
      for (let i = 0; i < this.beacons.length; i++) {
        const b = this.beacons[i];
        b.x = W.BEACON_SPOTS[i].x;
        b.y = W.BEACON_SPOTS[i].y;
        b.active = [0, 4].includes(b.index);
        b.lit = b.active;
        b.progress = b.lit ? b.need : 0;
        b.lightRadius = b.lit ? 250 : 40;
      }
      this.beacons[0].x = 225;
      this.beacons[0].y = -58;
      this.beacons[4].x = -95;
      this.beacons[4].y = -235;
      this.showcaseSavedCabin = this.cabins[0] ? { x: this.cabins[0].x, y: this.cabins[0].y } : null;
      if (this.cabins[0]) {
        const candidates = [[385, -195], [465, -175], [525, -225], [405, -215], [545, -110]];
        const spot = candidates.find(([cx, cy]) =>
          !this.trees.some((t) => Math.abs(t.x - cx) < 125 && t.y > cy - 245 && t.y < cy + 85) &&
          !this.beacons.some((b) => W.dist(b.x, b.y, cx, cy) < 150)
        ) || candidates[0];
        this.cabins[0].x = spot[0];
        this.cabins[0].y = spot[1];
      }
    }

    resetShowcasePositions() {
      for (let i = 0; i < this.beacons.length; i++) {
        this.beacons[i].x = W.BEACON_SPOTS[i].x;
        this.beacons[i].y = W.BEACON_SPOTS[i].y;
      }
      if (this.cabins[0] && this.showcaseSavedCabin) {
        this.cabins[0].x = this.showcaseSavedCabin.x;
        this.cabins[0].y = this.showcaseSavedCabin.y;
      }
    }

    addSkateTrack(x0, y0, x1, y1, nx, ny) {
      const ctx = this.trailCtx;
      const ax = (x0 + EXTENT) * MAP_SCALE;
      const ay = (y0 + EXTENT) * MAP_SCALE;
      const bx = (x1 + EXTENT) * MAP_SCALE;
      const by = (y1 + EXTENT) * MAP_SCALE;
      const off = 6.2 * MAP_SCALE;
      const ox = nx * off;
      const oy = ny * off;
      ctx.strokeStyle = 'rgba(23, 78, 110, 0.26)';
      ctx.lineWidth = 1.45;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ax - ox, ay - oy);
      ctx.lineTo(bx - ox, by - oy);
      ctx.moveTo(ax + ox, ay + oy);
      ctx.lineTo(bx + ox, by + oy);
      ctx.stroke();
    }

    update(dt, game) {
      this.time += dt;
      for (const b of this.beacons) {
        b.pulseGlow = Math.max(0, b.pulseGlow - dt * 1.5);
        const targetR = b.lit ? 290 : b.active ? 56 : 18;
        b.lightRadius += (targetR - b.lightRadius) * Math.min(1, dt * 3);
        if (b.lit && game) {
          b.beamTimer -= dt;
          if (game.player.beaconBeams > 0 && b.beamTimer <= 0) {
            b.beamTimer = Math.max(1.6, 3.8 - game.player.beaconBeams * 0.5);
            game.fireBeaconLance(b);
          }
          b.healTick -= dt;
          if (b.healTick <= 0) {
            b.healTick = 0.5;
            const p = game.player;
            if (W.dist(p.x, p.y, b.x, b.y) < 190 && p.hp < p.maxHp) {
              p.hp = Math.min(p.maxHp, p.hp + 0.6);
            }
          }
        }
      }

      for (const c of this.crystals) {
        c.hitFlash = Math.max(0, c.hitFlash - dt * 4);
        c.harvestCd = Math.max(0, c.harvestCd - dt);
        if (c.charges <= 0) {
          c.respawn -= dt;
          if (c.respawn <= 0) c.charges = c.maxCharges;
        }
      }

      // 小木屋烟囱烟
      if (game) {
        for (const cab of this.cabins) {
          if (Math.abs(cab.x - game.player.x) > 950 || Math.abs(cab.y - game.player.y) > 950) continue;
          cab.smokeTimer -= dt;
          if (cab.smokeTimer <= 0) {
            cab.smokeTimer = 0.45 + Math.random() * 0.4;
            game.spawnSmoke(cab.x - 22, cab.y - 92);
          }
        }
      }

      this.trailTimer += dt;
      if (this.trailTimer >= 1.2) {
        this.trailTimer = 0;
        const ctx = this.trailCtx;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0,0,0,0.016)';
        ctx.fillRect(0, 0, MAP_PX, MAP_PX);
        ctx.restore();
      }
    }

    rebuildObstacles() {
      const list = [];
      // 中央火塘石圈、两条长凳、木箱
      list.push({ x: 0, y: 0, r: 40 });
      list.push({ x: -84, y: -30, r: 26 });
      list.push({ x: 88, y: -34, r: 26 });
      list.push({ x: 74, y: 22, r: 17 });
      // 小屋主体、侧墙、木柴棚与灯柱（多圆拼接贴合轮廓）
      for (const cab of this.cabins) {
        list.push({ x: cab.x - 12, y: cab.y - 2, r: 38 });
        list.push({ x: cab.x + 26, y: cab.y - 6, r: 32 });
        list.push({ x: cab.x - 60, y: cab.y + 20, r: 20 });
        list.push({ x: cab.x + 43, y: cab.y + 20, r: 6 });
      }
      // 所有可见岩石与湖岸灯柱都有实体碰撞
      for (const rock of this.rocks) {
        list.push({ x: rock.x, y: rock.y, r: 18 * rock.scale });
      }
      for (const hl of this.harborLights || []) {
        list.push({ x: hl.x, y: hl.y, r: 10 });
      }
      this.obstacles = list;
    }

    resolveCircle(ent, radius, ox, oy, orad) {
      const dx = ent.x - ox;
      const dy = ent.y - oy;
      const rr = radius + orad;
      const adx = dx < 0 ? -dx : dx;
      const ady = dy < 0 ? -dy : dy;
      if (adx >= rr || ady >= rr) return false;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 < 0.0001) return false;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      ent.x = ox + nx * rr;
      ent.y = oy + ny * rr;
      if (ent.vx !== undefined) {
        const vn = ent.vx * nx + ent.vy * ny;
        if (vn < 0) {
          ent.vx -= vn * nx;
          ent.vy -= vn * ny;
        }
      }
      return true;
    }

    resolveObstacles(ent, radius) {
      const trees = this.solidTrees || [];
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        this.resolveCircle(ent, radius, t.x, t.y, t.r || 22);
      }
      const obs = this.obstacles || [];
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        this.resolveCircle(ent, radius, o.x, o.y, o.r);
      }
      // 五座实体灯塔底座（含休眠塔）均不可穿过
      for (let i = 0; i < this.beacons.length; i++) {
        const b = this.beacons[i];
        this.resolveCircle(ent, radius, b.x, b.y, 33);
      }
      // 湖岸雪堤软边界（平滑切向滑行）
      const dx = ent.x;
      const dy = ent.y;
      const maxR = W.WORLD_RADIUS - 38;
      const d2 = dx * dx + dy * dy;
      if (d2 > maxR * maxR) {
        const d = Math.sqrt(d2) || 1;
        const nx = dx / d;
        const ny = dy / d;
        ent.x = nx * maxR;
        ent.y = ny * maxR;
        if (ent.vx !== undefined) {
          const vn = ent.vx * nx + ent.vy * ny;
          if (vn > 0) {
            ent.vx -= vn * nx * 1.4;
            ent.vy -= vn * ny * 1.4;
          }
        }
      }
    }

    randomEdgeSpawn(player) {
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * W.TAU;
        const d = 560 + Math.random() * 280;
        const x = player.x + Math.cos(a) * d;
        const y = player.y + Math.sin(a) * d;
        const r = Math.hypot(x, y);
        if (r < W.WORLD_RADIUS - 70) return { x, y };
      }
      const a = Math.random() * W.TAU;
      const r = 1120;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    }

    buildSprites() {
      for (let v = 0; v < 5; v++) this.treeSprites.push(this.makeTreeSprite(v));
      for (let v = 0; v < 4; v++) this.rockSprites.push(this.makeRockSprite(v));
    }

    makeTreeSprite(variant) {
      const c = makeCanvas(300, 380);
      const ctx = c.getContext('2d');
      ctx.scale(2, 2);
      c._meta = { ox: 150, oy: 336 };
      const cx = 75;
      const baseY = 164;
      const rng = new W.RNG(1400 + variant * 97);

      const palettes = [
        ['#153f3d', '#215851', '#3a7d6d'],
        ['#1a4252', '#2b6070', '#4a8693'],
        ['#1f4838', '#2d644c', '#4b8866'],
        ['#1d4b47', '#2b6a60', '#478f7c'],
        ['#214c44', '#316e5b', '#539477']
      ];
      const [dark, mid, light] = palettes[variant % palettes.length];
      const tierCount = variant === 4 ? 6 : 8;
      const snowiness = variant === 3 ? 1.18 : variant === 1 ? 0.88 : 1;

      // 地面投影与雪墩
      ctx.fillStyle = 'rgba(11, 38, 58, 0.3)';
      ctx.beginPath();
      ctx.ellipse(cx + 5, baseY + 5, 40, 13, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = '#bcdde9';
      ctx.beginPath();
      ctx.ellipse(cx, baseY + 2, 39, 12, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = '#f4fbff';
      ctx.beginPath();
      ctx.ellipse(cx - 1, baseY, 36, 10.5, 0, 0, W.TAU);
      ctx.fill();

      // 树皮树干（带纵向纹理）
      const bark = ctx.createLinearGradient(cx - 7, 0, cx + 7, 0);
      bark.addColorStop(0, '#7c553b');
      bark.addColorStop(0.5, '#5b3d2b');
      bark.addColorStop(1, '#3f2a1e');
      ctx.fillStyle = bark;
      ctx.beginPath();
      ctx.moveTo(cx - 8, baseY + 2);
      ctx.lineTo(cx - 4.5, baseY - 24);
      ctx.lineTo(cx + 4.5, baseY - 24);
      ctx.lineTo(cx + 8, baseY + 2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(40,24,16,0.55)';
      ctx.lineWidth = 1;
      [-3, 0, 3].forEach((ox) => {
        ctx.beginPath();
        ctx.moveTo(cx + ox, baseY);
        ctx.lineTo(cx + ox * 0.7, baseY - 18);
        ctx.stroke();
      });

      const tiers = [];
      for (let i = 0; i < tierCount; i++) {
        const u = i / (tierCount - 1);
        tiers.push({
          y: baseY - 12 - u * (variant === 4 ? 92 : 116),
          w: (42 - u * 27) * (variant === 4 ? 0.92 : 1),
          h: 34 - u * 9
        });
      }

      for (let idx = 0; idx < tiers.length; idx++) {
        const t = tiers[idx];
        const yb = t.y;
        const w = t.w;
        const h = t.h;

        // 平滑闭合曲线工具：把控制点变成圆润的有机轮廓
        const smoothPoly = (pts) => {
          const n = pts.length;
          ctx.beginPath();
          ctx.moveTo((pts[0][0] + pts[n - 1][0]) / 2, (pts[0][1] + pts[n - 1][1]) / 2);
          for (let i = 0; i < n; i++) {
            const p = pts[i];
            const nx = pts[(i + 1) % n];
            ctx.quadraticCurveTo(p[0], p[1], (p[0] + nx[0]) / 2, (p[1] + nx[1]) / 2);
          }
          ctx.closePath();
        };

        // 圆润枝团轮廓（无尖齿）
        const j = () => rng.range(-1.4, 1.4);
        const boughPts = [
          [cx, yb - h],
          [cx + w * 0.42, yb - h * 0.68],
          [cx + w * 0.78, yb - h * 0.3],
          [cx + w * 1.02, yb - h * 0.08 + j()],
          [cx + w * 0.72, yb + 5 + j()],
          [cx + w * 0.34, yb + 1 + j()],
          [cx, yb + 7 + j()],
          [cx - w * 0.34, yb + 2 + j()],
          [cx - w * 0.72, yb + 5 + j()],
          [cx - w * 1.02, yb - h * 0.1 + j()],
          [cx - w * 0.78, yb - h * 0.3],
          [cx - w * 0.42, yb - h * 0.68]
        ];
        const g = ctx.createLinearGradient(cx - w * 0.8, yb - h, cx + w * 0.6, yb + 6);
        g.addColorStop(0, light);
        g.addColorStop(0.38, mid);
        g.addColorStop(1, dark);
        ctx.fillStyle = g;
        smoothPoly(boughPts);
        ctx.fill();
        ctx.strokeStyle = 'rgba(12, 40, 40, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // 枝团下沿冷暗部，强化层叠厚度（保持森林绿饱和）
        ctx.fillStyle = 'rgba(6, 34, 31, 0.45)';
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.88, yb + 1);
        ctx.bezierCurveTo(cx - w * 0.4, yb + 10, cx + w * 0.4, yb + 10, cx + w * 0.88, yb + 1);
        ctx.bezierCurveTo(cx + w * 0.4, yb + 3, cx - w * 0.4, yb + 3, cx - w * 0.88, yb + 1);
        ctx.fill();

        // 松针细丝高光（左上受光）
        ctx.strokeStyle = 'rgba(175, 235, 212, 0.26)';
        ctx.lineWidth = 0.9;
        for (let n = 0; n < 8; n++) {
          const f = (n + 0.5) / 8;
          const sx = cx - w * 0.78 + f * w * 1.05;
          const sy = yb - 4 - (1 - Math.abs(f - 0.38)) * h * 0.34;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + 3.5, sy - 5);
          ctx.stroke();
        }

        // 不对称三团积雪（先统一画冷蓝厚度底影，再错位画奶白顶雪）
        const jitterA = rng.range(-0.08, 0.08);
        const snowClumps = [
          { x: cx + w * jitterA, y: yb - h * 0.66, rx: w * 0.5 * snowiness, ry: h * 0.42 * snowiness, r: -0.04 },
          { x: cx - w * rng.range(0.48, 0.64), y: yb - h * rng.range(0.2, 0.32), rx: w * rng.range(0.2, 0.28) * snowiness, ry: h * 0.18 * snowiness, r: -0.12 },
          { x: cx + w * rng.range(0.44, 0.62), y: yb - h * rng.range(0.16, 0.28), rx: w * rng.range(0.18, 0.26) * snowiness, ry: h * 0.17 * snowiness, r: 0.12 }
        ];
        ctx.fillStyle = '#b7dce9';
        for (const sc of snowClumps) {
          ell(ctx, sc.x, sc.y + 2.4, sc.rx * 1.05, sc.ry * 1.05, sc.r);
          ctx.fill();
        }
        for (const sc of snowClumps) {
          ctx.fillStyle = lg(ctx, sc.x, sc.y - sc.ry, sc.x, sc.y + sc.ry, [[0, '#ffffff'], [0.75, '#f7fcff'], [1, '#e3f3fa']]);
          ell(ctx, sc.x, sc.y, sc.rx, sc.ry, sc.r);
          ctx.fill();
        }

        // 冰凌
        if (idx % 2 === 0 && idx > 0) {
          const ix = cx + (idx % 4 === 0 ? -1 : 1) * w * 0.56;
          ctx.fillStyle = '#e3f8ff';
          ctx.beginPath();
          ctx.moveTo(ix - 2, yb - 2);
          ctx.lineTo(ix + 2, yb - 2);
          ctx.lineTo(ix + 0.4, yb + 6 + (idx % 3) * 2);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 顶冠嫩芽
      ctx.fillStyle = '#f8fdff';
      ctx.beginPath();
      ctx.ellipse(cx, tiers[tiers.length - 1].y - tiers[tiers.length - 1].h + 1, 4.5, 3, 0, 0, W.TAU);
      ctx.fill();

      // 松果小点（第三款）
      if (variant === 2) {
        ctx.fillStyle = '#8a5a38';
        [[-22, 102], [19, 118], [-15, 75]].forEach(([ox, oy]) => {
          ctx.beginPath();
          ctx.ellipse(cx + ox, baseY - oy, 2.6, 3.6, 0.2, 0, W.TAU);
          ctx.fill();
        });
      }

      // 雪粒高光点
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      for (let i = 0; i < 14; i++) {
        ctx.beginPath();
        ctx.arc(cx + rng.range(-28, 28), rng.range(30, baseY - 18), rng.range(0.8, 1.6), 0, W.TAU);
        ctx.fill();
      }
      return c;
    }

    makeRockSprite(variant) {
      const c = makeCanvas(150, 124);
      const ctx = c.getContext('2d');
      ctx.scale(2, 2);
      c._meta = { ox: 75, oy: 98 };
      const cx = 37.5;
      const cy = 32;
      const rng = new W.RNG(3300 + variant * 53);
      const skew = (variant - 1.5) * 2.5;

      // 地面雪裙与投影
      ctx.fillStyle = 'rgba(14, 42, 64, 0.28)';
      ctx.beginPath();
      ctx.ellipse(cx + 3, cy + 15, 31, 10, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = '#e6f4fa';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 13, 30, 9, 0, 0, W.TAU);
      ctx.fill();

      // 主岩体
      const body = ctx.createLinearGradient(cx - 24, cy - 18, cx + 24, cy + 14);
      body.addColorStop(0, '#8cb0c4');
      body.addColorStop(0.45, '#5d849c');
      body.addColorStop(1, '#355b75');
      ctx.fillStyle = body;
      ctx.strokeStyle = '#28485f';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 25, cy + 11);
      ctx.lineTo(cx - 22 + skew, cy - 5);
      ctx.lineTo(cx - 10, cy - 18);
      ctx.lineTo(cx + 7, cy - 20 + variant);
      ctx.lineTo(cx + 21, cy - 9);
      ctx.lineTo(cx + 25, cy + 9);
      ctx.lineTo(cx + 10, cy + 14);
      ctx.lineTo(cx - 13, cy + 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 明暗切面
      ctx.fillStyle = 'rgba(198, 232, 245, 0.34)';
      ctx.beginPath();
      ctx.moveTo(cx - 22 + skew, cy - 5);
      ctx.lineTo(cx - 10, cy - 18);
      ctx.lineTo(cx - 2, cy - 2);
      ctx.lineTo(cx - 12, cy + 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(28, 62, 86, 0.3)';
      ctx.beginPath();
      ctx.moveTo(cx - 2, cy - 2);
      ctx.lineTo(cx + 7, cy - 20 + variant);
      ctx.lineTo(cx + 21, cy - 9);
      ctx.lineTo(cx + 25, cy + 9);
      ctx.lineTo(cx + 6, cy + 4);
      ctx.closePath();
      ctx.fill();

      // 裂纹与高光棱线
      ctx.strokeStyle = 'rgba(30, 62, 84, 0.6)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx - 2, cy - 2);
      ctx.lineTo(cx + 3, cy + 6);
      ctx.lineTo(cx - 1, cy + 11);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(230, 250, 255, 0.65)';
      ctx.beginPath();
      ctx.moveTo(cx - 21 + skew, cy - 5);
      ctx.lineTo(cx - 10, cy - 17);
      ctx.lineTo(cx + 6, cy - 19 + variant);
      ctx.stroke();

      // 厚雪帽
      ctx.fillStyle = '#bedfeb';
      ctx.beginPath();
      ctx.moveTo(cx - 22 + skew, cy - 3);
      ctx.quadraticCurveTo(cx - 14, cy - 20, cx - 2, cy - 20);
      ctx.quadraticCurveTo(cx + 14, cy - 22, cx + 21, cy - 8);
      ctx.quadraticCurveTo(cx + 12, cy - 5, cx + 4, cy - 8);
      ctx.quadraticCurveTo(cx - 5, cy - 4, cx - 11, cy - 7);
      ctx.quadraticCurveTo(cx - 17, cy - 3, cx - 22 + skew, cy - 3);
      ctx.fill();
      ctx.fillStyle = '#fbfeff';
      ctx.beginPath();
      ctx.moveTo(cx - 20 + skew, cy - 6);
      ctx.quadraticCurveTo(cx - 12, cy - 19, cx - 1, cy - 19);
      ctx.quadraticCurveTo(cx + 12, cy - 20, cx + 19, cy - 10);
      ctx.quadraticCurveTo(cx + 8, cy - 9, cx + 2, cy - 11);
      ctx.quadraticCurveTo(cx - 8, cy - 9, cx - 14, cy - 10);
      ctx.fill();

      // 小碎石与霜点
      ctx.fillStyle = '#6d92a8';
      ctx.beginPath();
      ctx.ellipse(cx - 28, cy + 12, 4, 2.8, 0, 0, W.TAU);
      ctx.ellipse(cx + 27, cy + 14, 3, 2.2, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = 0; i < 5; i++) {
        ctx.fillRect(cx + rng.range(-16, 16), cy + rng.range(-6, 8), 1.4, 1.4);
      }
      return c;
    }

    paintGround() {
      const ctx = this.groundCtx;
      ctx.save();
      ctx.scale(MAP_SCALE, MAP_SCALE);
      ctx.translate(EXTENT, EXTENT);
      const rng = new W.RNG(this.seed + 5);

      // 雪原底色
      ctx.fillStyle = '#d6eaf2';
      ctx.fillRect(-EXTENT, -EXTENT, EXTENT * 2, EXTENT * 2);
      for (let i = 0; i < 900; i++) {
        const x = rng.range(-EXTENT, EXTENT);
        const y = rng.range(-EXTENT, EXTENT);
        ctx.fillStyle = rng.next() > 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(135,180,202,0.12)';
        ctx.beginPath();
        ctx.arc(x, y, rng.range(8, 36), 0, W.TAU);
        ctx.fill();
      }

      // 自然起伏的湖岸雪堤（非正圆轮廓）
      const shoreRadius = (a) =>
        W.WORLD_RADIUS + Math.sin(a * 7 + 0.4) * 11 + Math.sin(a * 17 + 1.7) * 6 + Math.cos(a * 29) * 3.5;
      ctx.fillStyle = 'rgba(40, 96, 126, 0.22)';
      ctx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * W.TAU;
        const r = shoreRadius(a) + 16;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();

      // 冰湖底色渐变
      const iceGrad = ctx.createRadialGradient(-180, -220, 80, 0, 0, W.WORLD_RADIUS);
      iceGrad.addColorStop(0, '#8ccadc');
      iceGrad.addColorStop(0.55, '#74b4cb');
      iceGrad.addColorStop(0.88, '#5694b4');
      iceGrad.addColorStop(1, '#3f7ea2');
      ctx.fillStyle = iceGrad;
      ctx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * W.TAU;
        const r = shoreRadius(a) - 8;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();

      // 雪堤内侧冷蓝压边与积雪唇
      ctx.strokeStyle = 'rgba(174, 222, 238, 0.85)';
      ctx.lineWidth = 14;
      ctx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * W.TAU;
        const r = shoreRadius(a) + 1;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.strokeStyle = '#f4fcff';
      ctx.lineWidth = 22;
      ctx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * W.TAU;
        const r = shoreRadius(a) + 14;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.stroke();

      // 月光斜向冰面反光带
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, W.WORLD_RADIUS - 20, 0, W.TAU);
      ctx.clip();
      for (let i = 0; i < 22; i++) {
        const x = rng.range(-1200, 1200);
        const y = rng.range(-1200, 1200);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-0.62);
        const sg = ctx.createLinearGradient(0, -8, 0, 8);
        sg.addColorStop(0, 'rgba(235, 252, 255, 0)');
        sg.addColorStop(0.5, 'rgba(235, 252, 255, 0.11)');
        sg.addColorStop(1, 'rgba(235, 252, 255, 0)');
        ctx.fillStyle = sg;
        ctx.fillRect(-rng.range(90, 260), -6, rng.range(180, 520), 12);
        ctx.restore();
      }

      // 近岸霜花蕨叶纹
      for (let f = 0; f < 64; f++) {
        const a = rng.range(0, W.TAU);
        const r = rng.range(W.WORLD_RADIUS - 95, W.WORLD_RADIUS - 26);
        const fx = Math.cos(a) * r;
        const fy = Math.sin(a) * r;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(a + Math.PI / 2 + rng.range(-0.5, 0.5));
        ctx.strokeStyle = 'rgba(235, 252, 255, 0.34)';
        ctx.lineWidth = 1.1;
        for (let fr = 0; fr < 3; fr++) {
          const fa = (fr - 1) * 0.65;
          const fl = rng.range(20, 40);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(fa - Math.PI / 2) * fl, Math.sin(fa - Math.PI / 2) * fl);
          ctx.stroke();
          for (let k = 1; k <= 4; k++) {
            const d = (k / 5) * fl;
            const px = Math.cos(fa - Math.PI / 2) * d;
            const py = Math.sin(fa - Math.PI / 2) * d;
            const sub = 6 * (1 - k / 6);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px - sub, py - 4);
            ctx.moveTo(px, py);
            ctx.lineTo(px + sub, py - 4);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      ctx.restore();

      // 大块深浅冰面肌理
      for (let i = 0; i < 180; i++) {
        const a = rng.range(0, W.TAU);
        const r = rng.range(0, W.WORLD_RADIUS - 40);
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        const rad = rng.range(30, 130);
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        const light = rng.next() > 0.45;
        g.addColorStop(0, light ? 'rgba(224, 249, 255, 0.16)' : 'rgba(31, 100, 136, 0.11)');
        g.addColorStop(1, 'rgba(224, 249, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, W.TAU);
        ctx.fill();
      }

      // 通往五座灯塔的磨雪冰径
      for (const s of W.BEACON_SPOTS) {
        const grad = ctx.createLinearGradient(0, 0, s.x, s.y);
        grad.addColorStop(0, 'rgba(236, 252, 255, 0.26)');
        grad.addColorStop(1, 'rgba(236, 252, 255, 0.14)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 88;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-s.y * 0.12, s.x * 0.12, s.x, s.y);
        ctx.stroke();
      }

      // 冰裂纹网络
      for (let i = 0; i < 150; i++) {
        const a = rng.range(0, W.TAU);
        const r = rng.range(120, W.WORLD_RADIUS - 90);
        let x = Math.cos(a) * r;
        let y = Math.sin(a) * r;
        let dir = rng.range(0, W.TAU);
        ctx.lineCap = 'round';
        for (let seg = 0; seg < 5; seg++) {
          const len = rng.range(14, 42);
          const nx = x + Math.cos(dir) * len;
          const ny = y + Math.sin(dir) * len;
          ctx.strokeStyle = 'rgba(24, 84, 118, 0.24)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(232, 251, 255, 0.4)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 1.5, y + 1.5);
          ctx.lineTo(nx + 1.5, ny + 1.5);
          ctx.stroke();
          x = nx;
          y = ny;
          dir += rng.range(-0.65, 0.65);
          if (seg === 2 && rng.next() > 0.45) {
            ctx.strokeStyle = 'rgba(24, 84, 118, 0.18)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(dir + 0.9) * 24, y + Math.sin(dir + 0.9) * 24);
            ctx.stroke();
          }
        }
      }

      // 冰下气泡点
      ctx.fillStyle = 'rgba(238, 252, 255, 0.26)';
      for (let i = 0; i < 700; i++) {
        const a = rng.range(0, W.TAU);
        const r = rng.range(0, W.WORLD_RADIUS - 20);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r, Math.sin(a) * r, rng.range(0.8, 2.4), 0, W.TAU);
        ctx.fill();
      }

      // 雪岛
      for (const isl of this.islets || []) {
        const g = ctx.createRadialGradient(isl.x, isl.y, isl.r * 0.2, isl.x, isl.y, isl.r * 1.25);
        g.addColorStop(0, '#f4fbfe');
        g.addColorStop(0.7, '#e5f4fa');
        g.addColorStop(1, 'rgba(211, 236, 246, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(isl.x, isl.y, isl.r * 1.25, 0, W.TAU);
        ctx.fill();
      }

      // 中央守夜罗盘纹章
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 241, 204, 0.42)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 118, 0, W.TAU);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(27, 88, 118, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, W.TAU);
      ctx.arc(0, 0, 72, 0, W.TAU);
      ctx.stroke();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * W.TAU;
        const r1 = i % 2 === 0 ? 72 : 84;
        ctx.strokeStyle = 'rgba(255, 241, 204, 0.34)';
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a) * 116, Math.sin(a) * 116);
        ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
    }
  };
})();
