(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});
  const P = W.Renderer.prototype;
  const INK = 'rgba(43, 30, 22, 0.86)';
  const INK_COOL = 'rgba(17, 40, 60, 0.78)';

  function rr(ctx, x, y, w, h, r) {
    const rr0 = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr0, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr0);
    ctx.arcTo(x + w, y + h, x, y + h, rr0);
    ctx.arcTo(x, y + h, x, y, rr0);
    ctx.arcTo(x, y, x + w, y, rr0);
    ctx.closePath();
  }

  function ell(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, W.TAU);
  }

  function poly(ctx, pts, close) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    if (close !== false) ctx.closePath();
  }

  function lg(ctx, x0, y0, x1, y1, stops) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }

  function rg(ctx, x, y, r, stops, ox, oy) {
    const g = ctx.createRadialGradient(x, y, r0(r), x + (ox || 0), y + (oy || 0), Math.max(r + 0.1, 0.5));
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }

  function r0(v) {
    return Math.min(0.01, Math.max(0, v * 0.001));
  }

  // 画一个有顶面和侧面的圆柱体（自带 3D 体积）
  function cyl(ctx, cx, baseY, rx, ry, height, topFill, sideFill, strokeColor) {
    ctx.save();
    ctx.fillStyle = sideFill;
    ctx.beginPath();
    ctx.ellipse(cx, baseY - height, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(cx - rx, baseY);
    ctx.ellipse(cx, baseY, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();
    if (strokeColor) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.fillStyle = topFill;
    ell(ctx, cx, baseY - height, rx, ry);
    ctx.fill();
    ctx.restore();
  }

  function flameShape(ctx, x, baseY, w, h, flick) {
    ctx.beginPath();
    ctx.moveTo(x - w, baseY);
    ctx.bezierCurveTo(x - w * 1.15, baseY - h * 0.42, x - w * 0.35 + flick * 0.4, baseY - h * 0.72, x + flick, baseY - h);
    ctx.bezierCurveTo(x + w * 0.42 + flick * 0.3, baseY - h * 0.66, x + w * 1.12, baseY - h * 0.4, x + w, baseY);
    ctx.quadraticCurveTo(x, baseY + w * 0.34, x - w, baseY);
    ctx.closePath();
  }

  function star4(ctx, x, y, r, inner) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * W.TAU - Math.PI / 2;
      const rr0 = i % 2 === 0 ? r : r * (inner || 0.4);
      const px = x + Math.cos(a) * rr0;
      const py = y + Math.sin(a) * rr0;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  // 小串珠松枝花环（小屋门窗装饰）
  function pineWreath(ctx, x, y, r) {
    ctx.save();
    ctx.translate(x, y);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * W.TAU;
      ctx.fillStyle = i % 2 ? '#2f6b52' : '#3f8063';
      ell(ctx, Math.cos(a) * r, Math.sin(a) * r, 3.2, 2.6, a);
      ctx.fill();
    }
    ctx.fillStyle = '#d94f36';
    [0.4, 2.4, 4.5].forEach((a) => {
      ell(ctx, Math.cos(a) * r, Math.sin(a) * r, 1.3, 1.3);
      ctx.fill();
    });
    ctx.fillStyle = '#c94832';
    poly(ctx, [[-4, r - 1], [0, r + 2], [-1, r + 5]]);
    ctx.fill();
    poly(ctx, [[4, r - 1], [0, r + 2], [1, r + 5]]);
    ctx.fill();
    ell(ctx, 0, r, 1.8, 1.8);
    ctx.fill();
    ctx.restore();
  }

  // ==================== 地面受光与湖岸灯 ====================

  P.drawGroundLightPools = function (game) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pool = (x, y, r, kind, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(this.glows[kind], x - r, y - r, r * 2, r * 2);
    };
    pool(0, 0, 205, 'amber', 0.36);
    for (const b of game.world.beacons) {
      if (b.lit) pool(b.x, b.y, 290, 'amber', 0.34);
      else if (b.active && b.progress > 0) pool(b.x, b.y, 90 + (b.progress / b.need) * 90, 'amber', 0.14);
    }
    for (const cab of game.world.cabins) {
      pool(cab.x - 20, cab.y + 38, 105, 'amber', 0.24);
      pool(cab.x + 46, cab.y + 26, 76, 'amber', 0.2);
    }
    for (const hl of game.world.harborLights || []) pool(hl.x, hl.y, 95, 'amber', 0.16);
    const p = game.player;
    pool(p.x + 14, p.y + 8, 150, 'amber', 0.22);
    ctx.restore();
  };

  P.drawHarborLight = function (game, hl) {
    const ctx = this.ctx;
    const t = this.time + hl.phase;
    const sway = Math.sin(t * 2.1) * 0.08;
    const inX = -Math.cos(hl.angle);
    const inY = -Math.sin(hl.angle);

    // 冰面倒影条
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const rx = hl.x + inX * 34;
    const ry = hl.y + inY * 26;
    ctx.translate(rx, ry);
    ctx.rotate(hl.angle);
    const ref = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
    ref.addColorStop(0, `rgba(255, 190, 90, ${0.22 + Math.sin(t * 5) * 0.03})`);
    ref.addColorStop(1, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = ref;
    ell(ctx, 0, 0, 30, 11);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(hl.x, hl.y);
    // 雪堆基座
    ctx.fillStyle = 'rgba(18, 48, 70, 0.2)';
    ell(ctx, 2, 3, 13, 6);
    ctx.fill();
    ctx.fillStyle = '#f3fbff';
    ell(ctx, 0, 1, 12, 5.5);
    ctx.fill();

    // 木桩与铁箍
    ctx.fillStyle = lg(ctx, -3, 0, 3, 0, [[0, '#7d563a'], [1, '#4a3223']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    poly(ctx, [[-3.2, 2], [-2.2, -38], [2.2, -38], [3.2, 2]]);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3a4752';
    ctx.fillRect(-3.1, -32, 6.2, 3);

    // 伸向湖心的挑臂与吊灯笼
    ctx.strokeStyle = '#4b3425';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.quadraticCurveTo(inX * 9, -41, inX * 12, -35);
    ctx.stroke();

    ctx.translate(inX * 12, -35);
    ctx.rotate(sway);
    ctx.strokeStyle = '#3c2c21';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 5);
    ctx.stroke();
    ctx.fillStyle = '#3b2b21';
    poly(ctx, [[-5.5, 5], [-3, 2], [3, 2], [5.5, 5]]);
    ctx.fill();
    ctx.fillStyle = lg(ctx, -4, 0, 4, 0, [[0, '#ffca66'], [0.5, '#fff3c4'], [1, '#f2a43b']]);
    poly(ctx, [[-4.5, 5.5], [4.5, 5.5], [4, 15], [-4, 15]]);
    ctx.fill();
    ctx.strokeStyle = '#5a3a1e';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = '#3b2b21';
    ctx.fillRect(-5, 15, 10, 2);
    ctx.restore();

    this.queueGlow(hl.x + inX * 12, hl.y - 25, 48, 'amber', 0.7 + Math.sin(t * 5) * 0.06);
  };

  P.drawRock = function (game, r) {
    const ctx = this.ctx;
    const sprite = game.world.rockSprites[r.variant] || game.world.rockSprites[0];
    const s = r.scale;
    if (sprite._meta) {
      ctx.drawImage(sprite, r.x - sprite._meta.ox * s, r.y - sprite._meta.oy * s, sprite.width * s, sprite.height * s);
    } else {
      ctx.drawImage(sprite, r.x - 48 * s, r.y - 52 * s, 96 * s, 80 * s);
    }
  };

  // ==================== 中央火塘营地 ====================

  P.drawHearth = function (game) {
    const ctx = this.ctx;
    const t = this.time;

    ctx.save();
    ctx.translate(0, 0);

    // 外围暖色光域
    const warmFloor = ctx.createRadialGradient(0, 0, 10, 0, 0, 135);
    warmFloor.addColorStop(0, 'rgba(255, 200, 105, 0.22)');
    warmFloor.addColorStop(0.6, 'rgba(255, 180, 80, 0.08)');
    warmFloor.addColorStop(1, 'rgba(255, 180, 80, 0)');
    ctx.fillStyle = warmFloor;
    ell(ctx, 0, 0, 135, 88);
    ctx.fill();

    // 两条雪松木长凳（圆柱 3D）
    const drawBench = (bx, by, rot) => {
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(rot);
      ctx.fillStyle = 'rgba(14, 40, 62, 0.25)';
      ell(ctx, 2, 7, 32, 9);
      ctx.fill();
      ctx.fillStyle = lg(ctx, 0, -9, 0, 7, [[0, '#8c5d3b'], [0.5, '#6e482e'], [1, '#4d311f']]);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.3;
      rr(ctx, -29, -8, 56, 15, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#c69a6b';
      ell(ctx, 27, -0.5, 5, 7.5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(105, 68, 40, 0.6)';
      ctx.lineWidth = 0.8;
      ell(ctx, 27, -0.5, 2.8, 4.2);
      ctx.stroke();
      ctx.fillStyle = '#f7fcff';
      ctx.beginPath();
      ctx.moveTo(-28, -7);
      ctx.quadraticCurveTo(-8, -12, 14, -8);
      ctx.quadraticCurveTo(22, -7, 27, -7);
      ctx.lineTo(24, -4);
      ctx.quadraticCurveTo(-2, -6, -28, -4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawBench(-84, -30, 0.24);
    drawBench(88, -34, -0.28);

    // 木箱、搪瓷杯与备用木柴
    ctx.save();
    ctx.translate(74, 22);
    ctx.fillStyle = 'rgba(14, 40, 62, 0.22)';
    ell(ctx, 2, 8, 20, 7);
    ctx.fill();
    ctx.fillStyle = lg(ctx, -15, -14, 14, 8, [[0, '#c28f5d'], [0.55, '#9b6b44'], [1, '#6e482d']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    rr(ctx, -15, -14, 29, 22, 3);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(76, 45, 25, 0.5)';
    ctx.lineWidth = 1;
    [-8, -2, 4].forEach((yy) => {
      ctx.beginPath();
      ctx.moveTo(-14, yy);
      ctx.lineTo(13, yy);
      ctx.stroke();
    });
    ctx.fillStyle = '#f7fcff';
    ell(ctx, -11, -14.5, 6, 2);
    ctx.fill();
    ctx.strokeStyle = '#6d472b';
    ctx.beginPath();
    ctx.moveTo(-12, -11);
    ctx.lineTo(11, 5);
    ctx.moveTo(-4, -14);
    ctx.lineTo(-4, 8);
    ctx.moveTo(4, -14);
    ctx.lineTo(4, 8);
    ctx.stroke();
    // 搪瓷杯
    ctx.fillStyle = '#fff8ea';
    ctx.strokeStyle = '#2f5d73';
    ctx.lineWidth = 1.2;
    rr(ctx, -6, -24, 10, 10, 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(5, -19, 3, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-2, -28);
    ctx.quadraticCurveTo(3, -33, -1, -38 - Math.sin(t * 3) * 2);
    ctx.stroke();
    ctx.restore();

    // 灰烬炭床
    ctx.fillStyle = '#2c2624';
    ell(ctx, 0, 2, 31, 17);
    ctx.fill();
    for (let i = 0; i < 10; i++) {
      const a = i * 0.63;
      ctx.fillStyle = i % 2 ? '#e85424' : '#ff9c38';
      ctx.globalAlpha = 0.45 + 0.4 * Math.sin(t * 6 + i * 1.7);
      ell(ctx, Math.cos(a) * 19, Math.sin(a) * 10 + 2, 3.2, 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 交叉木柴
    const log = (x1, y1, x2, y2) => {
      ctx.strokeStyle = '#5b3822';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.strokeStyle = '#8e5a34';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x1, y1 - 1);
      ctx.lineTo(x2, y2 - 1);
      ctx.stroke();
      ctx.fillStyle = '#d8aa74';
      ell(ctx, x2, y2, 3.5, 4);
      ctx.fill();
    };
    log(-20, -5, 18, 8);
    log(19, -6, -18, 9);

    // 后排火焰（在吊壶后面）
    const litBoost = 1 + game.totalLitCount * 0.05;
    flameShape(ctx, -6, 0, 18, 42 * litBoost, Math.sin(t * 11) * 4);
    ctx.fillStyle = lg(ctx, 0, -42, 0, 0, [[0, '#e8641c'], [0.5, '#f7952b'], [1, '#d94a18']]);
    ctx.fill();
    flameShape(ctx, 6, 1, 14, 34 * litBoost, Math.cos(t * 13) * 4);
    ctx.fillStyle = '#ffbc45';
    ctx.fill();

    // 外圈紧密叠压的雪顶卵石环（后半圈先画，前半圈压住内侧，形成石墙厚度）
    const stoneOrder = [];
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * W.TAU - Math.PI / 2;
      stoneOrder.push({ a, x: Math.cos(a) * 38, y: Math.sin(a) * 23 + 4 });
    }
    stoneOrder.sort((p1, p2) => p1.y - p2.y);
    for (const st of stoneOrder) {
      ctx.fillStyle = lg(ctx, st.x - 10, st.y - 9, st.x + 10, st.y + 8, [[0, '#b5ccd9'], [0.55, '#839eb0'], [1, '#557488']]);
      ctx.strokeStyle = 'rgba(25, 52, 72, 0.65)';
      ctx.lineWidth = 1.2;
      ell(ctx, st.x, st.y, 12.5, 8.4, st.a * 0.25);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(232, 247, 255, 0.5)';
      ell(ctx, st.x - 3, st.y - 3, 6.5, 3.2, st.a * 0.25);
      ctx.fill();
      if (st.y < 6) {
        ctx.fillStyle = '#f7fdff';
        ell(ctx, st.x - 0.5, st.y - 5, 9, 3.2, st.a * 0.2);
        ctx.fill();
      }
    }

    // 铁三脚架与吊挂铜壶
    ctx.strokeStyle = '#28323c';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-31, 8);
    ctx.lineTo(0, -68);
    ctx.lineTo(31, 8);
    ctx.moveTo(-2, -68);
    ctx.lineTo(5, 5);
    ctx.stroke();
    // 链条
    ctx.strokeStyle = '#495662';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(0, -68);
    ctx.lineTo(0, -46);
    ctx.stroke();
    ctx.setLineDash([]);

    // 铜壶
    ctx.save();
    ctx.translate(0, -34);
    ctx.strokeStyle = '#3c2c22';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -6, 9, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = lg(ctx, -11, 0, 11, 0, [[0, '#e39a54'], [0.45, '#c67432'], [1, '#7f431c']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-8, -5);
    ctx.bezierCurveTo(-14, 2, -11, 12, 0, 12);
    ctx.bezierCurveTo(11, 12, 14, 2, 8, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 壶嘴
    ctx.fillStyle = '#b86a2c';
    poly(ctx, [[-9, 0], [-16, -6], [-13, -9], [-6, -3]]);
    ctx.fill();
    ctx.stroke();
    // 壶盖
    ctx.fillStyle = '#6d3b1b';
    ell(ctx, 0, -5, 8.5, 3);
    ctx.fill();
    ell(ctx, 0, -7, 2, 1.8);
    ctx.fill();
    // 高光
    ctx.strokeStyle = 'rgba(255, 228, 175, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-1, 4, 8, Math.PI * 0.75, Math.PI * 1.05);
    ctx.stroke();
    ctx.restore();

    // 壶嘴蒸汽
    ctx.strokeStyle = 'rgba(245, 252, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let s = 0; s < 2; s++) {
      const off = s * 4;
      ctx.globalAlpha = 0.35 + 0.2 * Math.sin(t * 3 + s);
      ctx.beginPath();
      ctx.moveTo(-15, -44 + off);
      ctx.bezierCurveTo(-22, -54 + off, -10, -62 + off, -17, -72 + off - ((t * 8) % 6));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 前沿小火舌
    flameShape(ctx, -10, 4, 7, 20 + Math.sin(t * 15) * 3, Math.sin(t * 9) * 2);
    ctx.fillStyle = '#ffcf5c';
    ctx.fill();
    flameShape(ctx, 11, 4, 7, 18 + Math.cos(t * 14) * 3, Math.cos(t * 10) * 2);
    ctx.fillStyle = '#ffe58a';
    ctx.fill();

    ctx.restore();
    this.queueGlow(0, -18, 185, 'flame', 0.72 + Math.sin(t * 8) * 0.05);
  };

  // ==================== 3/4 立体小木屋 ====================

  P.drawCabin = function (game, cab) {
    const ctx = this.ctx;
    const t = this.time;
    const litWarm = game.totalLitCount > 0 || game.state === 'title' || game.litActiveCount() > 0;

    ctx.save();
    ctx.translate(cab.x, cab.y);

    // 窗前投在雪地上的暖光梯形
    ctx.save();
    const spill = ctx.createLinearGradient(0, 16, 0, 66);
    spill.addColorStop(0, `rgba(255, 193, 96, ${litWarm ? 0.32 : 0.12})`);
    spill.addColorStop(1, 'rgba(255, 193, 96, 0)');
    ctx.fillStyle = spill;
    poly(ctx, [[-34, 18], [-10, 18], [2, 66], [-48, 66]]);
    ctx.fill();
    ctx.restore();

    // 地面雪台与投影
    ctx.fillStyle = 'rgba(12, 38, 58, 0.28)';
    ell(ctx, 6, 24, 74, 24);
    ctx.fill();
    ctx.fillStyle = '#e3f3fa';
    ell(ctx, -2, 20, 70, 22);
    ctx.fill();
    ctx.fillStyle = '#f8fdff';
    ell(ctx, -4, 17, 65, 19);
    ctx.fill();

    // 屋后小灌木（融入木柴棚碰撞区，不摆无碰撞的悬空栅栏）
    ctx.fillStyle = '#2e6552';
    ell(ctx, -49, 8, 8, 6);
    ctx.fill();
    ctx.fillStyle = '#f7fcff';
    ell(ctx, -50, 5, 7, 3);
    ctx.fill();

    // 木柴堆（左前侧，带雪顶小棚）
    ctx.save();
    ctx.translate(-60, 20);
    ctx.fillStyle = '#4e3220';
    rr(ctx, -13, -14, 24, 20, 2);
    ctx.fill();
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const lx = -8 + col * 7 + (row % 2) * 2;
        const ly = 2 - row * 5.5;
        ctx.fillStyle = '#c99863';
        ell(ctx, lx, ly, 3, 2.8);
        ctx.fill();
        ctx.fillStyle = '#8a5b35';
        ell(ctx, lx, ly, 1.4, 1.2);
        ctx.fill();
      }
    }
    ctx.fillStyle = '#5d3d28';
    poly(ctx, [[-17, -13], [0, -23], [16, -13]]);
    ctx.fill();
    ctx.fillStyle = '#f7fcff';
    poly(ctx, [[-19, -14], [0, -25], [18, -14], [14, -12], [0, -20], [-15, -12]]);
    ctx.fill();
    ctx.restore();

    // 石砌地基
    ctx.fillStyle = '#596f7e';
    rr(ctx, -43, 14, 67, 9, 3);
    ctx.fill();
    ctx.strokeStyle = '#3c515e';
    ctx.lineWidth = 1;
    for (let fx = -36; fx < 22; fx += 12) {
      ctx.strokeRect(fx, 15, 11, 6.5);
    }

    // 右侧墙（3D 侧墙）
    ctx.fillStyle = '#5c3b26';
    poly(ctx, [[22, -26], [50, -38], [50, 10], [22, 22]]);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    // 侧墙原木水平线
    ctx.strokeStyle = 'rgba(42, 25, 16, 0.55)';
    ctx.lineWidth = 1.1;
    for (let i = 1; i < 7; i++) {
      const y = -26 + i * 6.6;
      ctx.beginPath();
      ctx.moveTo(22, y);
      ctx.lineTo(50, y - 11.5);
      ctx.stroke();
    }
    // 侧墙小暖窗
    ctx.fillStyle = '#ffd479';
    poly(ctx, [[30, -13], [41, -17], [41, -4], [30, 0]]);
    ctx.fill();
    ctx.strokeStyle = '#3b2619';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 正立面木墙（一根根圆木 + 木缝 + 角端年轮）
    ctx.fillStyle = lg(ctx, -42, 0, 22, 0, [[0, '#9a6a45'], [0.6, '#845637'], [1, '#6f472e']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.fillRect(-42, -26, 64, 42);
    ctx.strokeRect(-42, -26, 64, 42);
    for (let y = -21; y < 16; y += 6.5) {
      ctx.strokeStyle = 'rgba(58, 33, 20, 0.6)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-42, y);
      ctx.lineTo(22, y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(214, 163, 112, 0.3)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-41, y + 1.6);
      ctx.lineTo(21, y + 1.6);
      ctx.stroke();
    }
    // 交错原木端头
    for (let i = 0; i < 7; i++) {
      const ly = -23 + i * 6.5;
      const ext = i % 2 === 0 ? 3.5 : 0.5;
      [-43 - ext, 22 - 4 + ext].forEach((lx) => {
        ctx.fillStyle = '#b98658';
        ctx.strokeStyle = '#4d2f1d';
        ctx.lineWidth = 1;
        rr(ctx, lx, ly - 2.4, 6, 5, 2.4);
        ctx.fill();
        ctx.stroke();
      });
    }

    // 正面山墙三角木板
    ctx.fillStyle = '#7d5235';
    poly(ctx, [[-45, -26], [-10, -75], [25, -26]]);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(52, 30, 19, 0.45)';
    ctx.lineWidth = 1;
    [-32, -24, -16, -8, 0, 8, 16].forEach((px) => {
      const half = Math.max(0, 1 - Math.abs(px + 10) / 35);
      ctx.beginPath();
      ctx.moveTo(px, -26);
      ctx.lineTo(px, -28 - half * 38);
      ctx.stroke();
    });
    // 阁楼圆窗
    ctx.fillStyle = '#ffd06e';
    ell(ctx, -10, -44, 5.5, 5.5);
    ctx.fill();
    ctx.strokeStyle = '#3b2518';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-15.5, -44);
    ctx.lineTo(-4.5, -44);
    ctx.moveTo(-10, -49.5);
    ctx.lineTo(-10, -38.5);
    ctx.stroke();

    // 右坡屋顶雪层（3D 斜面）
    ctx.fillStyle = lg(ctx, -10, -90, 56, -26, [[0, '#eef9fd'], [1, '#bcdbe8']]);
    poly(ctx, [[-10, -78], [18, -88], [60, -39], [28, -26]]);
    ctx.fill();
    ctx.strokeStyle = '#7faec2';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 石砌烟囱（砖缝细节）
    ctx.fillStyle = lg(ctx, 30, 0, 46, 0, [[0, '#7d8c96'], [1, '#4e5d68']]);
    poly(ctx, [[32, -62], [46, -66], [46, -91], [32, -87]]);
    ctx.fill();
    ctx.strokeStyle = INK_COOL;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40, 52, 62, 0.65)';
    ctx.lineWidth = 0.9;
    for (let by = -82; by < -64; by += 5) {
      ctx.beginPath();
      ctx.moveTo(32, by);
      ctx.lineTo(46, by - 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#f6fcff';
    poly(ctx, [[30, -87], [48, -92], [47, -95], [31, -90]]);
    ctx.fill();

    // 正坡厚雪屋顶（多层雪枕 + 姜饼雕花檐口 + 冰凌）
    ctx.fillStyle = '#c6e4ef';
    poly(ctx, [[-54, -22], [-10, -81], [34, -22], [27, -17], [-10, -70], [-47, -17]]);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-57, -25);
    ctx.quadraticCurveTo(-32, -58, -12, -85);
    ctx.quadraticCurveTo(-6, -89, -1, -82);
    ctx.quadraticCurveTo(20, -58, 37, -25);
    ctx.quadraticCurveTo(28, -22, 20, -27);
    ctx.quadraticCurveTo(12, -24, 3, -30);
    ctx.quadraticCurveTo(-6, -26, -14, -31);
    ctx.quadraticCurveTo(-24, -24, -32, -29);
    ctx.quadraticCurveTo(-43, -22, -57, -25);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 170, 192, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 冰凌排
    const icicles = [[-48, -22, 9], [-39, -25, 6], [-30, -25, 11], [-19, -28, 7], [-5, -28, 12], [8, -26, 7], [21, -24, 9], [30, -22, 6]];
    for (const [ix, iy, len] of icicles) {
      ctx.fillStyle = lg(ctx, ix, iy, ix + 4, iy, [[0, '#f4fdff'], [1, '#9fd6ea']]);
      poly(ctx, [[ix - 2.2, iy - 1], [ix + 2.2, iy - 1], [ix + 0.3, iy + len]]);
      ctx.fill();
    }

    // 花环挂在山墙下方
    pineWreath(ctx, -10, -30, 5.5);

    // 四格暖光木窗 + 窗台花箱
    ctx.fillStyle = '#3b2618';
    rr(ctx, -33, -20, 24, 24, 3);
    ctx.fill();
    const winGrad = ctx.createRadialGradient(-21, -8, 1, -21, -8, 15);
    winGrad.addColorStop(0, '#fff4c9');
    winGrad.addColorStop(0.5, '#ffcf6a');
    winGrad.addColorStop(1, '#e7922d');
    ctx.fillStyle = litWarm ? winGrad : '#c89a58';
    rr(ctx, -30, -17, 18, 18, 2);
    ctx.fill();
    // 窗帘小三角
    ctx.fillStyle = 'rgba(255, 248, 226, 0.7)';
    poly(ctx, [[-30, -17], [-23, -17], [-30, -10]]);
    ctx.fill();
    poly(ctx, [[-12, -17], [-19, -17], [-12, -10]]);
    ctx.fill();
    ctx.strokeStyle = '#4c301d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-21, -17);
    ctx.lineTo(-21, 1);
    ctx.moveTo(-30, -8);
    ctx.lineTo(-12, -8);
    ctx.stroke();
    // 窗台花箱与松枝
    ctx.fillStyle = '#6c4329';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.1;
    rr(ctx, -34, 2, 26, 7, 2);
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 ? '#35715a' : '#4a8a6b';
      ell(ctx, -30 + i * 5, 1, 3.5, 2.4);
      ctx.fill();
    }
    ctx.fillStyle = '#d94f36';
    ell(ctx, -21, 1, 2.2, 1.6);
    ctx.fill();

    // 木门 + 铜环把手 + 木台阶
    ctx.fillStyle = '#4a2f1f';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 16);
    ctx.lineTo(0, -9);
    ctx.arc(8, -9, 8, Math.PI, 0);
    ctx.lineTo(16, 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#6d4932';
    ctx.lineWidth = 1;
    [4, 8, 12].forEach((px) => {
      ctx.beginPath();
      ctx.moveTo(px, -10);
      ctx.lineTo(px, 16);
      ctx.stroke();
    });
    ctx.fillStyle = '#e8b45a';
    ell(ctx, 12.5, 4, 1.5, 1.5);
    ctx.fill();
    ctx.fillStyle = '#7c5538';
    rr(ctx, -2, 16, 20, 5, 2);
    ctx.fill();
    ctx.fillStyle = '#f5fcff';
    ell(ctx, 8, 16, 9, 2);
    ctx.fill();

    // 门旁路灯柱
    ctx.strokeStyle = '#2e2420';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(43, 20);
    ctx.lineTo(43, -16);
    ctx.quadraticCurveTo(43, -22, 37, -21);
    ctx.stroke();
    ctx.fillStyle = '#3b2c23';
    poly(ctx, [[33, -19], [41, -19], [39.5, -22], [34.5, -22]]);
    ctx.fill();
    ctx.fillStyle = '#ffe597';
    rr(ctx, 33.5, -18.5, 7, 9, 1.5);
    ctx.fill();
    ctx.fillStyle = '#3b2c23';
    ctx.fillRect(32.5, -10, 9, 2);
    this.queueGlow(cab.x + 37, cab.y - 14, 58, 'amber', 0.85);
    this.queueGlow(cab.x - 21, cab.y - 8, 74, 'amber', litWarm ? 0.75 : 0.4);

    ctx.restore();
  };

  // ==================== 古灯塔（石砌塔基 + 六角玻璃灯室 + 铜绿攒尖顶） ====================

  P.drawBeacon = function (game, b) {
    const ctx = this.ctx;
    const t = this.time + b.flamePhase;

    ctx.save();
    ctx.translate(b.x, b.y);

    // 地面法阵
    if (b.active) {
      ctx.save();
      ctx.strokeStyle = b.lit ? 'rgba(255, 190, 85, 0.42)' : 'rgba(24, 74, 104, 0.4)';
      ctx.lineWidth = 4;
      ell(ctx, 0, 2, 74, 56, 0);
      ctx.stroke();
      if (!b.lit) {
        const ratio = b.progress / b.need;
        if (ratio > 0) {
          ctx.strokeStyle = '#ffbe55';
          ctx.lineWidth = 6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.ellipse(0, 2, 74, 56, 0, -Math.PI / 2, -Math.PI / 2 + W.TAU * ratio);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255, 238, 196, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 9]);
        ctx.lineDashOffset = t * 12;
        ell(ctx, 0, 2, 84, 64, 0);
        ctx.stroke();
      } else {
        ctx.save();
        ctx.scale(1, 0.78);
        ctx.rotate(t * 0.4);
        ctx.strokeStyle = 'rgba(255, 216, 128, 0.65)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 14]);
        ell(ctx, 0, 0, 96, 96, 0);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // 底部投影与三级石阶圆台
    ctx.fillStyle = 'rgba(10, 32, 52, 0.3)';
    ell(ctx, 4, 18, 44, 19);
    ctx.fill();
    cyl(ctx, 0, 14, 40, 17, 8, b.active ? '#9cb4c4' : '#7e96a7', b.active ? '#6d8799' : '#5b7282', INK_COOL);
    cyl(ctx, 0, 6, 32, 13, 9, b.active ? '#b4cad7' : '#92aab9', b.active ? '#829cad' : '#6a8394', INK_COOL);
    // 石缝刻线与嵌雪
    ctx.strokeStyle = 'rgba(30, 52, 68, 0.4)';
    ctx.lineWidth = 1;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 12, 7);
      ctx.lineTo(i * 12 + 1, 13);
      ctx.stroke();
    }
    ctx.fillStyle = '#f4fcff';
    ell(ctx, -24, -1, 9, 3.5);
    ctx.fill();
    ell(ctx, 25, 0, 8, 3);
    ctx.fill();

    // 塔身石柱（带凹槽与铜箍）
    const colGrad = lg(ctx, -17, 0, 17, 0, [[0, '#a9c0ce'], [0.4, '#7f9aac'], [1, '#4f6b80']]);
    ctx.fillStyle = b.active ? colGrad : '#5b7588';
    ctx.strokeStyle = INK_COOL;
    ctx.lineWidth = 1.5;
    poly(ctx, [[-17, -3], [-12, -58], [12, -58], [17, -3]]);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(38, 64, 82, 0.42)';
    ctx.lineWidth = 1.3;
    [-7, 0, 7].forEach((fx) => {
      ctx.beginPath();
      ctx.moveTo(fx, -7);
      ctx.lineTo(fx * 0.75, -54);
      ctx.stroke();
    });
    // 铜箍环
    [-8, -50].forEach((by) => {
      ctx.fillStyle = lg(ctx, -15, 0, 15, 0, [[0, '#d9ad5b'], [0.5, '#9e7532'], [1, '#6d4d20']]);
      ctx.fillRect(-15, by - 2.5, 30, 5);
    });

    // 灯室托座铁艺卷草托臂
    ctx.strokeStyle = '#33261e';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    [-1, 1].forEach((s) => {
      ctx.beginPath();
      ctx.moveTo(s * 10, -54);
      ctx.quadraticCurveTo(s * 26, -56, s * 22, -68);
      ctx.stroke();
    });
    ctx.fillStyle = '#3c2c22';
    rr(ctx, -25, -65, 50, 7, 3);
    ctx.fill();

    // 灯室内部内容（先画暗色内壁，再裁剪画火焰/灵核）
    const chamber = () => {
      poly(ctx, [[-21, -101], [-13, -109], [13, -109], [21, -101], [19, -63], [12, -58], [-12, -58], [-19, -63]]);
    };
    ctx.save();
    chamber();
    ctx.fillStyle = b.lit ? '#4a2b16' : b.active ? '#17364c' : '#263d4f';
    ctx.fill();

    if (b.lit) {
      const glowIn = ctx.createRadialGradient(0, -74, 2, 0, -74, 26);
      glowIn.addColorStop(0, 'rgba(255, 235, 170, 0.95)');
      glowIn.addColorStop(1, 'rgba(255, 150, 40, 0)');
      ctx.fillStyle = glowIn;
      ctx.fillRect(-24, -112, 48, 58);
      flameShape(ctx, -5, -62, 9, 26 + Math.sin(t * 12) * 3, Math.sin(t * 9) * 2);
      ctx.fillStyle = '#f57e26';
      ctx.fill();
      flameShape(ctx, 5, -62, 9, 24 + Math.cos(t * 13) * 3, Math.cos(t * 8) * 2);
      ctx.fillStyle = '#ffab38';
      ctx.fill();
      flameShape(ctx, 0, -62, 7, 20 + Math.sin(t * 16) * 2, 0);
      ctx.fillStyle = '#fff3bf';
      ctx.fill();
    } else {
      const ratio = b.active ? b.progress / b.need : 0;
      const coreColor = ratio > 0.02 ? '#ffcf70' : '#7cdcf5';
      const bob = Math.sin(t * 3) * 2;
      ctx.fillStyle = coreColor;
      ctx.save();
      ctx.translate(0, -82 + bob);
      ctx.rotate(t * 0.8);
      star4(ctx, 0, 0, 7 + ratio * 5, 0.48);
      ctx.fill();
      ctx.restore();
    }

    // 玻璃色罩（半透明叠色让内部内容透出来）
    ctx.fillStyle = b.lit
      ? lg(ctx, -20, 0, 20, 0, [[0, 'rgba(255, 210, 120, 0.14)'], [0.5, 'rgba(255, 240, 190, 0.03)'], [1, 'rgba(255, 170, 60, 0.18)']])
      : 'rgba(110, 205, 235, 0.16)';
    ctx.fillRect(-24, -112, 48, 60);

    // 玻璃高光斜纹（在裁剪内）
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    poly(ctx, [[-16, -108], [-10, -108], [-18, -60], [-19, -62]]);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    poly(ctx, [[-8, -108], [-5, -108], [-12, -60], [-14, -60]]);
    ctx.fill();
    ctx.restore();

    // 灯室外框铜柱与顶底铜盖
    ctx.strokeStyle = '#3b2b20';
    ctx.lineWidth = 1.8;
    ctx.fillStyle = 'none';
    chamber();
    ctx.stroke();
    ctx.lineWidth = 2.2;
    [-10, 10].forEach((mx) => {
      ctx.beginPath();
      ctx.moveTo(mx * 1.3, -108);
      ctx.lineTo(mx * 1.15, -59);
      ctx.stroke();
    });
    ctx.fillStyle = lg(ctx, -22, 0, 22, 0, [[0, '#b48b45'], [0.5, '#6f5228'], [1, '#46331c']]);
    poly(ctx, [[-22, -101], [-13, -111], [13, -111], [22, -101], [19, -100], [12, -107], [-12, -107], [-19, -100]]);
    ctx.fill();
    ctx.fillRect(-23, -60, 46, 4);

    // 四角小铜铃（随风轻摆）
    [-28, -17, 17, 28].forEach((bx, i) => {
      ctx.save();
      ctx.translate(bx, -103);
      ctx.rotate(Math.sin(t * 2.4 + i) * 0.2);
      ctx.fillStyle = '#d6ab57';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(0, 3, 2.8, Math.PI, 0);
      ctx.lineTo(3.2, 6);
      ctx.lineTo(-3.2, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });

    // 铜绿攒尖顶（曲坡顶 + 铜棱 + 厚雪被）
    const roofGrad = lg(ctx, -32, -132, 32, -102, [[0, '#76b8a6'], [0.4, '#4b8e82'], [1, '#295b59']]);
    ctx.fillStyle = roofGrad;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-34, -103);
    ctx.quadraticCurveTo(-16, -108, 0, -126);
    ctx.quadraticCurveTo(16, -108, 34, -103);
    ctx.quadraticCurveTo(0, -97, -34, -103);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(214, 240, 225, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -124);
    ctx.lineTo(-18, -102);
    ctx.moveTo(0, -124);
    ctx.lineTo(18, -102);
    ctx.stroke();

    // 屋顶厚雪与冰凌
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-35, -104);
    ctx.quadraticCurveTo(-17, -110, -1, -130);
    ctx.quadraticCurveTo(5, -131, 9, -124);
    ctx.quadraticCurveTo(16, -115, 21, -109);
    ctx.quadraticCurveTo(11, -108, 5, -111);
    ctx.quadraticCurveTo(-3, -106, -11, -111);
    ctx.quadraticCurveTo(-22, -104, -35, -104);
    ctx.fill();
    [[-25, -104, 7], [-14, -102, 10], [15, -102, 8], [27, -104, 6]].forEach(([ix, iy, l]) => {
      ctx.fillStyle = '#e6f9ff';
      poly(ctx, [[ix - 1.8, iy], [ix + 1.8, iy], [ix, iy + l]]);
      ctx.fill();
    });

    // 黄铜塔刹与星芒
    ctx.fillStyle = '#d8ac52';
    ctx.fillRect(-2, -138, 4, 10);
    ell(ctx, 0, -138, 4.2, 3);
    ctx.fill();
    ctx.fillStyle = '#ffd97a';
    star4(ctx, 0, -144, 6.5, 0.42);
    ctx.fill();

    // 光效
    if (b.lit) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const beam = ctx.createLinearGradient(0, -108, 0, -660);
      beam.addColorStop(0, `rgba(255, 200, 108, ${0.22 + b.pulseGlow * 0.2})`);
      beam.addColorStop(0.45, 'rgba(255, 188, 98, 0.065)');
      beam.addColorStop(1, 'rgba(255, 180, 90, 0)');
      ctx.fillStyle = beam;
      poly(ctx, [[-20, -108], [20, -108], [66, -660], [-66, -660]]);
      ctx.fill();
      // 光柱里上升的确定性火星点
      for (let i = 0; i < 10; i++) {
        const u = (t * 0.24 + i * 0.103) % 1;
        const sy = -112 - u * 300;
        const sx = Math.sin(i * 12.7 + t) * (10 + u * 26);
        ctx.fillStyle = `rgba(255, 218, 130, ${(1 - u) * 0.7})`;
        ell(ctx, sx, sy, 2.2 * (1 - u * 0.5), 2.2);
        ctx.fill();
      }
      ctx.restore();
      this.queueGlow(b.x, b.y - 76, 220 + b.pulseGlow * 90, 'flame', 0.85);
    } else {
      const ratio = b.active ? b.progress / b.need : 0;
      this.queueGlow(b.x, b.y - 82, 52 + ratio * 85, ratio > 0.05 ? 'amber' : 'cyan', 0.55 + ratio * 0.35);
    }

    // 未点亮的进度吊牌
    if (b.active && !b.lit) {
      const py = -168 + Math.sin(t * 2.4) * 2;
      ctx.fillStyle = 'rgba(255, 200, 110, 0.35)';
      rr(ctx, -39, py - 16, 80, 31, 11);
      ctx.fill();
      ctx.fillStyle = 'rgba(13, 32, 54, 0.93)';
      ctx.strokeStyle = '#ffcb72';
      ctx.lineWidth = 1.6;
      rr(ctx, -40, py - 17, 80, 31, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffcf70';
      star4(ctx, -22, py - 1.5, 6, 0.42);
      ctx.fill();
      ctx.fillStyle = '#fff6e5';
      ctx.font = '700 14px "Cascadia Mono", "Consolas", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${b.progress}/${b.need}`, -11, py);
    }

    ctx.restore();
  };

  // ==================== 灯串彩旗与冰晶 ====================

  P.drawGarlands = function (game) {
    const ctx = this.ctx;
    const t = this.time;
    for (const p of game.world.poles || []) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = 'rgba(15, 40, 60, 0.25)';
      ell(ctx, 3, 5, 11, 5);
      ctx.fill();
      ctx.fillStyle = '#f2fbff';
      ell(ctx, 0, 2, 9, 4);
      ctx.fill();
      ctx.fillStyle = lg(ctx, -3, 0, 3, 0, [[0, '#6b4a33'], [1, '#3d291c']]);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.fillRect(-3, -88, 6, 90);
      ctx.strokeRect(-3, -88, 6, 90);
      ctx.fillStyle = '#c99d52';
      ctx.fillRect(-3.5, -74, 7, 2.5);
      ctx.fillStyle = '#f5fcff';
      ell(ctx, 0, -89, 6.5, 3);
      ctx.fill();
      ctx.restore();
    }

    const flagColors = ['#e8912b', '#f4ecdd', '#7fb58f', '#d94f36'];
    for (const g of game.world.garlands) {
      const mx = (g.x1 + g.x2) / 2;
      const my = (g.y1 + g.y2) / 2 + 26;
      const tx0 = g.x1, ty0 = g.y1 - 84, tx2 = g.x2, ty2 = g.y2 - 84, ty1 = my - 58;

      ctx.save();
      ctx.strokeStyle = 'rgba(28, 40, 48, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(tx0, ty0);
      ctx.quadraticCurveTo(mx, ty1, tx2, ty2);
      ctx.stroke();

      // 毛毡三角彩旗
      for (let i = 1; i < 14; i++) {
        const u = i / 14;
        const bx = (1 - u) * (1 - u) * tx0 + 2 * (1 - u) * u * mx + u * u * tx2;
        const by = (1 - u) * (1 - u) * ty0 + 2 * (1 - u) * u * ty1 + u * u * ty2;
        const sway = Math.sin(t * 2.2 + g.phase + i * 0.5) * 2.2;
        ctx.fillStyle = flagColors[(i + Math.floor(g.phase)) % flagColors.length];
        poly(ctx, [[bx - 4, by], [bx + 4, by], [bx + sway, by + 9]]);
        ctx.fill();
      }

      // 玻璃灯泡（带金属灯头与内芯高光）
      for (let i = 1; i < 10; i++) {
        const u = i / 10;
        const bx = (1 - u) * (1 - u) * tx0 + 2 * (1 - u) * u * mx + u * u * tx2;
        const byTop = (1 - u) * (1 - u) * ty0 + 2 * (1 - u) * u * ty1 + u * u * ty2;
        const sway = Math.sin(t * 1.8 + g.phase + i * 0.4) * 1.4;
        const x = bx + sway;
        const y = byTop + 7;
        ctx.fillStyle = '#2d2a27';
        ctx.fillRect(x - 1.8, byTop + 1, 3.6, 3);
        const cols = ['#ffcf70', '#ff9f43', '#b8f5cf', '#fff0c8'];
        const col = cols[(i + Math.floor(g.phase)) % cols.length];
        ctx.fillStyle = col;
        ell(ctx, x, y, 3.2, 3.8);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ell(ctx, x - 1, y - 1.2, 1, 1.3);
        ctx.fill();
        this.queueGlow(x, y, 24, i % 3 === 0 ? 'sage' : 'amber', 0.58 + Math.sin(t * 3 + i) * 0.1);
      }
      ctx.restore();
    }
  };

  P.drawCrystal = function (c) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.fillStyle = 'rgba(14, 46, 72, 0.24)';
    ell(ctx, 0, 8, 28, 12);
    ctx.fill();
    ctx.fillStyle = '#eefaff';
    ell(ctx, 0, 5, 24, 9);
    ctx.fill();

    if (c.charges <= 0) {
      ctx.fillStyle = '#9ad6e8';
      poly(ctx, [[-12, 4], [-8, -3], [-3, 4]]);
      ctx.fill();
      poly(ctx, [[4, 5], [9, -2], [13, 5]]);
      ctx.fill();
      ctx.restore();
      return;
    }

    const pulse = Math.sin(this.time * 3 + c.phase) * 1.6;
    const shards = [
      { x: -11, h: 34, w: 8, tilt: -0.32 },
      { x: 10, h: 32, w: 8, tilt: 0.36 },
      { x: -3, h: 25, w: 6.5, tilt: -0.1 },
      { x: 2, h: 47, w: 10.5, tilt: 0.06 }
    ];
    // 按 charges 取预组合晶簇，主晶柱在前
    const sets = [
      [shards[3]],
      [shards[3], shards[0]],
      [shards[3], shards[0], shards[1]],
      [shards[0], shards[1], shards[2], shards[3]]
    ];
    const list = sets[Math.max(0, Math.min(3, c.charges - 1))];
    const sorted = list.slice().sort((a, b) => b.h - a.h);
    sorted.forEach((s, idx) => {
      const h = s.h + pulse * (s === shards[3] ? 1 : 0.5);
      const w = s.w;
      ctx.save();
      ctx.translate(s.x, 5);
      ctx.rotate(s.tilt);
      // 内部暖琥珀芯
      ctx.fillStyle = 'rgba(255, 190, 85, 0.75)';
      poly(ctx, [[-w * 0.28, -4], [-w * 0.12, -h * 0.62], [w * 0.25, -4]]);
      ctx.fill();
      // 冰晶半透明左中右三面
      ctx.fillStyle = 'rgba(186, 242, 255, 0.88)';
      poly(ctx, [[-w, 0], [-w * 0.62, -h * 0.66], [0, -h], [-w * 0.18, 0]]);
      ctx.fill();
      ctx.fillStyle = 'rgba(107, 207, 235, 0.86)';
      poly(ctx, [[-w * 0.18, 0], [0, -h], [w * 0.62, -h * 0.62], [w * 0.55, 0]]);
      ctx.fill();
      ctx.fillStyle = 'rgba(53, 145, 186, 0.88)';
      poly(ctx, [[w * 0.55, 0], [w * 0.62, -h * 0.62], [w, 0]]);
      ctx.fill();
      // 折光白棱与轮廓
      ctx.strokeStyle = c.hitFlash > 0 ? '#ffe49c' : '#f0fdff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-w * 0.6, -h * 0.62);
      ctx.lineTo(0, -h + 1);
      ctx.lineTo(w * 0.6, -h * 0.62);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(36, 112, 150, 0.8)';
      ctx.lineWidth = 1.1;
      poly(ctx, [[-w, 0], [-w * 0.62, -h * 0.66], [0, -h], [w * 0.62, -h * 0.62], [w, 0]]);
      ctx.stroke();
      ctx.restore();
    });

    // 顶部星芒闪光
    const glint = (Math.sin(this.time * 2.5 + c.phase * 3) + 1) * 0.5;
    ctx.globalAlpha = 0.4 + glint * 0.6;
    ctx.fillStyle = '#ffffff';
    star4(ctx, 4, -46, 4 + glint * 3, 0.3);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
    this.queueGlow(c.x, c.y - 18, 56, c.hitFlash > 0 ? 'gold' : 'cyan', 0.5);
  };
})();


// ============================================================================
// 角色与敌人精细分层模型（直立 2.5D，带材质渐变、描边、表情与关节动作）
// ============================================================================
(function () {
  'use strict';

  const W = window.Winter;
  const P = W.Renderer.prototype;
  const INK = 'rgba(45, 29, 20, 0.88)';
  const INK_ICE = 'rgba(16, 42, 64, 0.8)';

  function rr(ctx, x, y, w, h, r) {
    const q = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + q, y);
    ctx.arcTo(x + w, y, x + w, y + h, q);
    ctx.arcTo(x + w, y + h, x, y + h, q);
    ctx.arcTo(x, y + h, x, y, q);
    ctx.arcTo(x, y, x + w, y, q);
    ctx.closePath();
  }

  function ell(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, W.TAU);
  }

  function poly(ctx, pts) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
  }

  function lg(ctx, x0, y0, x1, y1, stops) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }

  function rg(ctx, x, y, r, stops) {
    const g = ctx.createRadialGradient(x, y, 0.1, x, y, Math.max(0.5, r));
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }

  function flameShape(ctx, x, baseY, w, h, flick) {
    ctx.beginPath();
    ctx.moveTo(x - w, baseY);
    ctx.bezierCurveTo(x - w * 1.1, baseY - h * 0.42, x - w * 0.3 + flick * 0.4, baseY - h * 0.72, x + flick, baseY - h);
    ctx.bezierCurveTo(x + w * 0.4 + flick * 0.3, baseY - h * 0.66, x + w * 1.1, baseY - h * 0.4, x + w, baseY);
    ctx.quadraticCurveTo(x, baseY + w * 0.3, x - w, baseY);
    ctx.closePath();
  }

  function star4(ctx, x, y, r, inner) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * W.TAU - Math.PI / 2;
      const rad = i % 2 === 0 ? r : r * (inner || 0.4);
      if (i === 0) ctx.moveTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
      else ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    ctx.closePath();
  }

  // 水晶尖柱（三面分色）
  function crystalSpike(ctx, x, y, len, wid, angle, colA, colB, colC) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle || 0);
    ctx.fillStyle = colA;
    poly(ctx, [[-wid, 0], [-wid * 0.45, -len * 0.68], [0, -len], [0, 0]]);
    ctx.fill();
    ctx.fillStyle = colB;
    poly(ctx, [[0, 0], [0, -len], [wid * 0.5, -len * 0.65], [wid, 0]]);
    ctx.fill();
    ctx.fillStyle = colC || 'rgba(255,255,255,0.75)';
    poly(ctx, [[-wid * 0.4, -len * 0.64], [0, -len + 1.5], [-wid * 0.08, -len * 0.2]]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(25, 74, 104, 0.75)';
    ctx.lineWidth = 1.2;
    poly(ctx, [[-wid, 0], [-wid * 0.45, -len * 0.68], [0, -len], [wid * 0.5, -len * 0.65], [wid, 0]]);
    ctx.stroke();
    ctx.restore();
  }

  // 黄铜玻璃提灯模型（局部坐标：挂点在原点，灯身下垂）
  function drawLanternBody(ctx, t) {
    // 提梁钢丝
    ctx.strokeStyle = '#7d5a2c';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 4);
    ctx.arc(0, 7.5, 4.2, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();

    // 灯帽
    ctx.fillStyle = lg(ctx, -7, 0, 7, 0, [[0, '#d5a857'], [0.5, '#9a7234'], [1, '#5f431e']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    poly(ctx, [[-7.5, 10], [-4, 5], [4, 5], [7.5, 10]]);
    ctx.fill();
    ctx.stroke();
    ell(ctx, 0, 4.5, 1.8, 1.5);
    ctx.fillStyle = '#c99b49';
    ctx.fill();

    // 玻璃罩内部暖光与火苗
    ctx.save();
    poly(ctx, [[-5.6, 10.5], [5.6, 10.5], [4.8, 22], [-4.8, 22]]);
    ctx.fillStyle = rg(ctx, 0, 16, 9, [[0, '#fffce6'], [0.45, '#ffd46e'], [1, '#e87d22']]);
    ctx.fill();
    ctx.clip();
    flameShape(ctx, 0, 20, 2.6, 6.5 + Math.sin(t * 17) * 1.2, Math.sin(t * 13));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    poly(ctx, [[-3.8, 10], [-1.8, 10], [-3.2, 22], [-4.5, 22]]);
    ctx.fill();
    ctx.restore();

    // 铜框与底座
    ctx.strokeStyle = '#5b3f1e';
    ctx.lineWidth = 1.4;
    poly(ctx, [[-5.6, 10.5], [5.6, 10.5], [4.8, 22], [-4.8, 22]]);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 10.5);
    ctx.lineTo(0, 22);
    ctx.stroke();
    ctx.fillStyle = '#8e642c';
    ctx.fillRect(-6.2, 22, 12.4, 2.6);
    ctx.fillStyle = '#c99748';
    ctx.fillRect(-4.5, 24.6, 9, 1.2);
  }

  // ==================== 主角：提灯守夜人 ====================

  P.drawPlayer = function (game, p) {
    const ctx = this.ctx;
    const speed = Math.hypot(p.vx, p.vy);
    const cycle = p.time * (6 + speed * 0.026);
    const bob = p.isDashing ? -1.5 : speed > 28 ? Math.abs(Math.sin(cycle)) * 2.4 : Math.sin(p.time * 2.6) * 0.7;
    const fx = Math.cos(p.angle);
    const faceX = W.clamp(fx * 4.5, -4.5, 4.5);
    const faceY = W.clamp(Math.sin(p.angle) * 2.4, -2.4, 2.4);
    const lean = p.isDashing ? W.clamp(p.vx * 0.0004, -0.16, 0.16) : W.clamp(p.vx * 0.00028, -0.09, 0.09);

    // 冲刺暖色残影
    for (const im of p.afterimages) {
      ctx.save();
      ctx.globalAlpha = (im.life / im.maxLife) * 0.28;
      ctx.fillStyle = '#ffb84d';
      ell(ctx, im.x, im.y - 23, 16, 19);
      ctx.fill();
      ell(ctx, im.x, im.y - 44, 13, 12);
      ctx.fill();
      ctx.restore();
    }

    // 连击地环（平贴在冰面上）
    if (p.combo >= 8 && p.comboTimer > 0) {
      ctx.save();
      ctx.translate(p.x, p.y + 3);
      ctx.scale(1, 0.58);
      ctx.strokeStyle = 'rgba(255, 198, 95, 0.85)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, 32, -Math.PI / 2, -Math.PI / 2 + W.TAU * (p.comboTimer / 3.5));
      ctx.stroke();
      ctx.restore();
    }

    // 身后长围巾飘带（Verlet 链）
    const pts = p.scarf;
    if (pts && pts.length > 2) {
      const ribbon = (wExtra, fill, stroke) => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const a = pts[Math.max(0, i - 1)];
          const b = pts[Math.min(pts.length - 1, i + 1)];
          let nx = -(b.y - a.y);
          let ny = b.x - a.x;
          const nl = Math.hypot(nx, ny) || 1;
          nx /= nl;
          ny /= nl;
          const hw = (5.8 - (i / pts.length) * 2.2) + wExtra;
          if (i === 0) ctx.moveTo(pts[i].x + nx * hw, pts[i].y + ny * hw);
          else ctx.lineTo(pts[i].x + nx * hw, pts[i].y + ny * hw);
        }
        for (let i = pts.length - 1; i >= 0; i--) {
          const a = pts[Math.max(0, i - 1)];
          const b = pts[Math.min(pts.length - 1, i + 1)];
          let nx = -(b.y - a.y);
          let ny = b.x - a.x;
          const nl = Math.hypot(nx, ny) || 1;
          nx /= nl;
          ny /= nl;
          const hw = (5.8 - (i / pts.length) * 2.2) + wExtra;
          ctx.lineTo(pts[i].x - nx * hw, pts[i].y - ny * hw);
        }
        ctx.closePath();
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      };
      ribbon(1.2, '#8e2b1c', null);
      ribbon(0, lg(ctx, pts[0].x, pts[0].y - 10, pts[pts.length - 1].x, pts[pts.length - 1].y + 10, [[0, '#e35a3f'], [0.6, '#d2442d'], [1, '#b73321']]), 'rgba(90,24,15,0.5)');
      // 尾端奶油双条纹与流苏穗
      const tail = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const ta = Math.atan2(tail.y - prev.y, tail.x - prev.x);
      ctx.strokeStyle = '#fff0d2';
      ctx.lineWidth = 2.2;
      [-4.5, -7.5].forEach((d) => {
        ctx.beginPath();
        ctx.moveTo(tail.x + Math.cos(ta) * d - Math.sin(ta) * 3.2, tail.y + Math.sin(ta) * d + Math.cos(ta) * 3.2);
        ctx.lineTo(tail.x + Math.cos(ta) * d + Math.sin(ta) * 3.2, tail.y + Math.sin(ta) * d - Math.cos(ta) * 3.2);
        ctx.stroke();
      });
      ctx.strokeStyle = '#b73321';
      ctx.lineWidth = 1.2;
      for (let f = -2; f <= 2; f++) {
        const ox = -Math.sin(ta) * f * 1.5;
        const oy = Math.cos(ta) * f * 1.5;
        ctx.beginPath();
        ctx.moveTo(tail.x + ox, tail.y + oy);
        ctx.lineTo(tail.x + Math.cos(ta) * 5 + ox * 1.2, tail.y + Math.sin(ta) * 5 + oy * 1.2);
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(p.x, p.y);

    // 出生/受击保护期：平滑淡出的地面护幕光圈（不闪人物本体）
    if (p.invuln > 0 && !p.isDashing) {
      ctx.save();
      const a = Math.min(0.5, p.invuln * 0.25);
      ctx.strokeStyle = `rgba(255, 210, 120, ${a})`;
      ctx.lineWidth = 2.4;
      ell(ctx, 0, 2, 35, 21);
      ctx.stroke();
      ctx.strokeStyle = `rgba(160, 238, 255, ${a * 0.6})`;
      ctx.lineWidth = 1.2;
      ell(ctx, 0, 2, 40, 24);
      ctx.stroke();
      ctx.restore();
    }

    // 脚下柔和接触阴影
    ctx.fillStyle = 'rgba(10, 36, 58, 0.2)';
    ell(ctx, 1, 3, 24, 10);
    ctx.fill();
    ctx.fillStyle = 'rgba(10, 36, 58, 0.28)';
    ell(ctx, 0, 2, 16, 6.5);
    ctx.fill();

    ctx.translate(0, -bob);
    ctx.rotate(lean);

    const stride = Math.sin(cycle) * Math.min(4.8, speed * 0.015);
    const liftA = Math.max(0, Math.sin(cycle)) * Math.min(3.4, speed * 0.011);
    const liftB = Math.max(0, -Math.sin(cycle)) * Math.min(3.4, speed * 0.011);

    const drawLeg = (lx, lift, dark) => {
      // 羽绒裤腿
      ctx.fillStyle = dark ? '#22364a' : '#2f4b64';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      rr(ctx, lx - 3.8, -19, 7.6, 14 - lift, 3);
      ctx.fill();
      ctx.stroke();
      // 皮靴与羊毛翻边
      ctx.fillStyle = dark ? '#3d2b22' : '#523a2c';
      rr(ctx, lx - 5, -9 - lift, 10.5, 8, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#efe2cb';
      rr(ctx, lx - 4.8, -10 - lift, 10, 3, 1.4);
      ctx.fill();
      // 冰刀钢刃与刀托
      ctx.strokeStyle = '#d8f2ff';
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(lx - 7.5, 1.5 - lift * 0.4);
      ctx.lineTo(lx + 8.5, 1.5 - lift * 0.4);
      ctx.stroke();
      ctx.strokeStyle = '#7eaec4';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(lx - 3, -1.2 - lift * 0.4);
      ctx.lineTo(lx - 3, 1.2 - lift * 0.4);
      ctx.moveTo(lx + 4, -1.2 - lift * 0.4);
      ctx.lineTo(lx + 4, 1.2 - lift * 0.4);
      ctx.stroke();
    };
    drawLeg(-7 + stride * 0.5, liftB, true);
    drawLeg(7 - stride * 0.5, liftA, false);

    // 户外帆布背包（侧后方完整露出半只：含卷毯、皮带铜扣、侧面口袋与指南针贴布）
    ctx.save();
    ctx.translate(-18 - faceX * 0.25, -24);
    ctx.rotate(-0.12);
    // 卷起的羊毛毯
    ctx.fillStyle = lg(ctx, -9, -14, -9, -5, [[0, '#f5ead2'], [1, '#c9b593']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    rr(ctx, -10, -14, 19, 8, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7d5638';
    ctx.fillRect(-4, -14, 2.4, 8);
    ctx.fillRect(3, -14, 2.4, 8);
    // 包身与侧袋
    ctx.fillStyle = lg(ctx, -9, 0, 8, 0, [[0, '#86c2a1'], [0.5, '#5d9a7a'], [1, '#3b6e54']]);
    rr(ctx, -10, -7, 17, 23, 4.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#6aab8b';
    rr(ctx, -10.5, -8, 18, 8, 3.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#4c8768';
    rr(ctx, -11.5, 4, 7, 10, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#6b472c';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-1.5, -6);
    ctx.lineTo(-1.5, 6);
    ctx.stroke();
    ctx.fillStyle = '#f5c968';
    ctx.fillRect(-3.4, 2, 3.8, 3.6);
    // 橙色指南针圆贴布
    ctx.fillStyle = '#e8912b';
    ell(ctx, 2, 12, 2.8, 2.8);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();

    // 远侧袖子（左手摆动）
    const farSwing = Math.sin(cycle) * Math.min(0.4, speed * 0.0012);
    ctx.save();
    ctx.translate(-11, -29);
    ctx.rotate(0.25 + farSwing);
    ctx.fillStyle = lg(ctx, -5, 0, 5, 0, [[0, '#d66e22'], [1, '#b55216']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    rr(ctx, -5, -2, 9.5, 15, 4.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f3e5cc';
    rr(ctx, -4.5, 10, 8.5, 2.6, 1.2);
    ctx.fill();
    ctx.fillStyle = '#c94832';
    ell(ctx, 0, 14, 4.6, 4.8);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 羽绒服主体（圆滚滚廓形 + 绗缝分格高光 + 拉链 + 下摆抽绳）
    ctx.fillStyle = lg(ctx, -15, -32, 14, -10, [[0, '#ffb04a'], [0.4, '#ec8a30'], [1, '#c85e1b']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.7;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-12, -33);
    ctx.bezierCurveTo(-18, -29, -18, -14, -14, -11);
    ctx.quadraticCurveTo(0, -7.5, 14, -11);
    ctx.bezierCurveTo(18, -14, 18, -29, 12, -33);
    ctx.quadraticCurveTo(0, -36, -12, -33);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 绗缝线（暗缝 + 上沿亮线）
    [-25, -19, -14].forEach((sy, i) => {
      ctx.strokeStyle = 'rgba(145, 62, 14, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-15.5 + i * 0.2, sy);
      ctx.quadraticCurveTo(0, sy + 3, 15.5 - i * 0.2, sy);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 206, 120, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-14.5, sy - 1.4);
      ctx.quadraticCurveTo(0, sy + 1.5, 14.5, sy - 1.4);
      ctx.stroke();
    });
    // 拉链与拉片
    ctx.strokeStyle = '#5d3217';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([2, 1.5]);
    ctx.beginPath();
    ctx.moveTo(1, -32);
    ctx.lineTo(1, -10.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#f4c568';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    rr(ctx, 0, -25, 2.6, 4, 0.8);
    ctx.fill();
    ctx.stroke();
    // 下摆罗纹与抽绳
    ctx.fillStyle = 'rgba(150, 62, 16, 0.35)';
    rr(ctx, -13.5, -12, 27, 2.5, 1);
    ctx.fill();
    ctx.strokeStyle = '#fff0d6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-3, -10);
    ctx.quadraticCurveTo(-5, -6, -3.5, -5);
    ctx.moveTo(4, -10);
    ctx.quadraticCurveTo(6, -7, 4.5, -5.5);
    ctx.stroke();

    // 提灯手臂（屏幕右侧伸出，提着黄铜灯）
    ctx.save();
    ctx.translate(12, -29);
    ctx.rotate(-0.55 + Math.sin(cycle + 1) * Math.min(0.16, speed * 0.0005));
    ctx.fillStyle = lg(ctx, -5, 0, 5, 0, [[0, '#f59739'], [1, '#cf6820']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    rr(ctx, -4.5, -2, 10, 15, 4.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f5e8d0';
    rr(ctx, -4, 10, 9, 2.5, 1.2);
    ctx.fill();
    ctx.fillStyle = '#cf4a33';
    ell(ctx, 0.5, 14.5, 4.8, 5);
    ctx.fill();
    ctx.stroke();

    // 手挂点转到世界坐标求灯笼位置，提灯用独立摆动角
    ctx.restore();
    const swing = p.lanternAngle;
    const handX = 20.2;
    const handY = -19.5;
    ctx.save();
    ctx.translate(handX, handY);
    ctx.rotate(swing * 0.8 + Math.sin(p.time * 2.2) * 0.05);
    drawLanternBody(ctx, p.time);
    ctx.restore();

    // 脖子上的厚围巾圈 + 胸前垂下的小巾角
    ctx.fillStyle = lg(ctx, -12, -34, 12, -26, [[0, '#ea6146'], [1, '#b83622']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    rr(ctx, -12.5, -34, 25, 7.5, 3.6);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 205, 180, 0.35)';
    ctx.lineWidth = 0.8;
    for (let rx = -9; rx <= 9; rx += 3) {
      ctx.beginPath();
      ctx.moveTo(rx, -32.5);
      ctx.lineTo(rx, -28);
      ctx.stroke();
    }
    // 结扣与前巾尾
    ctx.save();
    ctx.translate(-6.5, -29);
    ctx.rotate(0.22);
    ctx.fillStyle = '#c93e29';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    rr(ctx, -4.5, -3.5, 9, 8, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d94f36';
    poly(ctx, [[-4, 3], [3.5, 4], [2, 15], [-5, 13.5]]);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffedd0';
    ctx.fillRect(-4.6, 10, 7, 2);
    ctx.restore();

    // 奶油绒帽圈（毛球绒圈效果）
    const hx = faceX * 0.45;
    const hy = -45.5;
    ctx.fillStyle = '#d9c7a5';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * W.TAU;
      ell(ctx, hx + Math.cos(a) * 10.6, hy + Math.sin(a) * 10, 5.1, 4.8);
      ctx.fill();
    }
    ctx.fillStyle = '#f5ead3';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * W.TAU;
      ell(ctx, hx + Math.cos(a) * 10, hy - 0.7 + Math.sin(a) * 9.4, 4.7, 4.4);
      ctx.fill();
    }

    // 脸蛋
    const fx0 = hx + faceX * 0.38;
    const fy0 = hy + 1 + faceY * 0.35;
    ctx.fillStyle = rg(ctx, fx0 - 2, fy0 - 3, 13, [[0, '#ffe9cf'], [0.7, '#f9cfa4'], [1, '#eab188']]);
    ell(ctx, fx0, fy0, 9.4, 9.8);
    ctx.fill();
    // 腮红
    ctx.fillStyle = 'rgba(233, 110, 98, 0.42)';
    ell(ctx, fx0 - 5.5, fy0 + 3, 2.7, 1.8);
    ctx.fill();
    ell(ctx, fx0 + 5.5, fy0 + 3, 2.7, 1.8);
    ctx.fill();

    // 表情：正常眨眼 / 冲刺笑眼 / 受击闭眼
    const exL = fx0 - 3.5 + faceX * 0.22;
    const exR = fx0 + 3.5 + faceX * 0.22;
    const ey = fy0 + 0.2 + faceY * 0.35;
    const blink = ((p.time + (p.blinkOffset || 0)) % 4.1) < 0.11;
    ctx.strokeStyle = '#2c211b';
    ctx.fillStyle = '#2c211b';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    if (p.hitFlash > 0.05) {
      ctx.beginPath();
      ctx.moveTo(exL - 1.8, ey - 1.5);
      ctx.lineTo(exL + 1.2, ey);
      ctx.lineTo(exL - 1.8, ey + 1.5);
      ctx.moveTo(exR + 1.8, ey - 1.5);
      ctx.lineTo(exR - 1.2, ey);
      ctx.lineTo(exR + 1.8, ey + 1.5);
      ctx.stroke();
    } else if (p.isDashing || blink) {
      ctx.beginPath();
      ctx.arc(exL, ey + 1, 2, Math.PI * 1.1, Math.PI * 1.9);
      ctx.arc(exR, ey + 1, 2, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else {
      ell(ctx, exL, ey, 1.45, 2);
      ctx.fill();
      ell(ctx, exR, ey, 1.45, 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ell(ctx, exL - 0.45, ey - 0.7, 0.55, 0.6);
      ctx.fill();
      ell(ctx, exR - 0.45, ey - 0.7, 0.55, 0.6);
      ctx.fill();
    }
    // 小鼻子与嘴
    ctx.fillStyle = '#eaa57c';
    ell(ctx, fx0, ey + 2.4, 1.2, 0.9);
    ctx.fill();
    ctx.strokeStyle = '#7d4432';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    if (p.hitFlash > 0.05) {
      ctx.arc(fx0, fy0 + 6.4, 1.5, 0, W.TAU);
    } else if (p.isDashing) {
      ctx.arc(fx0, fy0 + 4.4, 2.4, 0.15, Math.PI - 0.15);
    } else {
      ctx.arc(fx0, fy0 + 4.3, 1.9, 0.25, Math.PI - 0.25);
    }
    ctx.stroke();

    // 护耳针织帽（绞花纹理 + 罗纹翻边 + 垂辫绒球 + 顶绒球）
    ctx.fillStyle = lg(ctx, -12, -64, 12, -47, [[0, '#e45d45'], [0.5, '#c9442f'], [1, '#9e2e1e']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx - 14, -49);
    ctx.bezierCurveTo(hx - 15, -65, hx - 6, -67, hx, -66);
    ctx.bezierCurveTo(hx + 9, -67, hx + 15, -63, hx + 14, -49);
    ctx.quadraticCurveTo(hx, -46, hx - 14, -49);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 绞花 V 纹
    ctx.strokeStyle = 'rgba(255, 174, 146, 0.4)';
    ctx.lineWidth = 1;
    for (let col = -1; col <= 1; col++) {
      for (let row = 0; row < 3; row++) {
        const vx = hx + col * 6;
        const vy = -61 + row * 4;
        ctx.beginPath();
        ctx.moveTo(vx - 2.2, vy - 1.5);
        ctx.lineTo(vx, vy + 1);
        ctx.lineTo(vx + 2.2, vy - 1.5);
        ctx.stroke();
      }
    }
    // 耳罩绒瓣
    [-1, 1].forEach((s) => {
      ctx.fillStyle = '#f2e4c9';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      rr(ctx, hx + (s < 0 ? -15.5 : 9.5), -50, 6, 11.5, 3);
      ctx.fill();
      ctx.stroke();
      // 垂辫绳与小绒球
      ctx.strokeStyle = '#b73b28';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(hx + s * 12.5, -39);
      ctx.quadraticCurveTo(hx + s * 13.5, -35, hx + s * 12, -31);
      ctx.stroke();
      ctx.fillStyle = s < 0 ? '#f5e8d0' : '#d94f36';
      ell(ctx, hx + s * 12, -30, 2.2, 2.2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    });
    // 奶油罗纹翻边
    ctx.fillStyle = lg(ctx, 0, -53, 0, -46, [[0, '#fff7e6'], [1, '#e6d4b4']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    rr(ctx, hx - 14.8, -53, 29.6, 6.8, 3.2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#c8b48f';
    ctx.lineWidth = 1;
    for (let rx = -11; rx <= 11; rx += 2.6) {
      ctx.beginPath();
      ctx.moveTo(hx + rx, -52);
      ctx.lineTo(hx + rx, -47.2);
      ctx.stroke();
    }
    // 顶绒球（蓬松小球簇）
    ctx.fillStyle = '#e8d9bc';
    [[0, -69, 5], [-3.5, -67.5, 3.8], [3.5, -67.5, 3.8], [0, -65.5, 4]].forEach(([ox, oy, r]) => {
      ell(ctx, hx + ox, oy, r, r);
      ctx.fill();
    });
    ctx.fillStyle = '#fffaf0';
    ell(ctx, hx - 0.5, -68.5, 4.3, 4);
    ctx.fill();

    // 极光护盾（六边形法阵）
    if (p.shieldReady) {
      ctx.save();
      ctx.strokeStyle = 'rgba(160, 248, 222, 0.9)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = p.time * 0.9 + (i / 6) * W.TAU;
        const x = Math.cos(a) * 37;
        const y = -28 + Math.sin(a) * 38;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      this.queueGlow(p.x, p.y - 26, 58, 'sage', 0.28);
    }
    ctx.restore();

    // 提灯世界坐标辉光
    const lx = p.x + handX + Math.sin(swing) * 15;
    const ly = p.y - bob + handY + Math.cos(swing) * 15;
    this.queueGlow(lx, ly, 118, 'amber', 0.95);
    this.queueGlow(lx, ly, 42, 'flame', 0.75);
  };

  // ==================== 小怪精细模型 ====================

  P.drawEnemy = function (e, game) {
    const ctx = this.ctx;
    const t = this.time + e.seed;
    const p = game ? game.player : { x: e.x, y: e.y + 100, isDashing: false };

    ctx.save();
    ctx.translate(e.x, e.y);
    const sc = e.spawnScale;
    ctx.scale(sc, sc);

    if (e.kind === 'wisp') {
      const hop = Math.max(0, Math.sin(e.hopPhase));
      const squashX = 1 + Math.cos(e.hopPhase) * 0.06;
      const squashY = 1 - Math.cos(e.hopPhase) * 0.06;
      const yOff = -hop * 12;
      const lookX = W.clamp(Math.cos(e.angle || 0) * 3, -3, 3);
      const lookY = W.clamp(Math.sin(e.angle || 0) * 2, -2, 2);
      const nearDash = game && p.isDashing && W.dist2(p.x, p.y, e.x, e.y) < 200 * 200;

      ctx.fillStyle = `rgba(13, 42, 66, ${0.24 - hop * 0.09})`;
      ell(ctx, 0, 10, 20 - hop * 4, 8 - hop * 2);
      ctx.fill();
      if (e.elite) this.queueGlow(e.x, e.y - 12, 66, 'violet', 0.5);

      ctx.translate(0, yOff);
      ctx.scale(squashX, squashY);

      // 树枝小手（带分叉枝杈，左右摆动）
      const armWave = Math.sin(t * 6) * 0.35;
      [-1, 1].forEach((s) => {
        ctx.save();
        ctx.translate(s * 15, -4);
        ctx.rotate(s * (-0.7 + armWave));
        ctx.strokeStyle = '#5e3f2b';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(s * 12, -7);
        ctx.moveTo(s * 7, -4);
        ctx.lineTo(s * 10, -11);
        ctx.stroke();
        // 枝上积雪点
        ctx.fillStyle = '#f6fcff';
        ell(ctx, s * 8, -6, 2.2, 1.4);
        ctx.fill();
        ctx.restore();
      });

      // 圆胖雪球身（底部蓝影 + 顶部奶油雪高光）
      const bodyGrad = lg(ctx, -14, -24, 14, 14, [[0, '#ffffff'], [0.55, '#eef9fe'], [1, '#b4dced']]);
      ctx.fillStyle = bodyGrad;
      ctx.strokeStyle = '#6faac5';
      ctx.lineWidth = 1.4;
      // 用多瓣轮廓模拟蓬松积雪
      ctx.beginPath();
      ctx.arc(-10, 3, 9, Math.PI * 0.5, Math.PI * 1.5);
      ctx.arc(-5, -9, 8, Math.PI * 1.1, Math.PI * 1.85);
      ctx.arc(5, -9, 8, Math.PI * 1.15, Math.PI * 1.9);
      ctx.arc(10, 3, 9, Math.PI * 1.5, Math.PI * 0.5);
      ctx.quadraticCurveTo(0, 15, -10, 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 肚皮雪团（更圆润立体）
      ctx.fillStyle = lg(ctx, 0, -16, 0, 11, [[0, '#ffffff'], [0.65, '#f3fbff'], [1, '#c9e7f4']]);
      ell(ctx, 0, 2, 14.5, 12.5);
      ctx.fill();
      // 煤扣两颗
      ctx.fillStyle = '#243644';
      ell(ctx, lookX * 0.4, 3, 1.4, 1.5);
      ctx.fill();
      ell(ctx, lookX * 0.4, 7.5, 1.3, 1.4);
      ctx.fill();

      // 脖子小红围巾（呼应主角）
      ctx.fillStyle = '#d94f36';
      ctx.strokeStyle = '#8e2b1b';
      ctx.lineWidth = 1;
      rr(ctx, -11.5, -7.5, 23, 5.5, 2.6);
      ctx.fill();
      ctx.stroke();
      const tailSw = Math.sin(t * 7) * 2.5;
      poly(ctx, [[5, -4], [10, -4], [12 + tailSw, 4], [7 + tailSw, 4]]);
      ctx.fillStyle = '#c83f2b';
      ctx.fill();
      ctx.stroke();

      // 头顶圆脑袋
      ctx.fillStyle = lg(ctx, -8, -26, 8, -8, [[0, '#ffffff'], [1, '#d6eef8']]);
      ctx.strokeStyle = '#7bb2c9';
      ctx.lineWidth = 1.2;
      ell(ctx, 0, -14, 11.5, 10.5);
      ctx.fill();
      ctx.stroke();

      // 煤眼（带高光点）与表情眉
      const ex = lookX * 0.8;
      const ey = -15 + lookY * 0.6;
      ctx.fillStyle = '#1b2c38';
      ell(ctx, -4 + ex, ey, 1.8, 2.1);
      ctx.fill();
      ell(ctx, 4 + ex, ey, 1.8, 2.1);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ell(ctx, -4.5 + ex, ey - 0.7, 0.6, 0.65);
      ctx.fill();
      ell(ctx, 3.5 + ex, ey - 0.7, 0.6, 0.65);
      ctx.fill();

      // 胡萝卜鼻（带棱纹，随视线偏移）
      const nx = ex * 1.2;
      ctx.fillStyle = lg(ctx, -3, -13, 8, -10, [[0, '#ffab3d'], [1, '#e0721c']]);
      ctx.strokeStyle = '#a84e12';
      ctx.lineWidth = 0.9;
      poly(ctx, [[-2.5 + nx, -13.5], [8 + nx, -11.5 + lookY * 0.4], [-2 + nx, -10.5]]);
      ctx.fill();
      ctx.stroke();

      if (nearDash || e.elite) {
        ctx.strokeStyle = '#2a1d18';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(ex, -8.2, nearDash ? 2 : 1.5, 0, W.TAU);
        ctx.stroke();
      }

      if (e.elite) {
        // 精英金莓小冠
        ctx.fillStyle = '#ffcf5c';
        ctx.strokeStyle = '#8a540c';
        ctx.lineWidth = 1;
        poly(ctx, [[-7, -23], [-6, -31], [-1.5, -26], [0, -33], [2, -26], [6.5, -31], [7, -23]]);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#d94f36';
        ell(ctx, 0, -27, 1.6, 1.6);
        ctx.fill();
      }
    } else if (e.kind === 'shooter') {
      const bob = Math.sin(t * 3.2) * 5;
      const lookX = Math.cos(e.angle || 0) * 2.5;
      ctx.fillStyle = 'rgba(12, 44, 74, 0.22)';
      ell(ctx, 0, 14, 21, 7.5);
      ctx.fill();
      // 地面寒气法阵
      ctx.strokeStyle = 'rgba(130, 232, 255, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 6]);
      ctx.lineDashOffset = t * 20;
      ell(ctx, 0, 14, 26, 10);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.translate(0, bob - 8);
      if (e.elite) this.queueGlow(e.x, e.y + bob - 10, 85, 'violet', 0.45);
      else this.queueGlow(e.x, e.y + bob - 10, 72, 'cyan', 0.4);

      // 底部三条幽魂雾尾（波动曲线）
      for (let i = -1; i <= 1; i++) {
        const wave = Math.sin(t * 5 + i * 1.6) * 6;
        ctx.strokeStyle = i === 0 ? 'rgba(130, 226, 250, 0.78)' : 'rgba(80, 190, 225, 0.55)';
        ctx.lineWidth = i === 0 ? 6 : 4.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(i * 9, 11);
        ctx.bezierCurveTo(i * 12 + wave, 20, i * 8 - wave, 26, i * 12 + wave * 1.4, 34);
        ctx.stroke();
      }

      // 外袍渐变与褶皱纹理
      const robe = ctx.createLinearGradient(-18, -28, 18, 18);
      if (e.elite) {
        robe.addColorStop(0, '#d5c2ff');
        robe.addColorStop(0.45, '#8a68d6');
        robe.addColorStop(1, '#412675');
      } else {
        robe.addColorStop(0, e.hitFlash > 0.4 ? '#ecfcff' : '#9beeff');
        robe.addColorStop(0.45, '#45b4da');
        robe.addColorStop(1, '#1c587e');
      }
      ctx.fillStyle = robe;
      ctx.strokeStyle = INK_ICE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -28);
      ctx.bezierCurveTo(18, -26, 23, -8, 20, 12);
      ctx.lineTo(12, 8);
      ctx.lineTo(5, 15);
      ctx.lineTo(-5, 15);
      ctx.lineTo(-12, 8);
      ctx.lineTo(-20, 12);
      ctx.bezierCurveTo(-23, -8, -18, -26, 0, -28);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 袍子褶皱竖线
      ctx.strokeStyle = 'rgba(215, 248, 255, 0.28)';
      ctx.lineWidth = 1.2;
      [-10, 0, 10].forEach((fx) => {
        ctx.beginPath();
        ctx.moveTo(fx * 0.5, 2);
        ctx.quadraticCurveTo(fx, 8, fx * 1.15, 12);
        ctx.stroke();
      });

      // 霜绒毛帽边（一圈小圆球）
      ctx.fillStyle = '#dff8ff';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI + (i / 8) * Math.PI;
        ell(ctx, Math.cos(a) * 13.5, -6 + Math.sin(a) * 11, 3.1, 3);
        ctx.fill();
      }

      // 帽内深空与发光杏眼
      ctx.fillStyle = '#0d263d';
      ell(ctx, 0, -7, 11.5, 9.5);
      ctx.fill();
      ctx.fillStyle = e.elite ? '#ffd97a' : '#b9f6ff';
      ell(ctx, -4.5 + lookX * 0.5, -7, 2.2, 3.6, -0.25);
      ctx.fill();
      ell(ctx, 4.5 + lookX * 0.5, -7, 2.2, 3.6, 0.25);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ell(ctx, -4.5 + lookX * 0.5, -8.2, 1, 1.3);
      ctx.fill();
      ell(ctx, 4.5 + lookX * 0.5, -8.2, 1, 1.3);
      ctx.fill();

      // 两侧漂浮冰晶小手套
      [-1, 1].forEach((s) => {
        const hy = -1 + Math.sin(t * 4 + s * 2) * 2.5;
        ctx.fillStyle = lg(ctx, s * 22, hy - 5, s * 22, hy + 5, [[0, '#e6fcff'], [1, '#69c8e6']]);
        ctx.strokeStyle = INK_ICE;
        ctx.lineWidth = 1.1;
        ell(ctx, s * 21, hy, 4.5, 5);
        ctx.fill();
        ctx.stroke();
      });

      // 环绕漂浮的三颗小冰晶
      for (let i = 0; i < 3; i++) {
        const a = t * 1.8 + (i / 3) * W.TAU;
        const ox = Math.cos(a) * 28;
        const oy = -4 + Math.sin(a) * 9;
        crystalSpike(ctx, ox, oy + 3, 10, 3.2, 0, '#d8fbff', '#6ed6f2');
      }

      // 蓄力冰弹与旋转符文圈
      if (e.shootCd < 0.6) {
        const chargeR = 3 + (0.6 - e.shootCd) * 17;
        const mx = Math.cos(e.aimAngle) * 25;
        const my = Math.sin(e.aimAngle) * 22 - 4;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(t * 6);
        ctx.strokeStyle = 'rgba(185, 246, 255, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ell(ctx, 0, 0, chargeR + 5, chargeR + 5);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = rg(ctx, mx, my, chargeR, [[0, '#ffffff'], [0.55, '#9ef0ff'], [1, 'rgba(90, 210, 245, 0)']]);
        ell(ctx, mx, my, chargeR, chargeR);
        ctx.fill();
        this.queueGlow(e.x + mx, e.y + my + bob - 8, 48, 'cyan', 0.85);
      }
    } else {
      // 霜甲兽：甲壳冰野猪（四蹄踏步 + 铆钉叠甲 + 獠牙 + 鼻息）
      const strideT = t * (e.state === 'charge' ? 24 : 10);
      const shake = e.state === 'windup' ? Math.sin(t * 65) * 2 : 0;
      ctx.fillStyle = 'rgba(10, 34, 56, 0.32)';
      ell(ctx, 2, 14, e.r * 1.2, e.r * 0.52);
      ctx.fill();

      ctx.translate(shake, 0);
      ctx.rotate(e.angle || 0);
      const r = e.r;

      // 四条蹄腿（前后交错运动）
      const legOffsets = [[-r * 0.5, -11], [-r * 0.5, 11], [r * 0.4, -12], [r * 0.4, 12]];
      legOffsets.forEach(([lx, ly], i) => {
        const step = Math.sin(strideT + (i % 2 === 0 ? 0 : Math.PI)) * (e.state === 'chase' ? 2.5 : e.state === 'charge' ? 5 : 0.8);
        ctx.fillStyle = '#233d54';
        ctx.strokeStyle = INK_ICE;
        ctx.lineWidth = 1.1;
        rr(ctx, lx + step - 4, ly - 3.5, 9, 7, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#132636';
        ctx.fillRect(lx + step + 1, ly - 3, 3, 6);
      });

      // 腹部毛皮裙边
      ctx.fillStyle = '#8fb6cb';
      ell(ctx, -1, 0, r * 1.02, r * 0.88);
      ctx.fill();

      // 叠层甲壳三片（渐变 + 铆钉 + 接缝）
      for (let i = 0; i < 3; i++) {
        const px = -r * 0.52 + i * r * 0.46;
        const grad = lg(ctx, px, -r * 0.8, px + 14, r * 0.7,
          e.elite
            ? [[0, '#8c78cc'], [0.5, '#5a4694'], [1, '#342359']]
            : e.hitFlash > 0.5
              ? [[0, '#e6fbff'], [0.5, '#8ec9e4'], [1, '#4b88ad']]
              : [[0, '#8cc8ea'], [0.5, '#5593bd'], [1, '#2d5f86']]);
        ctx.fillStyle = grad;
        ctx.strokeStyle = INK_ICE;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(px - 10, -r * 0.72);
        ctx.quadraticCurveTo(px + 4, -r * 0.95, px + 15, -r * 0.55);
        ctx.lineTo(px + 16, r * 0.55);
        ctx.quadraticCurveTo(px + 4, r * 0.95, px - 10, r * 0.72);
        ctx.quadraticCurveTo(px - 14, 0, px - 10, -r * 0.72);
        ctx.fill();
        ctx.stroke();
        // 甲壳高光棱与铆钉
        ctx.strokeStyle = 'rgba(205, 244, 255, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(px - 7, -r * 0.6);
        ctx.quadraticCurveTo(px + 4, -r * 0.78, px + 12, -r * 0.45);
        ctx.stroke();
        ctx.fillStyle = '#bdeeff';
        [-r * 0.5, r * 0.5].forEach((ry) => {
          ell(ctx, px + 3, ry, 1.5, 1.5);
          ctx.fill();
        });
      }

      // 背棘冰晶（5 根）
      for (let i = -2; i <= 2; i++) {
        crystalSpike(ctx, -5 - Math.abs(i) * 3.5, i * 8, 18 - Math.abs(i) * 3, 4.2, -Math.PI / 2 + i * 0.12, '#e0fbff', '#87dff6');
      }

      // 头部面甲与怒眉
      ctx.fillStyle = e.elite ? '#4e3a80' : '#285273';
      ctx.strokeStyle = INK_ICE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(r * 0.5, -16);
      ctx.lineTo(r * 0.98, -11);
      ctx.lineTo(r * 1.02, 0);
      ctx.lineTo(r * 0.98, 11);
      ctx.lineTo(r * 0.5, 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 吻部圆鼻与鼻孔
      ctx.fillStyle = '#3f6783';
      ell(ctx, r * 0.98, 0, 5, 7.5);
      ctx.fill();
      ctx.fillStyle = '#14293b';
      ell(ctx, r * 1.03, -2.6, 1.4, 1.8);
      ctx.fill();
      ell(ctx, r * 1.03, 2.6, 1.4, 1.8);
      ctx.fill();

      // 弯月象牙獠牙（渐变 + 高光）
      [-1, 1].forEach((s) => {
        ctx.fillStyle = lg(ctx, r * 0.7, 0, r * 1.5, 0, [[0, '#c9bda4'], [0.5, '#fff8e8'], [1, '#ffffff']]);
        ctx.strokeStyle = '#4d4436';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(r * 0.68, s * 11);
        ctx.quadraticCurveTo(r * 1.68, s * 19, r * 1.56, s * 0.5);
        ctx.quadraticCurveTo(r * 1.28, s * 9, r * 0.64, s * 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });

      // 发光眼睛与眉骨
      const eyeColor = e.state === 'windup' || e.state === 'charge' ? '#ff7848' : '#8deeff';
      ctx.fillStyle = eyeColor;
      ell(ctx, r * 0.68, -10.5, 3, 2.6, -0.3);
      ctx.fill();
      ell(ctx, r * 0.68, 10.5, 3, 2.6, 0.3);
      ctx.fill();
      ctx.strokeStyle = '#14293b';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(r * 0.52, -14.5);
      ctx.lineTo(r * 0.78, -11);
      ctx.moveTo(r * 0.52, 14.5);
      ctx.lineTo(r * 0.78, 11);
      ctx.stroke();

      // 奔跑鼻息霜雾
      if (e.state === 'charge' || e.state === 'windup') {
        ctx.fillStyle = 'rgba(232, 250, 255, 0.55)';
        const puff = (t * 14) % 1;
        ell(ctx, r * 1.2 + puff * 14, -5 - puff * 3, 3 + puff * 4, 2.5 + puff * 3);
        ctx.fill();
        ell(ctx, r * 1.25 + puff * 12, 6 + puff * 3, 2.5 + puff * 3, 2 + puff * 2.5);
        ctx.fill();
      }
    }

    // 受伤血条（独立坐标绘制，不随身体旋转）
    if (e.hp < e.maxHp && e.hp > 0) {
      ctx.restore();
      ctx.save();
      ctx.translate(e.x, e.y - e.r - 34);
      ctx.fillStyle = 'rgba(9, 26, 44, 0.72)';
      rr(ctx, -21, -3.5, 42, 7, 3.5);
      ctx.fill();
      ctx.fillStyle = e.elite ? '#ffbe55' : '#9ceeff';
      rr(ctx, -19.5, -2, 39 * W.clamp(e.hp / e.maxHp, 0, 1), 4, 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.restore();
  };

  // ==================== Boss：霜冠 · 极夜之心 ====================

  function drawBossArm(ctx, side, outward, swingY, hitFlash) {
    ctx.save();
    ctx.translate(side * 56, -100);
    ctx.rotate(-side * outward);

    // 上臂冰甲
    ctx.fillStyle = lg(ctx, -12, 0, 12, 0, hitFlash
      ? [[0, '#d8f8ff'], [1, '#8cc9e5']]
      : [[0, '#5b98bd'], [0.5, '#376b92'], [1, '#1e425f']]);
    ctx.strokeStyle = INK_ICE;
    ctx.lineWidth = 2;
    rr(ctx, -14, -4, 28, 33, 10);
    ctx.fill();
    ctx.stroke();

    // 肘部冰晶关节
    ctx.fillStyle = '#9be8ff';
    ell(ctx, 0, 28, 10.5, 9);
    ctx.fill();
    ctx.stroke();

    // 前臂巨型拳套
    ctx.save();
    ctx.translate(0, 27);
    ctx.rotate(side * -0.18 + swingY);
    ctx.fillStyle = lg(ctx, -17, 0, 17, 28, hitFlash
      ? [[0, '#e2fbff'], [1, '#96d1eb']]
      : [[0, '#6bb0d4'], [0.45, '#3d7ba5'], [1, '#1c3f5c']]);
    ctx.strokeStyle = INK_ICE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-13, -2);
    ctx.lineTo(13, -2);
    ctx.lineTo(20, 18);
    ctx.quadraticCurveTo(16, 30, 0, 31);
    ctx.quadraticCurveTo(-16, 30, -20, 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 拳面铆钉金钉与刻纹
    ctx.fillStyle = '#ffd076';
    [-8, 0, 8].forEach((rx) => {
      ell(ctx, rx, 6, 1.8, 1.8);
      ctx.fill();
    });
    ctx.strokeStyle = 'rgba(205, 246, 255, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-12, 12);
    ctx.lineTo(12, 12);
    ctx.stroke();

    // 三根冰拳刺（下侧拳锋）
    for (let i = -1; i <= 1; i++) {
      crystalSpike(ctx, i * 8, 26, 15, 3.6, i * 0.16 + Math.PI, '#e6fdff', '#8be4ff');
    }
    ctx.restore();
    ctx.restore();
  }

  P.drawBoss = function (b) {
    const ctx = this.ctx;
    const t = this.time;
    const breathe = Math.sin(t * 2.4) * 2.2;
    const introScale = b.state === 'intro' ? W.clamp(1 - b.stateTime / 2.2, 0.15, 1) : 1;

    ctx.save();
    ctx.translate(b.x, b.y);

    // 地面巨型霜纹法阵（贴地椭圆）
    ctx.save();
    ctx.translate(0, 8);
    ctx.scale(1, 0.56);
    ctx.strokeStyle = b.state === 'recover' ? 'rgba(255, 190, 85, 0.65)' : 'rgba(120, 228, 255, 0.38)';
    ctx.lineWidth = 4;
    ell(ctx, 0, 0, 105, 105);
    ctx.stroke();
    ctx.save();
    ctx.rotate(t * 0.35);
    ctx.setLineDash([14, 18]);
    ctx.lineWidth = 2.5;
    ell(ctx, 0, 0, 94, 94);
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    ctx.fillStyle = 'rgba(5, 20, 36, 0.42)';
    ell(ctx, 0, 24, 88, 35);
    ctx.fill();
    this.queueGlow(b.x, b.y + 12, 210, b.state === 'recover' ? 'gold' : 'cyan', b.state === 'recover' ? 0.26 : 0.2);

    ctx.scale(introScale, introScale);

    // 环绕运行的符文浮石（6 颗）
    for (let i = 0; i < 6; i++) {
      const a = b.crownAngle + (i / 6) * W.TAU;
      const sx = Math.cos(a) * 126;
      const sy = -82 + Math.sin(a) * 46;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(a + t);
      ctx.fillStyle = b.state === 'volley' ? '#e3fcff' : '#9be9ff';
      ctx.strokeStyle = '#2e7ea6';
      ctx.lineWidth = 1.6;
      poly(ctx, [[0, -14], [8, 0], [0, 14], [-8, 0]]);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-2.5, 0);
      ctx.lineTo(2.5, 0);
      ctx.moveTo(0, -4);
      ctx.lineTo(0, 4);
      ctx.stroke();
      ctx.restore();
    }

    // 两条巨型冰甲胫腿与铁靴
    [-1, 1].forEach((s) => {
      ctx.save();
      ctx.translate(s * 27, 8);
      ctx.fillStyle = lg(ctx, -14, 0, 14, 0, [[0, '#4c84a8'], [1, '#203f5b']]);
      ctx.strokeStyle = INK_ICE;
      ctx.lineWidth = 2.2;
      rr(ctx, -15, -26, 30, 32, 9);
      ctx.fill();
      ctx.stroke();
      // 膝甲菱形片
      ctx.fillStyle = '#8edff7';
      poly(ctx, [[0, -26], [9, -16], [0, -8], [-9, -16]]);
      ctx.fill();
      ctx.stroke();
      // 战靴
      ctx.fillStyle = '#233e58';
      rr(ctx, -17, 0, 36, 13, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d6f6ff';
      ctx.fillRect(-16, 1, 34, 2.5);
      ctx.restore();
    });

    ctx.save();
    ctx.translate(0, breathe);

    // 手臂姿势参数：举锤落击 / 张开施法 / 垂落硬直
    let outward = 0.32 + Math.sin(t * 2.2) * 0.08;
    let swing = 0;
    if (b.state === 'slam') {
      outward = 2.72 + Math.sin(t * 42) * 0.04;
      swing = 0.25;
    } else if (b.state === 'volley') {
      outward = 1.4 + Math.sin(t * 8) * 0.25;
      swing = -0.3 + Math.cos(t * 8) * 0.25;
    } else if (b.state === 'recover') {
      outward = 0.12;
      swing = 0.1;
    } else if (b.state === 'summon') {
      outward = 1.85;
      swing = -0.4;
    }

    // 后侧手臂先画（左臂），躯干后再画前侧手臂？对称巨怪先画双臂再叠肩毛更自然
    drawBossArm(ctx, -1, outward, swing, b.hitFlash > 0.45);
    drawBossArm(ctx, 1, outward, swing, b.hitFlash > 0.45);

    // 巨型躯干（多层倒角冰甲）
    const torso = lg(ctx, -54, -112, 54, -12, b.hitFlash > 0.45
      ? [[0, '#e0fbff'], [0.5, '#7ec1e2'], [1, '#38759d']]
      : [[0, '#5b9bc2'], [0.45, '#2f648a'], [1, '#183650']]);
    ctx.fillStyle = torso;
    ctx.strokeStyle = INK_ICE;
    ctx.lineWidth = 3;
    poly(ctx, [[-42, -108], [0, -116], [42, -108], [58, -74], [50, -22], [26, -8], [-26, -8], [-50, -22], [-58, -74]]);
    ctx.fill();
    ctx.stroke();

    // 左受光切面与甲片接缝
    ctx.fillStyle = 'rgba(195, 240, 255, 0.18)';
    poly(ctx, [[-42, -106], [-4, -112], [-8, -14], [-28, -12], [-48, -24]]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 46, 70, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-52, -60);
    ctx.lineTo(0, -46);
    ctx.lineTo(52, -60);
    ctx.moveTo(-48, -34);
    ctx.lineTo(0, -24);
    ctx.lineTo(48, -34);
    ctx.stroke();
    // 铆钉与冰棱高光
    ctx.fillStyle = '#c8f3ff';
    [[-42, -86], [42, -86], [-40, -36], [40, -36]].forEach(([rx, ry]) => {
      ell(ctx, rx, ry, 2.2, 2.2);
      ctx.fill();
    });

    // 肩胸厚绒披肩（一圈蓬松雪毛球，极具体量感）
    for (let i = 0; i < 15; i++) {
      const u = i / 14;
      const x = -64 + u * 128;
      const y = -101 + Math.sin(u * Math.PI) * 14;
      ctx.fillStyle = '#8fbcd3';
      ell(ctx, x + 1, y + 3, 12.5, 11);
      ctx.fill();
    }
    for (let i = 0; i < 15; i++) {
      const u = i / 14;
      const x = -64 + u * 128;
      const y = -104 + Math.sin(u * Math.PI) * 14;
      ctx.fillStyle = i % 2 ? '#eef9fe' : '#ffffff';
      ell(ctx, x, y, 11.5, 10);
      ctx.fill();
    }

    // 胸口冰骨匣中的暖琥珀心核（被偷走的湖光）
    const corePulse = 1 + Math.sin(t * 5) * 0.06;
    ctx.save();
    ctx.translate(0, -58);
    ctx.scale(corePulse, corePulse);
    // 黑曜凹槽
    ctx.fillStyle = '#13293d';
    poly(ctx, [[0, -30], [24, -8], [19, 22], [-19, 22], [-24, -8]]);
    ctx.fill();
    // 琥珀晶心三面折光
    const coreGrad = lg(ctx, -16, -24, 16, 22, b.state === 'recover'
      ? [[0, '#ffe9a8'], [0.5, '#ffb03e'], [1, '#e05d1b']]
      : [[0, '#fff4be'], [0.45, '#ffcc5a'], [1, '#eb8c24']]);
    ctx.fillStyle = coreGrad;
    poly(ctx, [[0, -25], [18, -6], [0, 19], [-18, -6]]);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    poly(ctx, [[0, -25], [18, -6], [0, -2], [-8, -6]]);
    ctx.fill();
    // 四根环抱冰爪
    ctx.strokeStyle = '#9fe9ff';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-24, -18);
    ctx.quadraticCurveTo(-13, -12, -11, -2);
    ctx.moveTo(24, -18);
    ctx.quadraticCurveTo(13, -12, 11, -2);
    ctx.moveTo(-20, 22);
    ctx.lineTo(-8, 14);
    ctx.moveTo(20, 22);
    ctx.lineTo(8, 14);
    ctx.stroke();

    // 血量降低出现的发光裂纹
    const hpRatio = b.hp / b.maxHp;
    if (hpRatio < 0.72) {
      ctx.strokeStyle = '#fff0a8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-14, -8);
      ctx.lineTo(-26, 2);
      ctx.lineTo(-32, 14);
      if (hpRatio < 0.38) {
        ctx.moveTo(12, -10);
        ctx.lineTo(24, 4);
        ctx.lineTo(30, 16);
        ctx.moveTo(0, -25);
        ctx.lineTo(4, -36);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 冰首头盔与面甲
    ctx.fillStyle = lg(ctx, -28, -144, 28, -108, [[0, '#4d88ad'], [1, '#1d3f5e']]);
    ctx.strokeStyle = INK_ICE;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-28, -136);
    ctx.lineTo(0, -146);
    ctx.lineTo(28, -136);
    ctx.lineTo(23, -112);
    ctx.lineTo(0, -105);
    ctx.lineTo(-23, -112);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 冰须胡子（7 根错落冰凌从下颌垂下）
    const icicleLens = [16, 23, 29, 34, 29, 23, 16];
    for (let i = 0; i < 7; i++) {
      const ix = (i - 3) * 6.5;
      const topY = -111 + Math.abs(i - 3) * 0.8;
      ctx.fillStyle = lg(ctx, ix - 3, topY, ix + 3, topY + 30, [[0, '#e5fbff'], [1, '#78c8e8']]);
      poly(ctx, [[ix - 3.4, topY], [ix + 3.4, topY], [ix + 0.3, topY + icicleLens[i]]]);
      ctx.fill();
    }

    // 发光怒目与冰眉骨
    ctx.fillStyle = '#ffcf68';
    poly(ctx, [[-19, -131], [-5, -125], [-17, -123]]);
    ctx.fill();
    poly(ctx, [[19, -131], [5, -125], [17, -123]]);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ell(ctx, -13, -127.5, 1.8, 1.4);
    ctx.fill();
    ell(ctx, 13, -127.5, 1.8, 1.4);
    ctx.fill();
    ctx.strokeStyle = '#122b43';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-22, -135);
    ctx.lineTo(-4, -128);
    ctx.moveTo(22, -135);
    ctx.lineTo(4, -128);
    ctx.stroke();

    // 镶琥珀宝钻的王冠金箍
    ctx.fillStyle = lg(ctx, -30, 0, 30, 0, [[0, '#f2c66d'], [0.5, '#b88635'], [1, '#6f4e1f']]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    poly(ctx, [[-30, -138], [30, -138], [27, -146], [-27, -146]]);
    ctx.fill();
    ctx.stroke();
    [-15, 0, 15].forEach((gx) => {
      ctx.fillStyle = '#e8912b';
      poly(ctx, [[gx, -146], [gx + 3.5, -142], [gx, -138], [gx - 3.5, -142]]);
      ctx.fill();
    });

    // 七根半透冰冠尖塔
    const crownSpikes = [
      [-27, -145, 26, 6.5, -0.26],
      [-18, -147, 34, 7.5, -0.17],
      [-9, -148, 28, 7, -0.08],
      [0, -149, 45, 9, 0],
      [9, -148, 28, 7, 0.08],
      [18, -147, 34, 7.5, 0.17],
      [27, -145, 26, 6.5, 0.26]
    ];
    for (const [x, y, len, w, a] of crownSpikes) {
      crystalSpike(ctx, x, y, len, w, a, 'rgba(226, 252, 255, 0.95)', 'rgba(126, 216, 246, 0.92)');
    }

    ctx.restore(); // breathe

    // 硬直提示金环与符文
    if (b.state === 'recover') {
      ctx.save();
      ctx.strokeStyle = '#ffbe55';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 9]);
      ctx.lineDashOffset = -t * 60;
      ell(ctx, 0, 6, 102, 58);
      ctx.stroke();
      ctx.restore();
      this.queueGlow(b.x, b.y - 58, 85, 'amber', 0.55 + Math.sin(t * 10) * 0.2);
    } else {
      this.queueGlow(b.x, b.y - 58, 62, 'amber', 0.32);
    }

    ctx.restore();
  };
})();
