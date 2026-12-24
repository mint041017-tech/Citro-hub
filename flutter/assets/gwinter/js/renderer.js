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

  function makeGlowSprite(stops, size) {
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return c;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  W.Renderer = class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.time = 0;
      this.camera = { x: 0, y: 40, zoom: 1, shakePower: 0, sx: 0, sy: 0 };
      this.glowQueue = [];
      this.glows = {
        amber: makeGlowSprite([[0, 'rgba(255,190,85,0.52)'], [0.28, 'rgba(232,145,43,0.3)'], [1, 'rgba(232,145,43,0)']], 128),
        flame: makeGlowSprite([[0, 'rgba(255,210,120,0.48)'], [0.25, 'rgba(255,120,40,0.3)'], [1, 'rgba(255,100,20,0)']], 128),
        cyan: makeGlowSprite([[0, 'rgba(150,238,255,0.8)'], [0.3, 'rgba(80,200,235,0.32)'], [1, 'rgba(60,180,230,0)']], 128),
        gold: makeGlowSprite([[0, 'rgba(255,236,170,0.95)'], [0.3, 'rgba(255,190,70,0.4)'], [1, 'rgba(255,170,40,0)']], 128),
        sage: makeGlowSprite([[0, 'rgba(150,240,190,0.7)'], [0.35, 'rgba(95,200,160,0.25)'], [1, 'rgba(60,170,130,0)']], 128),
        violet: makeGlowSprite([[0, 'rgba(205,175,255,0.75)'], [0.35, 'rgba(140,100,235,0.28)'], [1, 'rgba(110,80,220,0)']], 128),
        red: makeGlowSprite([[0, 'rgba(255,110,90,0.7)'], [0.35, 'rgba(220,60,50,0.3)'], [1, 'rgba(200,40,40,0)']], 128)
      };
      this.snow = [];
      for (let i = 0; i < 220; i++) {
        this.snow.push({
          x: Math.random(),
          y: Math.random(),
          z: Math.random(),
          phase: Math.random() * W.TAU,
          size: 1 + Math.random() * 3
        });
      }
      this.resize();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.width = Math.max(1, rect.width || window.innerWidth);
      this.height = Math.max(1, rect.height || window.innerHeight);
      this.dpr = Math.min(window.devicePixelRatio || 1, this.width * this.height > 1700000 ? 1.5 : 2);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
    }

    baseZoom() {
      return W.clamp(Math.min(this.width / 1020, this.height / 700), 0.62, 1.36);
    }

    screenToWorld(sx, sy) {
      const cam = this.camera;
      return {
        x: (sx - this.width / 2) / cam.zoom + cam.x,
        y: (sy - this.height / 2) / cam.zoom + cam.y
      };
    }

    worldToScreen(wx, wy) {
      const cam = this.camera;
      return {
        x: (wx - cam.x) * cam.zoom + this.width / 2,
        y: (wy - cam.y) * cam.zoom + this.height / 2
      };
    }

    updateCamera(game, dt) {
      const cam = this.camera;
      let targetZoom = this.baseZoom();
      if (game.state === 'title') {
        const t = this.time;
        const tx = -68 + Math.cos(t * 0.14) * 18;
        const ty = 15 + Math.sin(t * 0.11) * 14;
        cam.x += (tx - cam.x) * Math.min(1, dt * 1.6);
        cam.y += (ty - cam.y) * Math.min(1, dt * 1.6);
        targetZoom = this.baseZoom() * (this.width < 720 ? 0.9 : 1.08);
      } else {
        const p = game.player;
        const tx = p.x + p.vx * 0.24;
        const ty = p.y + p.vy * 0.2;
        cam.x += (tx - cam.x) * Math.min(1, dt * 5.5);
        cam.y += (ty - cam.y) * Math.min(1, dt * 5.5);
        if (game.boss && !game.boss.dead) targetZoom *= 0.92;
        if (p.isDashing) targetZoom *= 0.97;
      }
      cam.zoom += (targetZoom - cam.zoom) * Math.min(1, dt * 3.5);
      cam.shakePower *= Math.exp(-10 * dt);
      if (game.reducedMotion) cam.shakePower = 0;
      cam.sx = (Math.random() - 0.5) * cam.shakePower * 2;
      cam.sy = (Math.random() - 0.5) * cam.shakePower * 2;
    }

    queueGlow(x, y, r, kind, alpha) {
      this.glowQueue.push({ x, y, r, kind: kind || 'amber', alpha: alpha === undefined ? 1 : alpha });
    }

    flushGlows() {
      const ctx = this.ctx;
      if (!this.glowQueue.length) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const g of this.glowQueue) {
        ctx.globalAlpha = g.alpha;
        ctx.drawImage(this.glows[g.kind] || this.glows.amber, g.x - g.r, g.y - g.r, g.r * 2, g.r * 2);
      }
      ctx.restore();
      this.glowQueue.length = 0;
    }

    drawWorldLayer(canvas, cam, halfW, halfH) {
      const pad = 40;
      const x0 = Math.max(-EXTENT, cam.x - halfW - pad);
      const y0 = Math.max(-EXTENT, cam.y - halfH - pad);
      const x1 = Math.min(EXTENT, cam.x + halfW + pad);
      const y1 = Math.min(EXTENT, cam.y + halfH + pad);
      if (x1 <= x0 || y1 <= y0) return;
      const sx = (x0 + EXTENT) * MAP_SCALE;
      const sy = (y0 + EXTENT) * MAP_SCALE;
      const sw = (x1 - x0) * MAP_SCALE;
      const sh = (y1 - y0) * MAP_SCALE;
      this.ctx.drawImage(canvas, sx, sy, sw, sh, x0, y0, x1 - x0, y1 - y0);
    }

    draw(game, dt) {
      this.time += dt;
      this.updateCamera(game, dt);
      const ctx = this.ctx;
      const cam = this.camera;
      const w = this.width;
      const h = this.height;
      const halfW = w / (2 * cam.zoom);
      const halfH = h / (2 * cam.zoom);

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = '#d6eaf2';
      ctx.fillRect(0, 0, w, h);

      // 世界坐标层
      ctx.save();
      ctx.translate(w / 2 + cam.sx, h / 2 + cam.sy);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      this.drawWorldLayer(game.world.groundCanvas, cam, halfW, halfH);
      this.drawWorldLayer(game.world.trailCanvas, cam, halfW, halfH);
      if (this.drawGroundLightPools) this.drawGroundLightPools(game);

      this.drawGroundTelegraphs(game);

      // 星屑在地面层上方、立体物件下方
      for (const pk of game.pickups) {
        if (Math.abs(pk.x - cam.x) > halfW + 40 || Math.abs(pk.y - cam.y) > halfH + 40) continue;
        this.drawEmber(pk);
      }

      // 立体物件按 y 排序绘制，营造前后遮挡
      const items = [];
      const pushVisible = (o, padY) => {
        if (Math.abs(o.x - cam.x) < halfW + 180 && Math.abs(o.y - cam.y) < halfH + 220) {
          items.push(o);
        }
      };
      for (const t of game.world.trees) pushVisible(t);
      for (const r of game.world.rocks) pushVisible(r);
      for (const cab of game.world.cabins) pushVisible(cab);
      for (const c of game.world.crystals) pushVisible(c);
      for (const b of game.world.beacons) pushVisible(b);
      for (const hl of game.world.harborLights || []) pushVisible(hl);
      for (const e of game.enemies) pushVisible(e);
      if (game.boss) pushVisible(game.boss);
      if (game.state !== 'endHidden') pushVisible(game.player);
      items.sort((a, b) => a.y - b.y);

      this.drawHearth(game);

      for (const o of items) {
        switch (o.kind) {
          case 'tree':
            this.drawTree(game, o);
            break;
          case 'rock':
            if (this.drawRock) this.drawRock(game, o);
            break;
          case 'harbor':
            if (this.drawHarborLight) this.drawHarborLight(game, o);
            break;
          case 'cabin':
            this.drawCabin(game, o);
            break;
          case 'crystal':
            this.drawCrystal(o);
            break;
          case 'beacon':
            this.drawBeacon(game, o);
            break;
          case 'wisp':
          case 'shooter':
          case 'charger':
            this.drawEnemy(o, game);
            break;
          case 'boss':
            this.drawBoss(o);
            break;
          case 'player':
            this.drawPlayer(game, o);
            break;
        }
      }

      this.drawGarlands(game);
      this.drawOcclusionMarker(game);
      this.flushGlows();

      // 飞行道具（非冰环）
      for (const pr of game.projectiles) {
        if (pr.kind === 'ring') continue;
        if (Math.abs(pr.x - cam.x) > halfW + 40 || Math.abs(pr.y - cam.y) > halfH + 40) continue;
        this.drawProjectile(pr);
      }

      this.drawBeams(game);
      this.drawParticles(game);
      this.flushGlows();
      this.drawFloatingTexts(game);
      ctx.restore();

      // 屏幕空间氛围层
      this.drawAtmosphere(game, dt);
      if (game.state === 'playing' || game.state === 'paused' || game.state === 'upgrade') {
        this.drawEdgeMarkers(game);
      }
    }

    drawGroundTelegraphs(game) {
      const ctx = this.ctx;
      const t = this.time;

      // 玩家携带星屑时提示献灯吸附圈
      const p = game.player;
      if (game.state === 'playing' && p.carried > 0) {
        let nearActive = false;
        for (const b of game.world.beacons) {
          if (b.active && !b.lit && W.dist2(p.x, p.y, b.x, b.y) < 480 * 480) nearActive = true;
        }
        if (nearActive) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 205, 110, 0.36)';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([7, 9]);
          ctx.lineDashOffset = -t * 22;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.depositRadius, 0, W.TAU);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 冲锋预警通道
      for (const e of game.enemies) {
        if (e.kind === 'charger' && e.state === 'windup') {
          const len = 520;
          const wid = e.r * 1.55;
          ctx.save();
          ctx.translate(e.x, e.y);
          ctx.rotate(e.aimAngle);
          const g = ctx.createLinearGradient(0, 0, len, 0);
          g.addColorStop(0, 'rgba(255, 120, 80, 0.38)');
          g.addColorStop(1, 'rgba(255, 170, 90, 0.06)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(0, -wid * 0.6);
          ctx.lineTo(len, -wid);
          ctx.lineTo(len, wid);
          ctx.lineTo(0, wid * 0.6);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 205, 150, 0.7)';
          ctx.lineWidth = 2;
          ctx.setLineDash([12, 10]);
          ctx.lineDashOffset = -t * 90;
          ctx.beginPath();
          ctx.moveTo(20, -wid * 0.6);
          ctx.lineTo(len, -wid);
          ctx.moveTo(20, wid * 0.6);
          ctx.lineTo(len, wid);
          ctx.stroke();
          ctx.restore();
        } else if (e.kind === 'shooter' && e.shootCd < 0.6) {
          ctx.save();
          ctx.strokeStyle = `rgba(130, 232, 255, ${0.15 + (0.6 - e.shootCd) * 0.65})`;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(e.x, e.y - 8);
          ctx.lineTo(e.x + Math.cos(e.aimAngle) * 240, e.y - 8 + Math.sin(e.aimAngle) * 240);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Boss 落击预警圈
      if (game.boss && game.boss.state === 'slam') {
        const b = game.boss;
        const progress = W.clamp(1 - b.stateTime / (b.slamDuration || 1.08), 0, 1);
        ctx.save();
        ctx.fillStyle = `rgba(94, 205, 245, ${0.1 + progress * 0.16})`;
        ctx.beginPath();
        ctx.arc(b.slamX, b.slamY, 150, 0, W.TAU);
        ctx.fill();
        ctx.strokeStyle = progress > 0.7 ? '#ffd084' : '#9ceeff';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(b.slamX, b.slamY, 150, 0, W.TAU);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 245, 220, 0.45)';
        ctx.beginPath();
        ctx.arc(b.slamX, b.slamY, 150 * progress, 0, W.TAU);
        ctx.fill();
        ctx.restore();
      }

      // 冰环冲击波（冰面伤害圈）
      for (const pr of game.projectiles) {
        if (pr.kind !== 'ring') continue;
        ctx.save();
        ctx.strokeStyle = `rgba(145, 236, 255, ${Math.max(0, 1 - pr.r / pr.maxR) * 0.95})`;
        ctx.lineWidth = 22;
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.r, 0, W.TAU);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.r + 9, 0, W.TAU);
        ctx.stroke();
        ctx.restore();
      }

      // 震波视觉圆环
      for (const fx of game.ringEffects) {
        ctx.save();
        const alpha = 1 - fx.t / fx.dur;
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 8 * alpha + 2;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.radius * W.easeOutCubic(fx.t / fx.dur), 0, W.TAU);
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 12]);
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.radius * 0.85 * W.easeOutCubic(fx.t / fx.dur), 0, W.TAU);
        ctx.stroke();
        ctx.restore();
      }
    }

    drawHearth(game) {
      const ctx = this.ctx;
      const t = this.time;
      ctx.save();
      ctx.translate(0, 0);
      // 石圈
      ctx.fillStyle = 'rgba(18, 48, 72, 0.25)';
      ctx.beginPath();
      ctx.ellipse(0, 10, 54, 28, 0, 0, W.TAU);
      ctx.fill();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * W.TAU;
        const sx = Math.cos(a) * 39;
        const sy = Math.sin(a) * 23 + 3;
        ctx.fillStyle = i % 2 ? '#6b8596' : '#547284';
        ctx.beginPath();
        ctx.ellipse(sx, sy, 11, 7.5, a, 0, W.TAU);
        ctx.fill();
        ctx.fillStyle = '#eef8fc';
        ctx.beginPath();
        ctx.ellipse(sx - 1, sy - 2.5, 7.5, 3.5, a, 0, W.TAU);
        ctx.fill();
      }
      ctx.fillStyle = '#3b261b';
      ctx.beginPath();
      ctx.ellipse(0, 3, 29, 16, 0, 0, W.TAU);
      ctx.fill();
      // 木柴
      ctx.strokeStyle = '#7a4b2c';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-16, -5);
      ctx.lineTo(15, 9);
      ctx.moveTo(14, -6);
      ctx.lineTo(-13, 10);
      ctx.stroke();

      // 火焰
      const litFactor = 1 + game.totalLitCount * 0.08;
      for (let i = 0; i < 3; i++) {
        const flick = Math.sin(t * (11 + i * 3) + i * 2) * 4;
        const fx = (i - 1) * 8;
        const h = (32 - i * 5 + flick) * litFactor;
        ctx.fillStyle = i === 0 ? '#e87b26' : i === 1 ? '#ffba47' : '#fff4cf';
        ctx.beginPath();
        ctx.moveTo(fx - (13 - i * 3), 2);
        ctx.quadraticCurveTo(fx - (11 - i * 2), -h * 0.45, fx + flick * 0.4, -h);
        ctx.quadraticCurveTo(fx + (11 - i * 2), -h * 0.45, fx + (13 - i * 3), 2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      this.queueGlow(0, -12, 155, 'amber', 0.8 + Math.sin(t * 7) * 0.06);
    }

    drawTree(game, t) {
      const ctx = this.ctx;
      const sprite = game.world.treeSprites[t.variant];
      const s = t.scale;
      const sway = Math.sin(this.time * 1.4 + t.x * 0.03) * (0.012 + game.windStrength * 0.018);
      ctx.save();
      ctx.translate(t.x, t.y + 6);
      ctx.rotate(sway + (t.rot || 0));
      if (sprite._meta) {
        ctx.drawImage(sprite, -sprite._meta.ox * s, -sprite._meta.oy * s, sprite.width * s, sprite.height * s);
      } else {
        ctx.drawImage(sprite, -90 * s, -208 * s, 180 * s, 220 * s);
      }
      ctx.restore();
    }

    drawCabin(game, cab) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(cab.x, cab.y);

      // 雪地基座
      ctx.fillStyle = 'rgba(18, 45, 68, 0.26)';
      ctx.beginPath();
      ctx.ellipse(4, 30, 64, 20, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = '#eef8fc';
      ctx.beginPath();
      ctx.ellipse(0, 28, 62, 19, 0, 0, W.TAU);
      ctx.fill();

      // 木墙
      ctx.fillStyle = '#7b5134';
      ctx.fillRect(-42, -16, 84, 42);
      ctx.fillStyle = '#633f28';
      for (let y = -10; y < 26; y += 8) ctx.fillRect(-42, y, 84, 2.2);
      ctx.fillStyle = '#8d603f';
      ctx.fillRect(-45, -17, 7, 44);
      ctx.fillRect(38, -17, 7, 44);

      // 山墙三角
      ctx.fillStyle = '#6c4630';
      ctx.beginPath();
      ctx.moveTo(-48, -15);
      ctx.lineTo(0, -56);
      ctx.lineTo(48, -15);
      ctx.closePath();
      ctx.fill();

      // 烟囱
      ctx.fillStyle = '#4c5d6b';
      ctx.fillRect(18, -68, 14, 28);
      ctx.fillStyle = '#f2fbff';
      ctx.fillRect(15, -71, 20, 6);

      // 厚雪屋顶
      ctx.fillStyle = '#c9e4ef';
      ctx.beginPath();
      ctx.moveTo(-55, -12);
      ctx.lineTo(-2, -65);
      ctx.lineTo(56, -10);
      ctx.lineTo(50, -4);
      ctx.lineTo(-2, -54);
      ctx.lineTo(-50, -6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fbfeff';
      ctx.beginPath();
      ctx.moveTo(-58, -16);
      ctx.quadraticCurveTo(-26, -48, -2, -70);
      ctx.quadraticCurveTo(28, -47, 58, -15);
      ctx.quadraticCurveTo(38, -16, 24, -23);
      ctx.quadraticCurveTo(6, -31, -2, -57);
      ctx.quadraticCurveTo(-22, -35, -32, -26);
      ctx.quadraticCurveTo(-45, -18, -58, -16);
      ctx.fill();

      // 冰凌
      ctx.fillStyle = '#dff6ff';
      [-38, -25, -12, 15, 29, 42].forEach((ix, i) => {
        ctx.beginPath();
        ctx.moveTo(ix - 2, -13);
        ctx.lineTo(ix + 2, -13);
        ctx.lineTo(ix, -4 - (i % 3) * 3);
        ctx.closePath();
        ctx.fill();
      });

      // 窗户
      const warm = 0.55 + game.totalLitCount * 0.09;
      ctx.fillStyle = '#3b281c';
      ctx.fillRect(-31, -6, 22, 20);
      ctx.fillStyle = game.totalLitCount > 0 || game.state === 'title' ? '#ffd27a' : '#d6a659';
      ctx.fillRect(-28, -3, 16, 14);
      ctx.strokeStyle = '#5a3b24';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-20, -3);
      ctx.lineTo(-20, 11);
      ctx.moveTo(-28, 4);
      ctx.lineTo(-12, 4);
      ctx.stroke();
      this.queueGlow(cab.x - 20, cab.y + 4, 58, 'amber', warm);

      // 门与圣诞花环
      ctx.fillStyle = '#4a3021';
      roundRectPath(ctx, 10, -7, 20, 33, 4);
      ctx.fill();
      ctx.strokeStyle = '#7fb58f';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(20, 4, 5.5, 0, W.TAU);
      ctx.stroke();
      ctx.fillStyle = '#d94f36';
      ctx.beginPath();
      ctx.arc(20, 9, 2.5, 0, W.TAU);
      ctx.fill();

      // 门旁小灯笼与木柴堆
      ctx.strokeStyle = '#3b2b22';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(52, 22);
      ctx.lineTo(52, -14);
      ctx.lineTo(44, -14);
      ctx.stroke();
      ctx.fillStyle = '#ffcf6e';
      ctx.fillRect(41, -13, 7, 10);
      ctx.fillStyle = '#3b2b22';
      ctx.fillRect(40, -15, 9, 2);
      ctx.fillRect(40, -4, 9, 2);
      this.queueGlow(cab.x + 45, cab.y - 8, 52, 'amber', 0.8);

      ctx.fillStyle = '#6b452b';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(-52 + (i % 2) * 7, 20 - Math.floor(i / 2) * 6, 4.5, 0, W.TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawGarlands(game) {
      const ctx = this.ctx;
      // 灯柱
      for (const p of game.world.poles || []) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.fillStyle = 'rgba(15, 40, 60, 0.22)';
        ctx.beginPath();
        ctx.ellipse(3, 5, 10, 5, 0, 0, W.TAU);
        ctx.fill();
        ctx.fillStyle = '#4b3528';
        ctx.fillRect(-3, -86, 6, 88);
        ctx.fillStyle = '#f4fbff';
        ctx.beginPath();
        ctx.ellipse(0, -87, 6, 3, 0, 0, W.TAU);
        ctx.fill();
        ctx.restore();
      }
      const t = this.time;
      for (const g of game.world.garlands) {
        const mx = (g.x1 + g.x2) / 2;
        const my = (g.y1 + g.y2) / 2 + 26;
        ctx.save();
        ctx.strokeStyle = 'rgba(30, 42, 48, 0.78)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(g.x1, g.y1 - 84);
        ctx.quadraticCurveTo(mx, my - 58, g.x2, g.y2 - 84);
        ctx.stroke();
        const bulbs = 9;
        for (let i = 1; i < bulbs; i++) {
          const u = i / bulbs;
          const bx = (1 - u) * (1 - u) * g.x1 + 2 * (1 - u) * u * mx + u * u * g.x2;
          const byTop = (1 - u) * (1 - u) * (g.y1 - 84) + 2 * (1 - u) * u * (my - 58) + u * u * (g.y2 - 84);
          const sway = Math.sin(t * 1.8 + g.phase + i * 0.4) * 1.4;
          const by = byTop + 5;
          const colors = ['#ffbe55', '#e8912b', '#9be0b8', '#ffe8b8'];
          const col = colors[(i + Math.floor(g.phase)) % colors.length];
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(bx + sway, by, 3.3, 0, W.TAU);
          ctx.fill();
          this.queueGlow(bx + sway, by, 20, i % 3 === 0 ? 'sage' : 'amber', 0.55 + Math.sin(t * 3 + i) * 0.12);
        }
        ctx.restore();
      }
    }

    drawEmber(pk) {
      const ctx = this.ctx;
      const bob = Math.sin(this.time * 5 + pk.phase) * 2.5;
      const x = pk.x;
      const y = pk.y - 10 + bob;
      const r = pk.value > 1 ? 11 : 7.5;
      const fade = pk.life < 3 ? 0.35 + 0.65 * Math.abs(Math.sin(pk.life * 8)) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(this.time * 1.8 + pk.phase);
      ctx.fillStyle = pk.value > 1 ? '#ffe28a' : '#ffbe55';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * W.TAU;
        const rr = i % 2 === 0 ? r : r * 0.42;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff8df';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.3, 0, W.TAU);
      ctx.fill();
      ctx.restore();
      this.queueGlow(x, y, pk.value > 1 ? 36 : 26, 'gold', 0.8 * fade);
    }

    drawCrystal(c) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.fillStyle = 'rgba(18, 55, 84, 0.22)';
      ctx.beginPath();
      ctx.ellipse(0, 7, 26, 12, 0, 0, W.TAU);
      ctx.fill();
      if (c.charges <= 0) {
        ctx.fillStyle = 'rgba(196, 236, 248, 0.5)';
        ctx.beginPath();
        ctx.ellipse(0, 3, 17, 8, 0, 0, W.TAU);
        ctx.fill();
        ctx.restore();
        return;
      }
      const pulse = Math.sin(this.time * 3 + c.phase) * 1.5;
      const shards = [
        { a: -0.45, h: 34, w: 9, ox: -9 },
        { a: 0.12, h: 44, w: 11, ox: 0 },
        { a: 0.52, h: 30, w: 9, ox: 10 },
        { a: -0.1, h: 24, w: 8, ox: -2 }
      ];
      for (let i = 0; i < c.charges; i++) {
        const s = shards[i];
        ctx.save();
        ctx.translate(s.ox, 4);
        ctx.rotate(s.a);
        ctx.fillStyle = c.hitFlash > 0 ? '#fff7d6' : '#8ce4f5';
        ctx.strokeStyle = '#2d86a8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-s.w, 0);
        ctx.lineTo(-s.w * 0.65, -s.h * 0.62);
        ctx.lineTo(0, -s.h - pulse);
        ctx.lineTo(s.w * 0.75, -s.h * 0.55);
        ctx.lineTo(s.w, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 220, 130, 0.85)';
        ctx.beginPath();
        ctx.moveTo(0, -s.h * 0.78);
        ctx.lineTo(s.w * 0.38, -s.h * 0.25);
        ctx.lineTo(0, -2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      this.queueGlow(c.x, c.y - 14, 46, c.hitFlash > 0 ? 'gold' : 'cyan', 0.48);
    }

    drawBeacon(game, b) {
      const ctx = this.ctx;
      const t = this.time + b.flamePhase;
      ctx.save();
      ctx.translate(b.x, b.y);

      // 地面符文法阵
      if (b.active) {
        ctx.save();
        const ringR = 66;
        ctx.strokeStyle = b.lit ? 'rgba(255, 190, 85, 0.4)' : 'rgba(28, 84, 116, 0.35)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, W.TAU);
        ctx.stroke();
        if (!b.lit) {
          const ratio = b.need > 0 ? b.progress / b.need : 0;
          if (ratio > 0) {
            ctx.strokeStyle = '#ffb84d';
            ctx.lineWidth = 6;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + W.TAU * ratio);
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(255, 235, 190, 0.5)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 10]);
          ctx.lineDashOffset = t * 10;
          ctx.beginPath();
          ctx.arc(0, 0, ringR + 10, 0, W.TAU);
          ctx.stroke();
        } else {
          ctx.rotate(t * 0.35);
          ctx.strokeStyle = 'rgba(255, 220, 140, 0.65)';
          ctx.lineWidth = 2;
          ctx.setLineDash([12, 16]);
          ctx.beginPath();
          ctx.arc(0, 0, ringR + 12, 0, W.TAU);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 基座阴影
      ctx.fillStyle = 'rgba(14, 40, 62, 0.3)';
      ctx.beginPath();
      ctx.ellipse(4, 14, 38, 18, 0, 0, W.TAU);
      ctx.fill();

      // 石质底座
      ctx.fillStyle = b.lit ? '#698294' : '#526e82';
      ctx.beginPath();
      ctx.ellipse(0, 10, 34, 16, 0, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = b.lit ? '#8aa3b4' : '#6f8b9e';
      ctx.beginPath();
      ctx.ellipse(0, 5, 31, 13, 0, 0, W.TAU);
      ctx.fill();

      // 铜铁火盆塔身
      ctx.fillStyle = b.active ? '#3b2e28' : '#435869';
      ctx.beginPath();
      ctx.moveTo(-19, 8);
      ctx.lineTo(-12, -34);
      ctx.lineTo(12, -34);
      ctx.lineTo(19, 8);
      ctx.closePath();
      ctx.fill();
      // 金属箍与镂空窗
      ctx.fillStyle = b.lit ? '#f8b95c' : b.active ? '#20384a' : '#668395';
      ctx.fillRect(-10, -20, 20, 12);
      ctx.strokeStyle = '#25323c';
      ctx.lineWidth = 2;
      ctx.strokeRect(-10, -20, 20, 12);

      // 火盆碗
      ctx.fillStyle = b.active ? '#334b5e' : '#536f82';
      ctx.beginPath();
      ctx.moveTo(-28, -44);
      ctx.quadraticCurveTo(-24, -28, 0, -28);
      ctx.quadraticCurveTo(24, -28, 28, -44);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = b.active ? '#607f94' : '#86a4b7';
      ctx.beginPath();
      ctx.ellipse(0, -44, 29, 8, 0, 0, W.TAU);
      ctx.fill();

      if (!b.active) {
        // 未启用灯塔：覆雪沉睡
        ctx.fillStyle = '#f1faff';
        ctx.beginPath();
        ctx.ellipse(0, -47, 24, 8, 0, 0, W.TAU);
        ctx.fill();
        ctx.fillRect(-8, -39, 16, 5);
      } else if (b.lit) {
        // 燃烧火焰
        for (let i = 0; i < 3; i++) {
          const fx = (i - 1) * 8;
          const fh = 34 - i * 6 + Math.sin(t * 12 + i * 1.7) * 5;
          ctx.fillStyle = i === 0 ? '#e87523' : i === 1 ? '#ffbc4c' : '#fff5d6';
          ctx.beginPath();
          ctx.moveTo(fx - 12 + i * 2, -42);
          ctx.quadraticCurveTo(fx - 9, -42 - fh * 0.5, fx + Math.sin(t * 9 + i) * 4, -44 - fh);
          ctx.quadraticCurveTo(fx + 9, -42 - fh * 0.5, fx + 12 - i * 2, -42);
          ctx.closePath();
          ctx.fill();
        }
        // 光柱冲向夜空
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beam = ctx.createLinearGradient(0, -48, 0, -560);
        beam.addColorStop(0, `rgba(255, 194, 100, ${0.22 + b.pulseGlow * 0.2})`);
        beam.addColorStop(0.5, 'rgba(255, 190, 100, 0.07)');
        beam.addColorStop(1, 'rgba(255, 190, 100, 0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(-20, -48);
        ctx.lineTo(20, -48);
        ctx.lineTo(64, -560);
        ctx.lineTo(-64, -560);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        this.queueGlow(b.x, b.y - 52, 210 + b.pulseGlow * 90, 'flame', 0.85);
      } else {
        // 未点亮：小撮引火或寒蓝余烬，随进度变暖
        const ratio = b.progress / b.need;
        ctx.fillStyle = ratio > 0 ? `rgba(255, 190, 90, ${0.3 + ratio * 0.7})` : 'rgba(120, 205, 235, 0.45)';
        ctx.beginPath();
        ctx.arc(0, -47, 5 + ratio * 7 + Math.sin(t * 6) * 1.2, 0, W.TAU);
        ctx.fill();
        this.queueGlow(b.x, b.y - 50, 55 + ratio * 85, ratio > 0.05 ? 'amber' : 'cyan', 0.55 + ratio * 0.4);

        // 进度木牌
        ctx.save();
        const py = -98 + Math.sin(t * 2.5) * 2.5;
        roundRectPath(ctx, -34, py - 14, 68, 26, 9);
        ctx.fillStyle = 'rgba(14, 34, 56, 0.9)';
        ctx.fill();
        ctx.strokeStyle = '#f3c574';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffcf78';
        ctx.font = '700 13px "Cascadia Mono", "Consolas", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${b.progress}/${b.need}`, 0, py);
        ctx.restore();
      }
      ctx.restore();
    }

    drawPlayer(game, p) {
      const ctx = this.ctx;

      // 冲刺残影
      for (const im of p.afterimages) {
        ctx.save();
        ctx.globalAlpha = (im.life / im.maxLife) * 0.32;
        ctx.fillStyle = '#ffb84d';
        ctx.beginPath();
        ctx.ellipse(im.x, im.y, 18, 15, im.angle, 0, W.TAU);
        ctx.fill();
        ctx.restore();
      }

      // 脚下暖光与连击环
      if (p.carried > 0) this.queueGlow(p.x, p.y, 80 + Math.min(40, p.carried * 1.5), 'amber', 0.35);
      if (p.combo >= 8 && p.comboTimer > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 198, 95, 0.8)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(p.x, p.y + 2, 29, -Math.PI / 2, -Math.PI / 2 + W.TAU * (p.comboTimer / 3.5));
        ctx.stroke();
        ctx.restore();
      }

      // 灯笼尾迹位置用于辉光
      const lanternOffX = Math.cos(p.angle) * 13 - Math.sin(p.angle) * 20 + Math.sin(p.lanternAngle) * 14;
      const lanternOffY = Math.sin(p.angle) * 13 + Math.cos(p.angle) * 20 + 6;
      this.queueGlow(p.x + lanternOffX, p.y + lanternOffY - 6, 95, 'amber', 0.9);

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1.2, 1.2);
      if (p.invuln > 0 && !p.isDashing) ctx.globalAlpha = 0.7 + 0.3 * Math.sin(p.time * 38);

      // 地面阴影
      ctx.fillStyle = 'rgba(10, 36, 58, 0.3)';
      ctx.beginPath();
      ctx.ellipse(2, 11, 21, 11, 0, 0, W.TAU);
      ctx.fill();

      // 红围巾（世界坐标拖尾）
      ctx.save();
      ctx.translate(-p.x, -p.y);
      const pts = p.scarf;
      ctx.fillStyle = '#d94f36';
      ctx.strokeStyle = '#9b3020';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let nx = -(b.y - a.y);
        let ny = b.x - a.x;
        const nl = Math.hypot(nx, ny) || 1;
        nx /= nl;
        ny /= nl;
        const halfW = (7.5 - (i / pts.length) * 3.2) * 0.5 + 2.2;
        if (i === 0) ctx.moveTo(pts[i].x + nx * halfW, pts[i].y + ny * halfW);
        else ctx.lineTo(pts[i].x + nx * halfW, pts[i].y + ny * halfW);
      }
      for (let i = pts.length - 1; i >= 0; i--) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let nx = -(b.y - a.y);
        let ny = b.x - a.x;
        const nl = Math.hypot(nx, ny) || 1;
        nx /= nl;
        ny /= nl;
        const halfW = (7.5 - (i / pts.length) * 3.2) * 0.5 + 2.2;
        ctx.lineTo(pts[i].x - nx * halfW, pts[i].y - ny * halfW);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 围巾尾端奶油条纹
      const tail = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const ta = Math.atan2(tail.y - prev.y, tail.x - prev.x);
      ctx.strokeStyle = '#fff0d2';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(tail.x - Math.cos(ta) * 4, tail.y - Math.sin(ta) * 4);
      ctx.lineTo(tail.x - Math.cos(ta) * 6.5, tail.y - Math.sin(ta) * 6.5);
      ctx.stroke();
      ctx.restore();

      // 角色本体朝向 +X
      ctx.save();
      ctx.rotate(p.angle);

      // 冰刀与靴子
      const stride = Math.sin(p.time * 13) * Math.min(4, Math.hypot(p.vx, p.vy) * 0.012);
      ctx.strokeStyle = '#e9f8ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-8 + stride, -11);
      ctx.lineTo(7 + stride, -11);
      ctx.moveTo(-8 - stride, 11);
      ctx.lineTo(7 - stride, 11);
      ctx.stroke();
      ctx.fillStyle = '#233548';
      ctx.beginPath();
      ctx.ellipse(0 + stride, -9, 6, 4, 0, 0, W.TAU);
      ctx.ellipse(0 - stride, 9, 6, 4, 0, 0, W.TAU);
      ctx.fill();

      // 鼠尾草绿小背包
      ctx.fillStyle = '#5f9a78';
      roundRectPath(ctx, -20, -9, 10, 18, 4);
      ctx.fill();
      ctx.strokeStyle = '#355e47';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 羽绒服身体
      ctx.fillStyle = p.hitFlash > 0 ? '#fff4d6' : '#e87e2b';
      ctx.strokeStyle = '#6b3513';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(-1, 0, 16, 15.5, 0, 0, W.TAU);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(122, 56, 12, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-5, -14);
      ctx.quadraticCurveTo(-8, 0, -5, 14);
      ctx.moveTo(3, -14);
      ctx.quadraticCurveTo(0, 0, 3, 14);
      ctx.stroke();

      // 奶油绒帽圈与脸
      ctx.fillStyle = '#f7ecd6';
      ctx.beginPath();
      ctx.arc(5, 0, 13.5, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = '#f8cfa6';
      ctx.beginPath();
      ctx.arc(8, 0, 9.5, 0, W.TAU);
      ctx.fill();
      // 眼睛与腮红
      ctx.fillStyle = '#2b241e';
      ctx.beginPath();
      ctx.arc(12.5, -4, 1.7, 0, W.TAU);
      ctx.arc(12.5, 4, 1.7, 0, W.TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(230, 105, 95, 0.55)';
      ctx.beginPath();
      ctx.arc(10, -6.5, 2.2, 0, W.TAU);
      ctx.arc(10, 6.5, 2.2, 0, W.TAU);
      ctx.fill();

      // 锈红针织帽与绒球
      ctx.fillStyle = '#c94832';
      ctx.beginPath();
      ctx.arc(4, 0, 12.2, Math.PI * 0.54, Math.PI * 1.46);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f5e6cd';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(4, 0, 11.2, Math.PI * 0.55, Math.PI * 1.45);
      ctx.stroke();
      ctx.fillStyle = '#fff7e6';
      ctx.beginPath();
      ctx.arc(-8.5, 0, 4.6, 0, W.TAU);
      ctx.fill();

      // 提灯手臂（朝 +X 前侧，灯笼垂在 y=-20 侧）
      ctx.strokeStyle = '#d96e24';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(2, -12);
      ctx.lineTo(11, -19);
      ctx.stroke();
      ctx.fillStyle = '#c94832';
      ctx.beginPath();
      ctx.arc(12, -20, 3.5, 0, W.TAU);
      ctx.fill();

      ctx.save();
      ctx.translate(12, -20);
      ctx.rotate(p.lanternAngle);
      ctx.strokeStyle = '#4b3525';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 7);
      ctx.stroke();
      ctx.fillStyle = '#493324';
      ctx.fillRect(-5, 6, 10, 3);
      ctx.fillStyle = '#ffe79c';
      ctx.fillRect(-4, 9, 8, 10);
      ctx.fillStyle = '#493324';
      ctx.fillRect(-5, 19, 10, 2.5);
      ctx.fillRect(-4, 9, 1.6, 10);
      ctx.fillRect(2.4, 9, 1.6, 10);
      ctx.restore();

      ctx.restore(); // rotate

      // 极光护盾
      if (p.shieldReady) {
        ctx.strokeStyle = 'rgba(155, 245, 218, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = this.time * 0.9 + (i / 6) * W.TAU;
          const x = Math.cos(a) * 33;
          const y = Math.sin(a) * 33;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
        this.queueGlow(p.x, p.y, 52, 'sage', 0.28);
      }
      ctx.restore();
    }

    drawEnemy(e) {
      const ctx = this.ctx;
      const t = this.time + e.seed;
      ctx.save();
      ctx.translate(e.x, e.y);
      const sc = e.spawnScale;
      ctx.scale(sc, sc);

      if (e.kind === 'wisp') {
        const hop = Math.max(0, Math.sin(e.hopPhase));
        const yOff = -hop * 8;
        ctx.fillStyle = `rgba(15, 48, 72, ${0.22 - hop * 0.08})`;
        ctx.beginPath();
        ctx.ellipse(0, 11, 20 - hop * 4, 9 - hop * 2, 0, 0, W.TAU);
        ctx.fill();
        if (e.elite) this.queueGlow(e.x, e.y, 62, 'violet', 0.55);

        ctx.translate(0, yOff);
        ctx.fillStyle = e.hitFlash > 0.2 ? '#d6f7ff' : '#f3fbff';
        ctx.strokeStyle = '#7eb5cc';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(-9, 4, 11, 0, W.TAU);
        ctx.arc(9, 4, 11, 0, W.TAU);
        ctx.arc(0, -3, 15, 0, W.TAU);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#d7eef7';
        ctx.beginPath();
        ctx.arc(0, 7, 13, 0.2, Math.PI - 0.2);
        ctx.fill();
        // 树枝角
        ctx.strokeStyle = '#6b4b35';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-10, -12);
        ctx.lineTo(-16, -22);
        ctx.moveTo(10, -12);
        ctx.lineTo(16, -22);
        ctx.stroke();
        // 眼睛与胡萝卜鼻
        const dirA = e.angle || 0;
        const ex = Math.cos(dirA) * 3;
        const ey = Math.sin(dirA) * 3;
        ctx.fillStyle = '#1d2c38';
        ctx.beginPath();
        ctx.arc(-4.5 + ex, -4 + ey, 2.2, 0, W.TAU);
        ctx.arc(4.5 + ex, -4 + ey, 2.2, 0, W.TAU);
        ctx.fill();
        ctx.fillStyle = '#e8912b';
        ctx.beginPath();
        ctx.moveTo(ex - 2, ey - 1);
        ctx.lineTo(ex + 7, ey + 1);
        ctx.lineTo(ex, ey + 3);
        ctx.closePath();
        ctx.fill();
        if (e.elite) {
          ctx.fillStyle = '#ffbe55';
          ctx.beginPath();
          ctx.moveTo(-8, -20);
          ctx.lineTo(-5, -28);
          ctx.lineTo(0, -22);
          ctx.lineTo(5, -28);
          ctx.lineTo(8, -20);
          ctx.closePath();
          ctx.fill();
        }
      } else if (e.kind === 'shooter') {
        const bob = Math.sin(t * 3.4) * 5;
        ctx.fillStyle = 'rgba(14, 50, 80, 0.22)';
        ctx.beginPath();
        ctx.ellipse(0, 14, 18, 7, 0, 0, W.TAU);
        ctx.fill();
        ctx.translate(0, bob - 8);
        this.queueGlow(e.x, e.y + bob - 8, 68, 'cyan', 0.5);

        // 飘带
        ctx.strokeStyle = 'rgba(110, 215, 240, 0.75)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        for (let i = -1; i <= 1; i += 2) {
          ctx.beginPath();
          ctx.moveTo(i * 8, 10);
          ctx.quadraticCurveTo(i * 16 + Math.sin(t * 5) * 5, 20, i * 11 + Math.sin(t * 4 + i) * 8, 29);
          ctx.stroke();
        }
        // 幽灵斗篷
        const grad = ctx.createLinearGradient(0, -26, 0, 22);
        grad.addColorStop(0, e.hitFlash > 0.2 ? '#e4fbff' : e.elite ? '#a98ff0' : '#8de8ff');
        grad.addColorStop(1, e.elite ? '#4c348a' : '#24688f');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, -26);
        ctx.quadraticCurveTo(23, -14, 20, 12);
        ctx.lineTo(11, 7);
        ctx.lineTo(4, 16);
        ctx.lineTo(-4, 16);
        ctx.lineTo(-11, 7);
        ctx.lineTo(-20, 12);
        ctx.quadraticCurveTo(-23, -14, 0, -26);
        ctx.fill();
        // 面部暗影与冷光眼
        ctx.fillStyle = '#13324c';
        ctx.beginPath();
        ctx.ellipse(0, -6, 12, 10, 0, 0, W.TAU);
        ctx.fill();
        ctx.fillStyle = '#b9f6ff';
        ctx.beginPath();
        ctx.ellipse(-4.5, -6, 2.4, 3.5, -0.2, 0, W.TAU);
        ctx.ellipse(4.5, -6, 2.4, 3.5, 0.2, 0, W.TAU);
        ctx.fill();

        // 蓄力冰弹
        if (e.shootCd < 0.6) {
          const chargeR = 3 + (0.6 - e.shootCd) * 16;
          const mx = Math.cos(e.aimAngle) * 24;
          const my = Math.sin(e.aimAngle) * 24 - 4;
          ctx.fillStyle = '#d6fbff';
          ctx.beginPath();
          ctx.arc(mx, my, chargeR, 0, W.TAU);
          ctx.fill();
          this.queueGlow(e.x + mx, e.y + my, 42, 'cyan', 0.9);
        }
      } else {
        // 霜甲兽
        const shake = e.state === 'windup' ? Math.sin(t * 70) * 2 : 0;
        ctx.fillStyle = 'rgba(12, 40, 64, 0.3)';
        ctx.beginPath();
        ctx.ellipse(0, 13, e.r * 1.1, e.r * 0.52, 0, 0, W.TAU);
        ctx.fill();
        ctx.translate(shake, 0);
        ctx.rotate(e.angle || 0);

        // 冰刺背甲
        ctx.fillStyle = '#b9f0ff';
        ctx.strokeStyle = '#3f7b9e';
        ctx.lineWidth = 1.5;
        for (let i = -2; i <= 2; i++) {
          const sx = -6 - Math.abs(i) * 3;
          const sy = i * 9;
          ctx.beginPath();
          ctx.moveTo(sx - 7, sy - 5);
          ctx.lineTo(sx - 18, sy);
          ctx.lineTo(sx - 5, sy + 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        // 甲虫躯干
        ctx.fillStyle = e.hitFlash > 0.2 ? '#d7f8ff' : e.elite ? '#4b3d78' : '#2f5d82';
        ctx.strokeStyle = '#16334d';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, e.r * 1.04, e.r * 0.82, 0, 0, W.TAU);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = e.elite ? '#6c59a8' : '#467ba3';
        ctx.beginPath();
        ctx.ellipse(2, -6, e.r * 0.76, e.r * 0.42, -0.1, 0, W.TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(185, 240, 255, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(18, 0);
        ctx.stroke();

        // 獠牙与眼睛
        ctx.fillStyle = '#f4fbff';
        ctx.beginPath();
        ctx.moveTo(e.r * 0.75, -13);
        ctx.quadraticCurveTo(e.r * 1.45, -15, e.r * 1.3, -4);
        ctx.quadraticCurveTo(e.r * 1.15, -8, e.r * 0.72, -6);
        ctx.moveTo(e.r * 0.75, 13);
        ctx.quadraticCurveTo(e.r * 1.45, 15, e.r * 1.3, 4);
        ctx.quadraticCurveTo(e.r * 1.15, 8, e.r * 0.72, 6);
        ctx.fill();
        ctx.fillStyle = e.state === 'windup' || e.state === 'charge' ? '#ff784a' : '#8deeff';
        ctx.beginPath();
        ctx.arc(e.r * 0.62, -9, 3.4, 0, W.TAU);
        ctx.arc(e.r * 0.62, 9, 3.4, 0, W.TAU);
        ctx.fill();
      }

      // 多段血条（受伤后短暂可见）
      if (e.hp < e.maxHp && e.hp > 0) {
        ctx.restore();
        ctx.save();
        ctx.translate(e.x, e.y - e.r - 22);
        ctx.fillStyle = 'rgba(10, 28, 46, 0.65)';
        roundRectPath(ctx, -20, -3, 40, 6, 3);
        ctx.fill();
        ctx.fillStyle = e.elite ? '#ffbe55' : '#9ceeff';
        ctx.fillRect(-19, -2, 38 * W.clamp(e.hp / e.maxHp, 0, 1), 4);
        ctx.restore();
        return;
      }
      ctx.restore();
    }

    drawBoss(b) {
      const ctx = this.ctx;
      const t = this.time;
      ctx.save();
      ctx.translate(b.x, b.y);
      const introScale = b.state === 'intro' ? W.clamp(1 - b.stateTime / 2.2, 0.15, 1) : 1;
      ctx.scale(introScale, introScale);

      // 地面阴影与冷光
      ctx.fillStyle = 'rgba(6, 24, 44, 0.36)';
      ctx.beginPath();
      ctx.ellipse(0, 26, 78, 34, 0, 0, W.TAU);
      ctx.fill();
      this.queueGlow(b.x, b.y + 18, 190, b.state === 'recover' ? 'gold' : 'cyan', b.state === 'recover' ? 0.28 : 0.2);

      if (b.state === 'recover') {
        ctx.save();
        ctx.strokeStyle = '#ffbe55';
        ctx.lineWidth = 4;
        ctx.setLineDash([10, 8]);
        ctx.lineDashOffset = -t * 50;
        ctx.beginPath();
        ctx.arc(0, 0, 92 + Math.sin(t * 8) * 4, 0, W.TAU);
        ctx.stroke();
        ctx.restore();
      }

      // 环绕冰晶碎片
      for (let i = 0; i < 6; i++) {
        const a = b.crownAngle + (i / 6) * W.TAU;
        const sx = Math.cos(a) * 108;
        const sy = Math.sin(a) * 52 - 35;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(a + t);
        ctx.fillStyle = b.state === 'volley' ? '#d5fbff' : '#9deaff';
        ctx.strokeStyle = '#3b86ad';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -11);
        ctx.lineTo(6, 0);
        ctx.lineTo(0, 11);
        ctx.lineTo(-6, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 身体（朝左下偏玩家方向微转）
      const lean = Math.sin(t * 1.8) * 2;
      ctx.translate(0, lean);

      // 肩部巨冰刺
      ctx.fillStyle = '#8fdcf2';
      ctx.strokeStyle = '#2f6c8f';
      ctx.lineWidth = 2;
      const spikes = [
        [-62, -32, -88, -58, -40, -54],
        [-52, -52, -62, -88, -30, -62],
        [62, -32, 88, -58, 40, -54],
        [52, -52, 62, -88, 30, -62]
      ];
      for (const s of spikes) {
        ctx.beginPath();
        ctx.moveTo(s[0], s[1]);
        ctx.lineTo(s[2], s[3]);
        ctx.lineTo(s[4], s[5]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // 冰甲躯干多面体
      ctx.fillStyle = b.hitFlash > 0.2 ? '#d9f8ff' : '#2c597d';
      ctx.strokeStyle = '#132f49';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-52, -40);
      ctx.lineTo(-34, -70);
      ctx.lineTo(34, -70);
      ctx.lineTo(54, -38);
      ctx.lineTo(60, 16);
      ctx.lineTo(30, 42);
      ctx.lineTo(-30, 42);
      ctx.lineTo(-60, 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 亮面冰棱
      ctx.fillStyle = b.hitFlash > 0.2 ? '#ffffff' : '#4d8cb3';
      ctx.beginPath();
      ctx.moveTo(-34, -68);
      ctx.lineTo(4, -68);
      ctx.lineTo(-6, 34);
      ctx.lineTo(-38, 28);
      ctx.closePath();
      ctx.fill();

      // 腹部刻纹
      ctx.strokeStyle = 'rgba(150, 230, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-28, 8);
      ctx.lineTo(0, 24);
      ctx.lineTo(28, 8);
      ctx.moveTo(-32, -4);
      ctx.lineTo(0, 12);
      ctx.lineTo(32, -4);
      ctx.stroke();

      // 胸口被偷走的暖光核心
      const coreGlow = b.state === 'recover' ? 0.6 : 1;
      ctx.fillStyle = b.state === 'recover' ? '#ff9e3d' : '#ffcf6e';
      ctx.beginPath();
      ctx.moveTo(0, -36);
      ctx.lineTo(19, -14);
      ctx.lineTo(0, 8);
      ctx.lineTo(-19, -14);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fff4d4';
      ctx.lineWidth = 2;
      ctx.stroke();
      this.queueGlow(b.x, b.y - 16, 72, 'amber', 0.42 * coreGlow);

      // 裂纹（血量越低越多）
      const hpRatio = b.hp / b.maxHp;
      if (hpRatio < 0.7) {
        ctx.strokeStyle = 'rgba(255, 208, 120, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-14, -16);
        ctx.lineTo(-34, -4);
        ctx.lineTo(-44, 14);
        ctx.moveTo(14, -16);
        ctx.lineTo(32, -26);
        ctx.lineTo(46, -18);
        if (hpRatio < 0.35) {
          ctx.moveTo(0, -36);
          ctx.lineTo(-6, -56);
          ctx.moveTo(10, 4);
          ctx.lineTo(26, 24);
        }
        ctx.stroke();
      }

      // 冰首与怒目
      ctx.fillStyle = b.hitFlash > 0.2 ? '#ffffff' : '#1d3d5c';
      ctx.beginPath();
      ctx.moveTo(-28, -88);
      ctx.lineTo(0, -100);
      ctx.lineTo(28, -88);
      ctx.lineTo(22, -66);
      ctx.lineTo(-22, -66);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffbe55';
      ctx.beginPath();
      ctx.moveTo(-17, -85);
      ctx.lineTo(-4, -80);
      ctx.lineTo(-15, -78);
      ctx.closePath();
      ctx.moveTo(17, -85);
      ctx.lineTo(4, -80);
      ctx.lineTo(15, -78);
      ctx.closePath();
      ctx.fill();

      // 王冠冰刺
      ctx.fillStyle = '#d5f7ff';
      ctx.strokeStyle = '#3d8db5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-30, -92);
      ctx.lineTo(-38, -124);
      ctx.lineTo(-18, -108);
      ctx.lineTo(0, -136);
      ctx.lineTo(18, -108);
      ctx.lineTo(38, -124);
      ctx.lineTo(30, -92);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }

    drawProjectile(pr) {
      const ctx = this.ctx;
      if (pr.friendly) {
        this.queueGlow(pr.x, pr.y, 34, 'gold', 0.85);
        ctx.save();
        ctx.translate(pr.x, pr.y);
        ctx.rotate(Math.atan2(pr.vy, pr.vx));
        ctx.fillStyle = '#ffbe55';
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(-6, -6);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-6, 6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff6d8';
        ctx.beginPath();
        ctx.arc(2, 0, 3, 0, W.TAU);
        ctx.fill();
        ctx.restore();
        return;
      }
      const ang = Math.atan2(pr.vy, pr.vx);
      ctx.save();
      ctx.translate(pr.x, pr.y);
      ctx.rotate(ang);
      ctx.fillStyle = pr.fromBoss ? '#b3f2ff' : '#8de8ff';
      ctx.strokeStyle = '#28759b';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pr.r * 1.5, 0);
      ctx.lineTo(-pr.r * 0.7, -pr.r * 0.8);
      ctx.lineTo(-pr.r * 0.3, 0);
      ctx.lineTo(-pr.r * 0.7, pr.r * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      this.queueGlow(pr.x, pr.y, pr.r * 4, 'cyan', 0.65);
    }

    drawOcclusionMarker(game) {
      if (game.state !== 'playing') return;
      const p = game.player;
      let hidden = false;
      for (const t of game.world.trees) {
        const s = t.scale;
        if (Math.abs(p.x - t.x) < 58 * s && p.y < t.y - 12 && p.y > t.y - 235 * s) {
          hidden = true;
          break;
        }
      }
      if (!hidden) {
        for (const cab of game.world.cabins) {
          if (Math.abs(p.x - cab.x) < 58 && p.y < cab.y + 8 && p.y > cab.y - 82) {
            hidden = true;
            break;
          }
        }
      }
      if (!hidden) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = '#ffd06e';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -this.time * 40;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 6, 30, 0, W.TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd06e';
      ctx.strokeStyle = '#132a42';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 54);
      ctx.lineTo(p.x - 9, p.y - 67);
      ctx.lineTo(p.x + 9, p.y - 67);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    }

    drawBeams(game) {
      if (!game.beams || !game.beams.length) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (const bm of game.beams) {
        const alpha = 1 - bm.t / bm.dur;
        ctx.strokeStyle = `rgba(255, 196, 96, ${alpha * 0.45})`;
        ctx.lineWidth = 14 * alpha + 2;
        ctx.beginPath();
        ctx.moveTo(bm.x1, bm.y1);
        ctx.lineTo(bm.x2, bm.y2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255, 248, 214, ${alpha * 0.95})`;
        ctx.lineWidth = 3 * alpha + 1;
        ctx.stroke();
      }
      ctx.restore();
    }

    drawParticles(game) {
      const ctx = this.ctx;
      // 普通粒子
      for (const p of game.particles) {
        if (p.kind === 'flame' || p.kind === 'spark') continue;
        const alpha = W.clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha * (p.alpha || 1);
        ctx.fillStyle = p.color;
        if (p.kind === 'shard') {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot + p.t * p.vr);
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.lineTo(p.size * 0.7, p.size * 0.8);
          ctx.lineTo(-p.size * 0.7, p.size * 0.8);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (p.kind === 'smoke' ? 1 + (1 - alpha) * 1.8 : alpha * 0.6 + 0.4), 0, W.TAU);
          ctx.fill();
        }
        ctx.restore();
      }
      // 发光粒子合并在一个 lighter pass
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of game.particles) {
        if (p.kind !== 'flame' && p.kind !== 'spark') continue;
        const alpha = W.clamp(p.life / p.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha + 0.8, 0, W.TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawFloatingTexts(game) {
      const ctx = this.ctx;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const f of game.texts) {
        const alpha = W.clamp(f.life / f.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        ctx.font = `800 ${f.size || 15}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(10, 28, 46, 0.85)';
        ctx.strokeText(f.text, f.x, f.y);
        ctx.fillStyle = f.color || '#fff4d6';
        ctx.fillText(f.text, f.x, f.y);
      }
      ctx.restore();
    }

    drawAtmosphere(game, dt) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const litActive = game.litActiveCount();

      // 极光帘幕（投在冰面与夜空上的流光）
      const power = game.state === 'title' ? 1 : 0.32 + (game.activeNightBeacons ? litActive / game.activeNightBeacons : 0) * 0.85 + (game.boss && !game.boss.dead ? 0.25 : 0);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let band = 0; band < 3; band++) {
        const yBase = h * (0.16 + band * 0.2) + Math.sin(this.time * 0.23 + band) * 40;
        ctx.beginPath();
        for (let i = 0; i <= 16; i++) {
          const x = (i / 16) * (w + 120) - 60;
          const y = yBase + Math.sin(i * 0.48 + this.time * (0.55 + band * 0.12) + band * 2) * (46 + band * 14) + Math.cos(i * 0.21 - this.time * 0.3) * 28;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let i = 16; i >= 0; i--) {
          const x = (i / 16) * (w + 120) - 60;
          const yTop = yBase + Math.sin(i * 0.48 + this.time * (0.55 + band * 0.12) + band * 2) * (46 + band * 14) + Math.cos(i * 0.21 - this.time * 0.3) * 28;
          ctx.lineTo(x, yTop - 110 - Math.sin(i * 0.7 + this.time) * 36);
        }
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, yBase - 150, 0, yBase + 50);
        const a = 0.075 * power;
        grad.addColorStop(0, 'rgba(80, 230, 190, 0)');
        grad.addColorStop(0.5, band === 1 ? `rgba(116, 170, 255, ${a})` : `rgba(78, 232, 190, ${a})`);
        grad.addColorStop(1, 'rgba(232, 145, 43, 0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.restore();

      // 夜色暗角：点亮的灯越多，冰湖越明亮
      const vigAlpha = Math.max(0.22, 0.5 - litActive * 0.042 - (game.state === 'title' ? 0.08 : 0));
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.26, w * 0.5, h * 0.5, Math.max(w, h) * 0.74);
      vg.addColorStop(0, 'rgba(6, 20, 38, 0)');
      vg.addColorStop(1, `rgba(5, 17, 33, ${vigAlpha})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);

      // 暖光爆闪
      if (game.warmFlash > 0) {
        const g = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.7);
        g.addColorStop(0, `rgba(255, 196, 100, ${game.warmFlash * 0.28})`);
        g.addColorStop(1, 'rgba(255, 160, 60, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // 受伤红晕与低体温警示
      const p = game.player;
      const lowHp = p.hp / p.maxHp < 0.3 && game.state === 'playing' ? 0.12 + Math.sin(this.time * 6) * 0.06 : 0;
      const hurtA = p.hitFlash * 0.55 + lowHp;
      if (hurtA > 0.01) {
        const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
        g.addColorStop(0, 'rgba(210, 50, 40, 0)');
        g.addColorStop(1, `rgba(210, 50, 40, ${Math.min(0.5, hurtA)})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // 多层飘雪
      const windX = game.windX * 0.55 + (game.blizzardActive ? 130 : 35);
      const windY = game.windY * 0.4 + 55;
      const densityFactor = game.reducedMotion ? 0.35 : 1;
      const maxFlakes = Math.floor(this.snow.length * densityFactor);
      ctx.save();
      for (let i = 0; i < maxFlakes; i++) {
        const f = this.snow[i];
        const depth = 0.35 + f.z * 0.9;
        f.x += ((windX * depth + Math.sin(this.time * 1.2 + f.phase) * 18) * dt) / w;
        f.y += ((windY * depth + 28 * f.z) * dt) / h;
        if (f.x > 1.05) f.x -= 1.1;
        if (f.x < -0.05) f.x += 1.1;
        if (f.y > 1.05) f.y -= 1.1;
        const px = f.x * w - camShakeX(game, this);
        const py = f.y * h;
        const r = f.size * depth * (game.blizzardActive ? 1.15 : 0.85);
        ctx.fillStyle = `rgba(242, 251, 255, ${0.28 + f.z * 0.52})`;
        if (game.blizzardActive || game.windStrength > 0.5) {
          ctx.strokeStyle = `rgba(235, 250, 255, ${0.22 + f.z * 0.4})`;
          ctx.lineWidth = r * 0.9;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - windX * depth * 0.09, py - windY * depth * 0.09);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r, 0, W.TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    drawEdgeMarkers(game) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const marginX = 54;
      const topSafe = w < 720 ? 132 : 124;
      const bottomSafe = 96;

      const drawMarker = (wx, wy, label, color, litStyle) => {
        const s = this.worldToScreen(wx, wy);
        if (s.x > marginX && s.x < w - marginX && s.y > topSafe && s.y < h - bottomSafe) return;
        const cx = w / 2;
        const cy = (topSafe + (h - bottomSafe)) / 2;
        const dx = s.x - cx;
        const dy = s.y - cy;
        const ang = Math.atan2(dy, dx);
        const hw = w / 2 - marginX;
        const hh = (h - topSafe - bottomSafe) / 2;
        const scale = Math.min(hw / (Math.abs(dx) || 1), hh / (Math.abs(dy) || 1));
        const mx = cx + dx * scale;
        const my = cy + dy * scale;

        ctx.save();
        roundRectPath(ctx, mx - 24, my - 14, 46, 28, 9);
        ctx.fillStyle = litStyle ? 'rgba(32, 58, 72, 0.92)' : 'rgba(13, 32, 54, 0.92)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.fillStyle = litStyle ? '#ffe2ad' : '#fff4dc';
        ctx.font = '700 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, mx - 1, my + 0.5);
        ctx.restore();

        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.fillStyle = color;
        ctx.strokeStyle = 'rgba(11, 28, 46, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(41, 0);
        ctx.lineTo(28, -9);
        ctx.lineTo(28, 9);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      };

      for (const b of game.world.beacons) {
        if (!b.active || b.lit) continue;
        drawMarker(b.x, b.y, `${b.need - b.progress}`, '#ffbe55', false);
      }
      if (game.boss && !game.boss.dead) {
        drawMarker(game.boss.x, game.boss.y, '王', '#8deeff', true);
      }
    }
  };

  function camShakeX(game, r) {
    return r.camera.sx * 0.4;
  }
})();
