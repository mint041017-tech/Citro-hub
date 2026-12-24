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

  function crystalSpike(ctx, x, y, len, wid, angle, colA, colB) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle || 0);
    ctx.fillStyle = colA;
    poly(ctx, [[-wid, 0], [-wid * 0.45, -len * 0.68], [0, -len], [0, 0]]);
    ctx.fill();
    ctx.fillStyle = colB;
    poly(ctx, [[0, 0], [0, -len], [wid * 0.5, -len * 0.65], [wid, 0]]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(25, 74, 104, 0.72)';
    ctx.lineWidth = 1.2;
    poly(ctx, [[-wid, 0], [-wid * 0.45, -len * 0.68], [0, -len], [wid * 0.5, -len * 0.65], [wid, 0]]);
    ctx.stroke();
    ctx.restore();
  }

  // 2x 高清离屏烘焙：只执行一次，之后每帧 drawImage
  function bake(w, h, ax, ay, fn) {
    const c = document.createElement('canvas');
    c.width = w * 2;
    c.height = h * 2;
    const ctx = c.getContext('2d');
    ctx.scale(2, 2);
    ctx.translate(ax, ay);
    fn(ctx);
    return { c, w, h, ax, ay };
  }

  function blit(ctx, sp, x, y) {
    ctx.drawImage(sp.c, x - sp.ax, y - sp.ay, sp.w, sp.h);
  }

  let cache = null;
  function getCache() {
    if (cache) return cache;

    // 高光煤块（眼睛、肚子扣子共用预烘焙小精灵）
    const coalEye = bake(12, 12, 6, 6, (ctx) => {
      ctx.fillStyle = '#1c2b37';
      poly(ctx, [[-3.5, -2.4], [-1.2, -4], [2.8, -3.2], [3.8, 0.6], [1.4, 3.4], [-2.4, 2.8]]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(125, 160, 182, 0.65)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-3, -2.5);
      ctx.lineTo(-1.2, -3.7);
      ctx.lineTo(2, -3.1);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ell(ctx, -1.3, -1.5, 1.05, 0.85, -0.3);
      ctx.fill();
    });

    // 胡萝卜圆锥鼻（纵向渐变模拟圆润截面 + 脊纹）
    const carrot = bake(28, 16, 5, 8, (ctx) => {
      ctx.fillStyle = lg(ctx, 0, -4.2, 0, 4.2, [[0, '#ffc64f'], [0.38, '#ff9a2e'], [1, '#cf5d14']]);
      ctx.strokeStyle = '#9b420c';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(-1, -4.1);
      ctx.bezierCurveTo(6, -4.3, 14, -1.8, 20, 0);
      ctx.bezierCurveTo(14, 2.2, 6, 4.3, -1, 4.1);
      ctx.quadraticCurveTo(-2.6, 0, -1, -4.1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(150, 60, 12, 0.55)';
      ctx.lineWidth = 0.9;
      [5, 10, 14].forEach((x, i) => {
        const h = 3.2 - i * 0.65;
        ctx.beginPath();
        ctx.moveTo(x, -h);
        ctx.quadraticCurveTo(x + 1, 0, x, h);
        ctx.stroke();
      });
      ctx.strokeStyle = 'rgba(255, 240, 190, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(1, -2.4);
      ctx.lineTo(12, -1.2);
      ctx.stroke();
    });

    const wispBase = (elite) => bake(120, 140, 60, 108, (ctx) => {
      // 两只圆雪球小脚
      [-1, 1].forEach((s) => {
        ctx.fillStyle = lg(ctx, 0, 6, 0, 15, [[0, '#f7fdff'], [1, '#b2d9ea']]);
        ctx.strokeStyle = '#68a3c0';
        ctx.lineWidth = 1.2;
        ell(ctx, s * 8, 10.5, 6, 4.2);
        ctx.fill();
        ctx.stroke();
      });

      // 立体圆润雪身（左上暖白高光、右下冰蓝反光）
      ctx.fillStyle = rg(ctx, -5, -5, 24, [[0, '#ffffff'], [0.45, '#f4fbff'], [0.8, '#d3ebf7'], [1, '#a4cfe4']]);
      ctx.strokeStyle = '#5f9ebb';
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.moveTo(0, -12.5);
      ctx.bezierCurveTo(10, -13, 18, -5, 17, 3);
      ctx.bezierCurveTo(16.5, 11, 10, 14.5, 0, 14.5);
      ctx.bezierCurveTo(-10, 14.5, -16.5, 11, -17, 3);
      ctx.bezierCurveTo(-18, -5, -10, -13, 0, -12.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 雪面微光细粒
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      [[-9, -4], [-12, 2], [-6, 8], [5, -6], [10, 4]].forEach(([x, y]) => {
        ell(ctx, x, y, 0.85, 0.85);
        ctx.fill();
      });

      // 煤块肚扣
      blit(ctx, coalEye, -0.8, 2.5);
      blit(ctx, coalEye, 0.8, 9);

      // 针织围巾（贴合颈部弧度的毛线圈 + 侧结 + 带条纹流苏的巾尾）
      ctx.fillStyle = lg(ctx, -14, -9, 14, -2, [[0, '#ef6348'], [0.6, '#d6432d'], [1, '#aa2b1b']]);
      ctx.strokeStyle = '#7d2214';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-13.5, -9.5);
      ctx.quadraticCurveTo(0, -5, 13.5, -9.5);
      ctx.lineTo(14.5, -3.5);
      ctx.quadraticCurveTo(0, 1, -14.5, -3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 210, 190, 0.4)';
      ctx.lineWidth = 0.8;
      for (let rx = -10; rx <= 10; rx += 2.8) {
        ctx.beginPath();
        ctx.moveTo(rx, -7.5);
        ctx.lineTo(rx, -3.2);
        ctx.stroke();
      }
      // 巾尾
      ctx.fillStyle = lg(ctx, 8, 0, 16, 12, [[0, '#d94a32'], [1, '#b5301e']]);
      ctx.strokeStyle = '#7d2214';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(8, -3);
      ctx.lineTo(14, -3.5);
      ctx.quadraticCurveTo(15, 4, 16, 10);
      ctx.lineTo(10.5, 11);
      ctx.quadraticCurveTo(9.5, 4, 8, -3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#fff0d6';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(10.8, 7);
      ctx.lineTo(15.2, 6.6);
      ctx.moveTo(11.2, 8.8);
      ctx.lineTo(15.4, 8.4);
      ctx.stroke();
      ctx.strokeStyle = '#b5301e';
      ctx.lineWidth = 1;
      [11.5, 13.2, 15].forEach((fx) => {
        ctx.beginPath();
        ctx.moveTo(fx, 10.6);
        ctx.lineTo(fx + 0.3, 13);
        ctx.stroke();
      });
      // 侧结
      ctx.save();
      ctx.translate(10, -4.5);
      ctx.rotate(0.3);
      ctx.fillStyle = '#d84630';
      ctx.strokeStyle = '#7d2214';
      ctx.lineWidth = 1;
      rr(ctx, -4.2, -4, 8.4, 8, 3);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // 圆脑袋与浅腮红、煤粒微笑
      ctx.fillStyle = rg(ctx, -4, -25, 18, [[0, '#ffffff'], [0.55, '#f5fcff'], [1, '#b3dcee']]);
      ctx.strokeStyle = '#66a2c1';
      ctx.lineWidth = 1.3;
      ell(ctx, 0, -21, 13, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(240, 128, 112, 0.34)';
      ell(ctx, -7.2, -17, 2.5, 1.6);
      ctx.fill();
      ell(ctx, 7.2, -17, 2.5, 1.6);
      ctx.fill();
      ctx.fillStyle = '#263947';
      [[-4, -12.6], [-2, -11.6], [0, -11.3], [2, -11.6], [4, -12.6]].forEach(([x, y]) => {
        ell(ctx, x, y, 0.8, 0.8);
        ctx.fill();
      });

      if (!elite) {
        // 歪戴橘红针织小绒帽
        ctx.save();
        ctx.translate(0, -29);
        ctx.rotate(-0.15);
        ctx.fillStyle = lg(ctx, -12, -18, 12, 0, [[0, '#ee6649'], [0.5, '#d4462f'], [1, '#a62c1c']]);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(-13, 0);
        ctx.bezierCurveTo(-14, -14, -4, -18, 0, -17);
        ctx.bezierCurveTo(9, -18, 14, -12, 13, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 182, 150, 0.4)';
        ctx.lineWidth = 0.95;
        for (let col = -1; col <= 1; col++) {
          for (let row = 0; row < 2; row++) {
            const vx = col * 5.5;
            const vy = -13 + row * 4.5;
            ctx.beginPath();
            ctx.moveTo(vx - 2, vy - 1.4);
            ctx.lineTo(vx, vy + 0.8);
            ctx.lineTo(vx + 2, vy - 1.4);
            ctx.stroke();
          }
        }
        // 绒球
        ctx.fillStyle = '#e3d2b2';
        [[-8.5, -16.5], [-5.5, -17], [-7, -15]].forEach(([px, py]) => {
          ell(ctx, px, py, 3.6, 3.4);
          ctx.fill();
        });
        ctx.fillStyle = '#fffaf0';
        ell(ctx, -7, -16.6, 3.6, 3.3);
        ctx.fill();
        // 罗纹翻边
        ctx.fillStyle = lg(ctx, 0, -3.5, 0, 3, [[0, '#fff8e8'], [1, '#e3d1b0']]);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.2;
        rr(ctx, -14, -3.2, 28, 6.2, 3);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#c4ae87';
        ctx.lineWidth = 0.9;
        for (let rx = -10.5; rx <= 10.5; rx += 2.6) {
          ctx.beginPath();
          ctx.moveTo(rx, -2.5);
          ctx.lineTo(rx, 2.2);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // 精英金枝宝石冠
        ctx.fillStyle = lg(ctx, -13, -46, 13, -27, [[0, '#ffe38a'], [0.5, '#f0b43c'], [1, '#b57414']]);
        ctx.strokeStyle = '#7a4b0c';
        ctx.lineWidth = 1.2;
        poly(ctx, [[-12, -28], [-13, -43], [-6, -35], [-3, -46], [0, -36], [4, -45], [7, -35], [13, -42], [12, -28]]);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = lg(ctx, 0, -33, 0, -27, [[0, '#ffd86e'], [1, '#c5841c']]);
        rr(ctx, -12.5, -32, 25, 5, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#d9402e';
        [-6, 0, 6].forEach((gx) => {
          poly(ctx, [[gx, -31.5], [gx + 2, -29.5], [gx, -27.5], [gx - 2, -29.5]]);
          ctx.fill();
        });
      }
    });

    const shooterRobe = (elite) => bake(120, 140, 60, 104, (ctx) => {
      const robe = lg(ctx, -18, -28, 18, 18, elite
        ? [[0, '#d5c2ff'], [0.45, '#8a68d6'], [1, '#412675']]
        : [[0, '#9beeff'], [0.45, '#45b4da'], [1, '#1c587e']]);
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

      ctx.strokeStyle = 'rgba(215, 248, 255, 0.28)';
      ctx.lineWidth = 1.2;
      [-10, 0, 10].forEach((fx) => {
        ctx.beginPath();
        ctx.moveTo(fx * 0.5, 2);
        ctx.quadraticCurveTo(fx, 8, fx * 1.15, 12);
        ctx.stroke();
      });

      // 霜绒毛帽边
      ctx.fillStyle = '#dff8ff';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI + (i / 8) * Math.PI;
        ell(ctx, Math.cos(a) * 13.5, -6 + Math.sin(a) * 11, 3.1, 3);
        ctx.fill();
      }

      // 两侧冰晶手套
      [-1, 1].forEach((s) => {
        ctx.fillStyle = lg(ctx, s * 22, -6, s * 22, 5, [[0, '#e6fcff'], [1, '#69c8e6']]);
        ctx.strokeStyle = INK_ICE;
        ctx.lineWidth = 1.1;
        ell(ctx, s * 21, -1, 4.5, 5);
        ctx.fill();
        ctx.stroke();
      });
    });

    const shooterRing = bake(90, 40, 45, 20, (ctx) => {
      ctx.strokeStyle = 'rgba(130, 232, 255, 0.38)';
      ctx.lineWidth = 1.6;
      ell(ctx, 0, 0, 26, 10);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(130, 232, 255, 0.2)';
      ell(ctx, 0, 0, 20, 7);
      ctx.stroke();
    });

    const orbitShard = bake(24, 28, 12, 14, (ctx) => {
      crystalSpike(ctx, 0, 5, 11, 3.6, 0, '#dcfcff', '#6ed6f2');
    });

    const chargerBody = (elite, stridePhase) => bake(170, 130, 80, 64, (ctx) => {
      const r = elite ? 32 : 26;
      const strideT = stridePhase * Math.PI;
      const legOffsets = [[-r * 0.5, -11], [-r * 0.5, 11], [r * 0.4, -12], [r * 0.4, 12]];
      legOffsets.forEach(([lx, ly], i) => {
        const step = Math.sin(strideT + (i % 2 === 0 ? 0 : Math.PI)) * 4;
        ctx.fillStyle = '#233d54';
        ctx.strokeStyle = INK_ICE;
        ctx.lineWidth = 1.1;
        rr(ctx, lx + step - 4, ly - 3.5, 9, 7, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#132636';
        ctx.fillRect(lx + step + 1, ly - 3, 3, 6);
      });

      ctx.fillStyle = '#8fb6cb';
      ell(ctx, -1, 0, r * 1.02, r * 0.88);
      ctx.fill();

      for (let i = 0; i < 3; i++) {
        const px = -r * 0.52 + i * r * 0.46;
        const grad = lg(ctx, px, -r * 0.8, px + 14, r * 0.7,
          elite
            ? [[0, '#8c78cc'], [0.5, '#5a4694'], [1, '#342359']]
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
        ctx.strokeStyle = 'rgba(215, 248, 255, 0.5)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(px - 7, -r * 0.6);
        ctx.quadraticCurveTo(px + 4, -r * 0.78, px + 12, -r * 0.45);
        ctx.stroke();
        ctx.fillStyle = '#d5f6ff';
        [-r * 0.5, r * 0.5].forEach((ry) => {
          ell(ctx, px + 3, ry, 1.5, 1.5);
          ctx.fill();
        });
      }

      for (let i = -2; i <= 2; i++) {
        crystalSpike(ctx, -5 - Math.abs(i) * 3.5, i * 8, 18 - Math.abs(i) * 3, 4.2, -Math.PI / 2 + i * 0.12, '#e6fdff', '#7fdaf5');
      }

      ctx.fillStyle = elite ? '#4e3a80' : '#285273';
      ctx.strokeStyle = INK_ICE;
      ctx.lineWidth = 1.6;
      poly(ctx, [[r * 0.5, -16], [r * 0.98, -11], [r * 1.02, 0], [r * 0.98, 11], [r * 0.5, 16]]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#3f6783';
      ell(ctx, r * 0.98, 0, 5, 7.5);
      ctx.fill();
      ctx.fillStyle = '#14293b';
      ell(ctx, r * 1.03, -2.6, 1.4, 1.8);
      ctx.fill();
      ell(ctx, r * 1.03, 2.6, 1.4, 1.8);
      ctx.fill();

      // 象牙獠牙
      [-1, 1].forEach((s) => {
        ctx.fillStyle = lg(ctx, r * 0.68, 0, r * 1.6, 0, [[0, '#d4c8ad'], [0.5, '#fff8e8'], [1, '#ffffff']]);
        ctx.strokeStyle = '#4d4436';
        ctx.lineWidth = 1.2;
        poly(ctx, [[r * 0.68, s * 11], [r * 1.56, s * 0.5], [r * 0.64, s * 5]]);
        ctx.beginPath();
        ctx.moveTo(r * 0.68, s * 11);
        ctx.quadraticCurveTo(r * 1.68, s * 19, r * 1.56, s * 0.5);
        ctx.quadraticCurveTo(r * 1.28, s * 9, r * 0.64, s * 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });

      // 深色眼窝（眼睛动态画）
      ctx.fillStyle = '#102537';
      ell(ctx, r * 0.68, -10.5, 3.6, 3.2);
      ctx.fill();
      ell(ctx, r * 0.68, 10.5, 3.6, 3.2);
      ctx.fill();
      ctx.strokeStyle = '#14293b';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(r * 0.52, -14.5);
      ctx.lineTo(r * 0.78, -11);
      ctx.moveTo(r * 0.52, 14.5);
      ctx.lineTo(r * 0.78, 11);
      ctx.stroke();
    });

    cache = {
      wisp: [wispBase(false), wispBase(true)],
      coalEye,
      carrot,
      shooter: [shooterRobe(false), shooterRobe(true)],
      shooterRing,
      orbitShard,
      charger: [chargerBody(false, 0), chargerBody(false, 1), chargerBody(true, 0), chargerBody(true, 1)]
    };
    return cache;
  }

  P.drawEnemy = function (e, game) {
    const ctx = this.ctx;
    const C = getCache();
    const t = this.time + e.seed;
    const sc = e.spawnScale;
    const p = game ? game.player : null;

    ctx.save();

    if (e.kind === 'wisp') {
      const hop = Math.max(0, Math.sin(e.hopPhase));
      const squashX = 1 + Math.cos(e.hopPhase) * 0.06;
      const squashY = 1 - Math.cos(e.hopPhase) * 0.06;
      const yOff = -hop * 12;
      const lookX = W.clamp(Math.cos(e.angle || 0) * 3.6, -3.6, 3.6);
      const lookY = W.clamp(Math.sin(e.angle || 0) * 2, -2, 2);
      if (lookX > 1.1) e.faceDir = 1;
      else if (lookX < -1.1) e.faceDir = -1;
      const faceDir = e.faceDir || 1;
      const nearDash = p && p.isDashing && W.dist2(p.x, p.y, e.x, e.y) < 200 * 200;

      ctx.fillStyle = 'rgba(13, 42, 66, 0.22)';
      ell(ctx, e.x, e.y + 11, (22 - hop * 4.5) * sc, (8.5 - hop * 2) * sc);
      ctx.fill();
      if (e.elite) this.queueGlow(e.x, e.y - 14, 66, 'violet', 0.46);

      ctx.save();
      ctx.translate(e.x, e.y + yOff);
      ctx.scale(squashX * sc, squashY * sc);
      ctx.rotate(Math.sin(e.hopPhase) * 0.075);

      // 分叉树枝手（先于身体绘制，枝根自然埋在雪身里）
      ctx.strokeStyle = '#5e3f2a';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const s of [-1, 1]) {
        const sx = s * 14;
        const sy = 1;
        const tx = s * 27;
        const ty = -11 + Math.sin(t * 6.5 + s * 1.7) * 3.5;
        const mx = sx + (tx - sx) * 0.55;
        const my = sy + (ty - sy) * 0.55;
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.moveTo(mx, my);
        ctx.lineTo(mx + s * 1.5, my - 7);
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - s * 4.5, ty - 5);
      }
      ctx.stroke();
      ctx.fillStyle = '#f6fcff';
      ell(ctx, -27, -12 + Math.sin(t * 6.5 - 1.7) * 3.5, 2.2, 1.3);
      ctx.fill();
      ell(ctx, 27, -12 + Math.sin(t * 6.5 + 1.7) * 3.5, 2.2, 1.3);
      ctx.fill();

      blit(ctx, C.wisp[e.elite ? 1 : 0], 0, 0);

      // 高光煤块眼（随视线移动，零渐变）
      const ex = lookX * 0.85, ey = lookY * 0.6;
      blit(ctx, C.coalEye, -4.7 + ex, -19.5 + ey);
      blit(ctx, C.coalEye, 4.7 + ex, -19.5 + ey);

      // 立体胡萝卜鼻（随朝向左右翻转）
      const nx = lookX * 0.65;
      const ny = -15.8 + lookY * 0.4;
      ctx.fillStyle = 'rgba(65, 105, 130, 0.22)';
      ell(ctx, nx + faceDir * 2, ny + 1.6, 4, 2.8);
      ctx.fill();
      ctx.save();
      ctx.translate(nx, ny);
      ctx.scale(faceDir * 0.9, 0.9);
      ctx.drawImage(C.carrot.c, -C.carrot.ax, -C.carrot.ay, C.carrot.w, C.carrot.h);
      ctx.restore();

      if (nearDash) {
        ctx.fillStyle = '#f1fafe';
        ell(ctx, lookX * 0.3, -11.6, 3.8, 3);
        ctx.fill();
        ctx.fillStyle = '#1f313e';
        ell(ctx, lookX * 0.3, -11.4, 2, 2.3);
        ctx.fill();
      }
      ctx.restore();
    } else if (e.kind === 'shooter') {
      const bob = Math.sin(t * 3.2) * 5;
      const lookX = Math.cos(e.angle || 0) * 2.5;

      ctx.fillStyle = 'rgba(12, 44, 74, 0.2)';
      ell(ctx, e.x, e.y + 14, 20 * sc, 7 * sc);
      ctx.fill();
      blit(ctx, C.shooterRing, e.x, e.y + 14);
      if (e.elite) this.queueGlow(e.x, e.y + bob - 10, 78, 'violet', 0.4);
      else this.queueGlow(e.x, e.y + bob - 10, 66, 'cyan', 0.36);

      ctx.save();
      ctx.translate(e.x, e.y + bob - 8);
      ctx.scale(sc, sc);

      // 幽魂雾尾（两条宽线即可）
      const wave = Math.sin(t * 5) * 5;
      ctx.strokeStyle = 'rgba(110, 218, 246, 0.68)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-8, 10);
      ctx.quadraticCurveTo(-10 + wave, 22, -6 - wave * 0.5, 31);
      ctx.moveTo(8, 10);
      ctx.quadraticCurveTo(10 - wave, 22, 6 + wave * 0.5, 31);
      ctx.stroke();

      blit(ctx, C.shooter[e.elite ? 1 : 0], 0, 0);

      // 帽内深空与发光眼（纯色椭圆，零渐变）
      ctx.fillStyle = '#0d263d';
      ell(ctx, 0, -7, 11.2, 9.2);
      ctx.fill();
      ctx.fillStyle = e.elite ? '#ffd97a' : '#b9f6ff';
      ell(ctx, -4.5 + lookX * 0.5, -7, 2.2, 3.5, -0.25);
      ctx.fill();
      ell(ctx, 4.5 + lookX * 0.5, -7, 2.2, 3.5, 0.25);
      ctx.fill();

      // 环绕冰晶（精灵旋转绘制）
      for (let i = 0; i < 3; i++) {
        const a = t * 1.8 + (i / 3) * W.TAU;
        const ox = Math.cos(a) * 28;
        const oy = -4 + Math.sin(a) * 9;
        ctx.save();
        ctx.translate(ox, oy);
        ctx.rotate(Math.sin(a) * 0.4);
        blit(ctx, C.orbitShard, 0, 0);
        ctx.restore();
      }

      // 蓄力冰弹：复用预渲染光晕，不新建径向渐变
      if (e.shootCd < 0.6) {
        const chargeR = 5 + (0.6 - e.shootCd) * 18;
        const mx = Math.cos(e.aimAngle) * 25;
        const my = Math.sin(e.aimAngle) * 22 - 4;
        ctx.drawImage(this.glows.cyan, mx - chargeR * 1.8, my - chargeR * 1.8, chargeR * 3.6, chargeR * 3.6);
        ctx.fillStyle = '#e8fdff';
        ell(ctx, mx, my, chargeR * 0.52, chargeR * 0.52);
        ctx.fill();
      }
      ctx.restore();
    } else {
      const shake = e.state === 'windup' ? Math.sin(t * 65) * 2 : 0;
      const r = e.elite ? 35 : 27;
      ctx.fillStyle = 'rgba(10, 34, 56, 0.3)';
      ell(ctx, e.x + 2, e.y + 14, r * 1.2 * sc, r * 0.52 * sc);
      ctx.fill();

      const strideFrame = Math.floor(t * (e.state === 'charge' ? 12 : 6)) % 2;
      const spIndex = (e.elite ? 2 : 0) + strideFrame;
      ctx.save();
      ctx.translate(e.x + shake, e.y);
      ctx.scale(sc, sc);
      ctx.rotate(e.angle || 0);
      blit(ctx, C.charger[spIndex], 0, 0);

      const rr0 = e.elite ? 32 : 26;
      ctx.fillStyle = e.state === 'windup' || e.state === 'charge' ? '#ff7848' : '#8deeff';
      ell(ctx, rr0 * 0.68, -10.5, 2.6, 2.2);
      ctx.fill();
      ell(ctx, rr0 * 0.68, 10.5, 2.6, 2.2);
      ctx.fill();
      if (e.state === 'windup' || e.state === 'charge') {
        ctx.drawImage(this.glows.red, rr0 * 0.68 - 22, -10.5 - 22, 44, 44);
        ctx.drawImage(this.glows.red, rr0 * 0.68 - 22, 10.5 - 22, 44, 44);
        const puff = (t * 8) % 1;
        ctx.fillStyle = 'rgba(235, 251, 255, 0.55)';
        ell(ctx, rr0 * 1.2 + puff * 14, -4, 3 + puff * 3, 2.5 + puff * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();

    if (e.hp < e.maxHp && e.hp > 0) {
      ctx.save();
      ctx.translate(e.x, e.y - e.r - 34);
      ctx.fillStyle = 'rgba(9, 26, 44, 0.72)';
      rr(ctx, -21, -3.5, 42, 7, 3.5);
      ctx.fill();
      ctx.fillStyle = e.elite ? '#ffbe55' : '#9ceeff';
      ctx.fillRect(-19.5, -2, 39 * W.clamp(e.hp / e.maxHp, 0, 1), 4);
      ctx.restore();
    }
  };
})();
