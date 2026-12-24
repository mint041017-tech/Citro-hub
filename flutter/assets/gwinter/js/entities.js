(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});

  W.Player = class Player {
    constructor() {
      this.resetForRun();
    }

    resetForRun() {
      this.kind = 'player';
      this.x = 0;
      this.y = 150;
      this.vx = 0;
      this.vy = 0;
      this.r = 21;
      this.angle = -Math.PI / 2;
      this.maxHp = 100;
      this.hp = 100;
      this.speedMult = 1;
      this.accelMult = 1;
      this.magnetRadius = 145;
      this.depositRadius = 160;
      this.dashMax = 2;
      this.dashRecharge = 2.25;
      this.dashDamage = 2;
      this.dashRadius = 52;
      this.pulseDamage = 3;
      this.pulseRadius = 220;
      this.pulseCooldownMax = 4.8;
      this.echoPulse = 0;
      this.sparkBloom = 0;
      this.shieldInterval = 0;
      this.shieldReady = false;
      this.shieldTimer = 0;
      this.beaconBeams = 0;
      this.emberHealBonus = 0;
      this.scoreMult = 1;

      this.carried = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.maxCombo = 0;

      this.dashCharges = this.dashMax;
      this.dashProgress = 0;
      this.dashTime = 0;
      this.dashDuration = 0.22;
      this.dashDirX = 0;
      this.dashDirY = -1;
      this.dashHitSet = new Set();
      this.invuln = 0;
      this.pulseCd = 0;
      this.hitFlash = 0;
      this.afterimages = [];
      this.afterimageTimer = 0;

      this.lastTrackX = this.x;
      this.lastTrackY = this.y;
      this.turnSprayAcc = 0;
      this.lanternAngle = 0;
      this.lanternVel = 0;
      this.time = 0;
      this.scarf = [];
      this.blinkOffset = Math.random() * 3.5;
      for (let i = 0; i < 9; i++) {
        const sx = this.x - i * 8;
        const sy = this.y - 29;
        this.scarf.push({ x: sx, y: sy, px: sx, py: sy });
      }
    }

    get mult() {
      return W.multForCombo(this.combo);
    }

    get isDashing() {
      return this.dashTime > 0;
    }

    heal(amount) {
      if (amount <= 0) return;
      this.hp = Math.min(this.maxHp, this.hp + amount);
    }

    tryDash(game) {
      if (this.dashCharges <= 0 || this.dashTime > 0.06 || game.state !== 'playing') return false;
      const input = game.getMoveInput();
      let dx = input.x;
      let dy = input.y;
      if (Math.hypot(dx, dy) < 0.15) {
        dx = Math.cos(this.angle);
        dy = Math.sin(this.angle);
      }
      const len = Math.hypot(dx, dy) || 1;
      this.dashDirX = dx / len;
      this.dashDirY = dy / len;
      this.angle = Math.atan2(this.dashDirY, this.dashDirX);
      this.dashCharges--;
      this.dashTime = this.dashDuration;
      this.invuln = Math.max(this.invuln, 0.32);
      this.dashHitSet.clear();
      this.vx = this.dashDirX * 860;
      this.vy = this.dashDirY * 860;
      game.audio.dash();
      game.burstParticles(this.x, this.y, 18, 'flame', 210);
      game.burstParticles(this.x, this.y, 12, 'snow', 150);
      game.shake(3.5);
      return true;
    }

    tryPulse(game) {
      if (this.pulseCd > 0 || game.state !== 'playing') return false;
      this.pulseCd = this.pulseCooldownMax;
      game.executePulse(this.x, this.y, this.pulseRadius, this.pulseDamage, 1);
      if (this.echoPulse > 0) {
        game.addDelayedPulse(0.55, this.pulseRadius * 0.78, this.pulseDamage * 0.8, this);
      }
      return true;
    }

    hurt(amount, srcX, srcY, game) {
      if (this.invuln > 0 || this.dashTime > 0 || game.state !== 'playing') return false;
      if (this.shieldReady) {
        this.shieldReady = false;
        this.shieldTimer = 0;
        this.invuln = 1.0;
        game.onShieldBreak();
        return false;
      }
      this.hp -= amount;
      this.invuln = 1.05;
      this.hitFlash = 0.4;
      this.combo = Math.floor(this.combo * 0.45);
      this.comboTimer = Math.min(this.comboTimer, 1.4);
      const dropCount = Math.min(this.carried, Math.ceil(this.carried * 0.26));
      if (dropCount > 0) {
        this.carried -= dropCount;
        game.scatterEmbers(this.x, this.y, dropCount, 0.85);
      }
      const dx = this.x - srcX;
      const dy = this.y - srcY;
      const len = Math.hypot(dx, dy) || 1;
      this.vx = (dx / len) * 390;
      this.vy = (dy / len) * 390;
      game.onPlayerHurt(amount);
      if (this.hp <= 0) {
        this.hp = 0;
        game.triggerEnd(false);
      }
      return true;
    }

    update(dt, game) {
      this.time += dt;
      this.invuln = Math.max(0, this.invuln - dt);
      this.pulseCd = Math.max(0, this.pulseCd - dt);
      this.hitFlash = Math.max(0, this.hitFlash - dt);

      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) {
          this.combo = 0;
          this.comboTimer = 0;
        }
      }

      if (this.dashCharges < this.dashMax) {
        this.dashProgress += dt;
        if (this.dashProgress >= this.dashRecharge) {
          this.dashProgress = 0;
          this.dashCharges++;
          if (this.dashCharges >= this.dashMax) this.dashProgress = 0;
        }
      } else {
        this.dashProgress = 0;
      }

      if (this.shieldInterval > 0 && !this.shieldReady) {
        this.shieldTimer += dt;
        if (this.shieldTimer >= this.shieldInterval) {
          this.shieldReady = true;
          this.shieldTimer = 0;
          game.floatText(this.x, this.y - 68, '极光护盾', '#c8f7e8', 13);
        }
      }

      const prevAngle = this.angle;
      if (this.dashTime > 0) {
        this.dashTime -= dt;
        const dashSpeed = 880 * (0.85 + 0.15 * Math.max(0, this.dashTime / this.dashDuration));
        this.vx = this.dashDirX * dashSpeed;
        this.vy = this.dashDirY * dashSpeed;
        this.afterimageTimer -= dt;
        if (this.afterimageTimer <= 0) {
          this.afterimageTimer = 0.03;
          this.afterimages.push({ x: this.x, y: this.y, angle: this.angle, life: 0.24, maxLife: 0.24 });
        }
        game.handleDashHits();
        if (Math.random() < 0.85) game.spawnTrailFlame(this.x, this.y);
      } else {
        const input = game.getMoveInput();
        const mag = Math.min(1, Math.hypot(input.x, input.y));
        const maxSpeed = 330 * this.speedMult;
        const tx = input.x * maxSpeed;
        const ty = input.y * maxSpeed;
        const responsiveness = (mag > 0.05 ? 4.6 : 2.35) * this.accelMult;
        const blend = 1 - Math.exp(-responsiveness * dt);
        const oldVx = this.vx;
        const oldVy = this.vy;
        this.vx += (tx - this.vx) * blend;
        this.vy += (ty - this.vy) * blend;

        // 风雪推力
        this.vx += game.windX * dt * 0.85;
        this.vy += game.windY * dt * 0.85;

        const speed = Math.hypot(this.vx, this.vy);
        if (speed > 24) {
          const targetAngle = Math.atan2(this.vy, this.vx);
          this.angle += W.angleDiff(this.angle, targetAngle) * Math.min(1, dt * 12);
        } else if (mag > 0.15) {
          this.angle += W.angleDiff(this.angle, Math.atan2(input.y, input.x)) * Math.min(1, dt * 10);
        }

        // 急转溅起雪沫
        const turnRate = Math.abs(W.angleDiff(prevAngle, this.angle)) / Math.max(dt, 0.001);
        if (speed > 170 && (turnRate > 2.6 || Math.hypot(this.vx - oldVx, this.vy - oldVy) > 240 * dt * 60 * 0.1)) {
          this.turnSprayAcc += dt * speed * 0.16;
          if (this.turnSprayAcc > 4) {
            this.turnSprayAcc = 0;
            game.spawnSnowSpray(this.x - Math.cos(this.angle) * 12, this.y - Math.sin(this.angle) * 12, speed * 0.35);
          }
        }
      }

      this.x += this.vx * dt;
      this.y += this.vy * dt;
      game.world.resolveObstacles(this, this.r);

      // 冰刀刻痕
      const moved = W.dist(this.x, this.y, this.lastTrackX, this.lastTrackY);
      if (moved > 9) {
        const dx = this.x - this.lastTrackX;
        const dy = this.y - this.lastTrackY;
        const nx = -dy / moved;
        const ny = dx / moved;
        game.world.addSkateTrack(this.lastTrackX, this.lastTrackY, this.x, this.y, nx, ny);
        this.lastTrackX = this.x;
        this.lastTrackY = this.y;
      }

      // 靠近冰晶簇自动采集
      for (const c of game.world.crystals) {
        if (c.charges <= 0 || c.harvestCd > 0) continue;
        if (W.dist2(this.x, this.y, c.x, c.y) < 52 * 52) {
          game.harvestCrystal(c, false);
        }
      }

      for (let i = this.afterimages.length - 1; i >= 0; i--) {
        this.afterimages[i].life -= dt;
        if (this.afterimages[i].life <= 0) this.afterimages.splice(i, 1);
      }

      this.updateLantern(dt);
      this.updateScarf(dt, game);
    }

    updateLantern(dt) {
      const target = -this.vx * 0.0018 * Math.cos(this.angle) - this.vy * 0.0018 * Math.sin(this.angle);
      this.lanternVel += ((target - this.lanternAngle) * 24 - this.lanternVel * 4.5) * dt;
      this.lanternAngle += this.lanternVel * dt;
    }

    updateScarf(dt, game) {
      const neckX = this.x - Math.cos(this.angle) * 3;
      const neckY = this.y - 29;
      const pts = this.scarf;
      pts[0].x = neckX;
      pts[0].y = neckY;
      const dscale = Math.min(2, Math.max(0.4, dt * 60));
      const damp = Math.pow(0.86, dscale);
      const windPushX = game.windX * 0.018;
      const windPushY = game.windY * 0.018;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i];
        const vx = (p.x - p.px) * damp;
        const vy = (p.y - p.py) * damp;
        p.px = p.x;
        p.py = p.y;
        const flutter = Math.sin(this.time * 11 - i * 0.85) * 22;
        p.x += vx - this.vx * dt * 1.25 + windPushX * dt * 60 + Math.cos(this.angle + Math.PI / 2) * flutter * dt;
        p.y += vy - this.vy * dt * 1.25 + windPushY * dt * 60 + 10 * dt + Math.sin(this.angle + Math.PI / 2) * flutter * dt;
      }
      for (let iter = 0; iter < 5; iter++) {
        pts[0].x = neckX;
        pts[0].y = neckY;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 0.001;
          const diff = (d - 8.5) / d;
          if (i === 1) {
            b.x -= dx * diff;
            b.y -= dy * diff;
          } else {
            a.x += dx * diff * 0.35;
            a.y += dy * diff * 0.35;
            b.x -= dx * diff * 0.65;
            b.y -= dy * diff * 0.65;
          }
        }
      }
    }
  };

  W.Enemy = class Enemy {
    constructor(kind, x, y, opts) {
      const o = opts || {};
      this.kind = kind;
      this.elite = Boolean(o.elite);
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.kvx = 0;
      this.kvy = 0;
      this.hitFlash = 0;
      this.time = Math.random() * 10;
      this.seed = Math.random() * 100;
      this.state = 'chase';
      this.stateTime = 0;
      this.aimAngle = 0;
      this.spawnScale = 0;
      this.dead = false;

      const hpMul = (o.hpScale || 1) * (this.elite ? 2.6 : 1);
      if (kind === 'wisp') {
        this.maxHp = Math.round(2 * hpMul);
        this.speed = (o.speedScale || 1) * (122 + Math.random() * 26) * (this.elite ? 0.95 : 1);
        this.r = this.elite ? 28 : 21;
        this.contactDamage = this.elite ? 20 : 15;
        this.emberDrops = this.elite ? 7 : 2 + (Math.random() < 0.5 ? 1 : 0);
        this.hopPhase = Math.random() * 6;
      } else if (kind === 'shooter') {
        this.maxHp = Math.round(3 * hpMul);
        this.speed = 98 * (o.speedScale || 1);
        this.r = this.elite ? 29 : 22;
        this.contactDamage = 14;
        this.emberDrops = this.elite ? 9 : 4;
        this.shootCd = 1.0 + Math.random() * 1.2;
        this.aimLocked = false;
      } else {
        this.maxHp = Math.round(5 * hpMul);
        this.speed = 104 * (o.speedScale || 1);
        this.r = this.elite ? 35 : 27;
        this.contactDamage = this.elite ? 24 : 18;
        this.emberDrops = this.elite ? 13 : 6;
        this.cd = 0.8 + Math.random() * 1.1;
      }
      this.hp = this.maxHp;
    }

    update(dt, game) {
      this.time += dt;
      this.hitFlash = Math.max(0, this.hitFlash - dt * 5);
      this.spawnScale = Math.min(1, this.spawnScale + dt * 3.5);
      this.kvx *= Math.exp(-8 * dt);
      this.kvy *= Math.exp(-8 * dt);

      const p = game.player;
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      const d = Math.hypot(dx, dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      let mx = 0;
      let my = 0;

      if (this.kind === 'wisp') {
        this.hopPhase += dt * 7.5;
        const hop = 0.58 + 0.42 * Math.max(0, Math.sin(this.hopPhase));
        const weave = Math.sin(this.time * 2.2 + this.seed) * 0.42;
        mx = (ux - uy * weave) * this.speed * hop;
        my = (uy + ux * weave) * this.speed * hop;
        this.angle = Math.atan2(my, mx);
      } else if (this.kind === 'shooter') {
        let radial = 0;
        if (d > 355) radial = 1;
        else if (d < 245) radial = -0.85;
        const strafe = Math.sin(this.seed) > 0 ? 0.55 : -0.55;
        mx = (ux * radial - uy * strafe) * this.speed;
        my = (uy * radial + ux * strafe) * this.speed;
        this.angle = Math.atan2(dy, dx);
        this.shootCd -= dt;
        if (this.shootCd <= 0.6 && !this.aimLocked) {
          this.aimAngle = Math.atan2(dy, dx);
          if (this.shootCd <= 0.18) this.aimLocked = true;
        }
        if (this.shootCd <= 0) {
          const speed = this.elite ? 330 : 305;
          game.spawnEnemyOrb(this.x + Math.cos(this.aimAngle) * 22, this.y + Math.sin(this.aimAngle) * 22, this.aimAngle, speed, this.elite);
          this.shootCd = (this.elite ? 1.85 : 2.25) + Math.random() * 0.5;
          this.aimLocked = false;
          game.burstParticles(this.x, this.y - 10, 6, 'ice', 90);
        }
      } else if (this.kind === 'charger') {
        if (this.state === 'chase') {
          mx = ux * this.speed;
          my = uy * this.speed;
          this.angle = Math.atan2(my, mx);
          this.cd -= dt;
          if (this.cd <= 0 && d < 540 && d > 80) {
            this.state = 'windup';
            this.stateTime = 0.88;
            this.aimAngle = Math.atan2(dy, dx);
            this.aimLocked = false;
          }
        } else if (this.state === 'windup') {
          this.stateTime -= dt;
          if (this.stateTime > 0.3) this.aimAngle = Math.atan2(dy, dx);
          this.angle = this.aimAngle;
          if (this.stateTime <= 0) {
            this.state = 'charge';
            this.stateTime = 0.62;
            game.burstParticles(this.x, this.y, 10, 'snow', 130);
          }
        } else if (this.state === 'charge') {
          this.stateTime -= dt;
          mx = Math.cos(this.aimAngle) * 630;
          my = Math.sin(this.aimAngle) * 630;
          if (Math.random() < 0.6) game.spawnSnowSpray(this.x, this.y, 80);
          if (Math.hypot(this.x, this.y) > W.WORLD_RADIUS - 62 || this.stateTime <= 0) {
            this.state = 'tired';
            this.stateTime = 0.95;
            if (Math.hypot(this.x, this.y) > W.WORLD_RADIUS - 70) game.shake(4);
          }
        } else if (this.state === 'tired') {
          this.stateTime -= dt;
          if (this.stateTime <= 0) {
            this.state = 'chase';
            this.cd = 1.75 + Math.random() * 0.6;
          }
        }
      }

      this.vx = mx + this.kvx;
      this.vy = my + this.kvy;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      game.world.resolveObstacles(this, this.r * 0.8);
    }

    damage(amount, game, angle, force, source) {
      if (this.dead || this.spawnScale < 0.35) return false;
      let dmg = amount;
      if (this.kind === 'charger' && this.state === 'tired') dmg *= 1.5;
      this.hp -= dmg;
      this.hitFlash = 1;
      if (angle !== undefined) {
        const resist = this.kind === 'charger' && this.state === 'charge' ? 0.3 : 1;
        this.kvx += Math.cos(angle) * (force || 240) * resist;
        this.kvy += Math.sin(angle) * (force || 240) * resist;
      }
      game.burstParticles(this.x, this.y - 8, 6, 'ice', 150);
      if (this.hp <= 0) {
        game.killEnemy(this, source || 'attack');
        return true;
      }
      return false;
    }
  };

  W.Boss = class Boss {
    constructor(x, y, scale) {
      this.kind = 'boss';
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.r = 62;
      const s = scale || 1;
      this.maxHp = Math.round(150 * s);
      this.slamDuration = 1.08;
      this.hp = this.maxHp;
      this.state = 'intro';
      this.stateTime = 2.2;
      this.patternIndex = 0;
      this.patterns = ['chase', 'volley', 'slam', 'chase', 'summon', 'volley', 'slam'];
      this.time = 0;
      this.hitFlash = 0;
      this.crownAngle = 0;
      this.volleyTimer = 0.8;
      this.volleyCount = 0;
      this.shardAngle = 0;
      this.slamX = x;
      this.slamY = y;
      this.landScale = 1;
      this.summoned = false;
      this.emberProgress = 0;
      this.dead = false;
    }

    nextState(game) {
      const name = this.patterns[this.patternIndex % this.patterns.length];
      this.patternIndex++;
      this.state = name;
      this.summoned = false;
      if (name === 'chase') this.stateTime = 2.8;
      else if (name === 'volley') {
        this.stateTime = 2.8;
        this.volleyTimer = 0.6;
        this.volleyCount = 0;
      } else if (name === 'slam') {
        this.stateTime = this.slamDuration;
        this.slamX = game.player.x;
        this.slamY = game.player.y;
        this.slamLockDone = false;
      } else if (name === 'summon') {
        this.stateTime = 1.45;
      } else if (name === 'recover') {
        this.stateTime = 1.6;
      }
    }

    update(dt, game) {
      this.time += dt;
      this.hitFlash = Math.max(0, this.hitFlash - dt * 5);
      this.crownAngle += dt * (this.state === 'volley' ? 2.6 : 0.85);
      this.stateTime -= dt;
      const p = game.player;

      if (this.state === 'intro') {
        if (this.stateTime <= 0) this.nextState(game);
      } else if (this.state === 'chase') {
        const dx = p.x - this.x;
        const dy = p.y - this.y;
        const d = Math.hypot(dx, dy) || 1;
        this.vx = (dx / d) * 102;
        this.vy = (dy / d) * 102;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        if (this.stateTime <= 0) this.nextState(game);
      } else if (this.state === 'volley') {
        this.volleyTimer -= dt;
        if (this.volleyTimer <= 0) {
          this.volleyTimer = 0.58;
          this.volleyCount++;
          this.shardAngle += 0.32;
          const count = this.volleyCount % 2 === 1 ? 14 : 10;
          for (let i = 0; i < count; i++) {
            const a = this.shardAngle + (i / count) * W.TAU;
            game.spawnEnemyOrb(this.x + Math.cos(a) * 54, this.y + Math.sin(a) * 54, a, 235, true, true);
          }
          if (this.volleyCount % 2 === 0) {
            const base = Math.atan2(p.y - this.y, p.x - this.x);
            [-0.2, 0, 0.2].forEach((off) => {
              game.spawnEnemyOrb(this.x, this.y, base + off, 310, true, true);
            });
          }
          game.burstParticles(this.x, this.y, 16, 'ice', 200);
          game.audio.smash();
        }
        if (this.stateTime <= 0) this.nextState(game);
      } else if (this.state === 'slam') {
        if (this.stateTime > 0.32) {
          this.slamX = p.x;
          this.slamY = p.y;
        }
        if (this.stateTime <= 0) {
          const r = Math.hypot(this.slamX, this.slamY);
          const maxR = W.WORLD_RADIUS - 140;
          if (r > maxR) {
            this.slamX = (this.slamX / r) * maxR;
            this.slamY = (this.slamY / r) * maxR;
          }
          this.x = this.slamX;
          this.y = this.slamY;
          game.spawnFrostRing(this.x, this.y);
          const base = Math.random() * W.TAU;
          for (let i = 0; i < 10; i++) {
            const a = base + (i / 10) * W.TAU;
            game.spawnEnemyOrb(this.x, this.y, a, 235, true, true);
          }
          game.burstParticles(this.x, this.y, 34, 'ice', 320);
          game.shake(13);
          game.audio.bossRoar();
          this.state = 'recover';
          this.stateTime = 1.6;
          game.floatText(this.x, this.y - 95, '霜甲松动 · 趁机冲刺！', '#ffcf75', 17);
        }
      } else if (this.state === 'summon') {
        if (!this.summoned && this.stateTime < 1.0) {
          this.summoned = true;
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * W.TAU + this.time;
            const mx = this.x + Math.cos(a) * 160;
            const my = this.y + Math.sin(a) * 160;
            const kind = i === 1 || i === 3 ? 'shooter' : 'wisp';
            game.spawnMinionAt(kind, mx, my, i === 3);
            game.addRingEffect(mx, my, 60, '#7be3ff', 0.6);
          }
        }
        if (this.stateTime <= 0) this.nextState(game);
      } else if (this.state === 'recover') {
        this.vx *= 0.9;
        this.vy *= 0.9;
        if (this.stateTime <= 0) this.nextState(game);
      }

      game.world.resolveObstacles(this, 64);
      // 边界约束
      const dc = Math.hypot(this.x, this.y);
      if (dc > W.WORLD_RADIUS - 90) {
        this.x = (this.x / dc) * (W.WORLD_RADIUS - 90);
        this.y = (this.y / dc) * (W.WORLD_RADIUS - 90);
      }

      if (Math.random() < dt * 8) {
        game.addParticle({
          x: this.x + W.rand(-34, 34),
          y: this.y - 26 + W.rand(-14, 14),
          vx: W.rand(-18, 18),
          vy: W.rand(-35, -15),
          life: 0.9,
          size: W.rand(3, 6),
          color: '#a9f0ff',
          kind: 'snow'
        });
      }

      if (W.dist(this.x, this.y, p.x, p.y) < this.r + p.r + 2) {
        p.hurt(this.state === 'recover' ? 12 : 22, this.x, this.y, game);
      }
    }

    damage(amount, game, source) {
      if (this.dead || this.state === 'intro') return false;
      const dmg = this.state === 'recover' ? amount * 1.5 : amount;
      this.hp -= dmg;
      this.hitFlash = 1;
      this.emberProgress += dmg;
      game.floatText(this.x + W.rand(-24, 24), this.y - 72, `-${Math.round(dmg)}`, source === 'dash' ? '#ffcf75' : '#b7f4ff', 15);
      if (this.emberProgress >= 14) {
        this.emberProgress -= 14;
        game.scatterEmbers(this.x + W.rand(-40, 40), this.y + W.rand(-30, 30), 3, 0);
      }
      if (this.hp <= 0) {
        this.hp = 0;
        game.onBossDefeated();
        return true;
      }
      return false;
    }
  };

  W.Pickup = class Pickup {
    constructor(x, y, value, delay) {
      this.kind = 'ember';
      this.x = x;
      this.y = y;
      const a = Math.random() * W.TAU;
      const s = 60 + Math.random() * 130;
      this.vx = Math.cos(a) * s;
      this.vy = Math.sin(a) * s;
      this.value = value || 1;
      this.r = this.value > 1 ? 10 : 7;
      this.life = 26;
      this.phase = Math.random() * W.TAU;
      this.delay = delay || 0;
      this.dead = false;
    }

    update(dt, game) {
      this.life -= dt;
      this.delay = Math.max(0, this.delay - dt);
      if (this.life <= 0) {
        this.dead = true;
        return;
      }
      const p = game.player;
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      const d = Math.hypot(dx, dy) || 1;
      if (this.delay <= 0 && d < p.magnetRadius) {
        const pull = 1500 + (1 - d / p.magnetRadius) * 1800;
        this.vx += (dx / d) * pull * dt;
        this.vy += (dy / d) * pull * dt;
      }
      this.vx *= Math.exp(-3.6 * dt);
      this.vy *= Math.exp(-3.6 * dt);
      const sp = Math.hypot(this.vx, this.vy);
      if (sp > 820) {
        this.vx = (this.vx / sp) * 820;
        this.vy = (this.vy / sp) * 820;
      }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      if (d < 28 && this.delay <= 0) {
        this.dead = true;
        game.collectEmber(this);
      }
    }
  };

  W.Projectile = class Projectile {
    constructor(opts) {
      this.kind = opts.kind || 'orb';
      this.x = opts.x;
      this.y = opts.y;
      this.vx = opts.vx || 0;
      this.vy = opts.vy || 0;
      this.r = opts.r || 9;
      this.damage = opts.damage || 12;
      this.life = opts.life || 6;
      this.fromBoss = Boolean(opts.fromBoss);
      this.elite = Boolean(opts.elite);
      this.friendly = Boolean(opts.friendly);
      this.damageValue = opts.damageValue || 1;
      this.dead = false;
      this.time = 0;
      if (this.kind === 'ring') {
        this.maxR = opts.maxR || 370;
        this.speed = opts.speed || 330;
        this.hitPlayer = false;
      }
    }

    update(dt, game) {
      this.life -= dt;
      this.time += dt;
      if (this.life <= 0) {
        this.dead = true;
        return;
      }
      const p = game.player;
      if (this.kind === 'ring') {
        const prevR = this.r;
        this.r += this.speed * dt;
        const d = W.dist(this.x, this.y, p.x, p.y);
        if (!this.hitPlayer && d + 16 >= prevR && d - 16 <= this.r + 12) {
          if (p.isDashing || p.invuln > 0) {
            // 冲刺穿过冰环：化作奖励星屑
            game.burstParticles(p.x, p.y, 10, 'spark', 160);
          } else {
            this.hitPlayer = true;
            p.hurt(this.damage, this.x, this.y, game);
          }
        }
        if (this.r >= this.maxR) this.dead = true;
        return;
      }

      if (this.friendly) {
        let target = this.target && !this.target.dead ? this.target : null;
        if (!target || this.time % 0.2 < dt) {
          target = game.findNearestTarget(this.x, this.y, 700);
          this.target = target;
        }
        if (target) {
          const dx = target.x - this.x;
          const dy = target.y - this.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = Math.max(460, Math.hypot(this.vx, this.vy));
          const blend = Math.min(1, dt * 9);
          this.vx += ((dx / d) * sp - this.vx) * blend;
          this.vy += ((dy / d) * sp - this.vy) * blend;
        }
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        if (target) {
          const hitR = (target.r || 24) + this.r + 6;
          if (W.dist2(this.x, this.y, target.x, target.y) < hitR * hitR) {
            const ang = Math.atan2(this.vy, this.vx);
            if (target.kind === 'boss') game.damageBoss(this.damageValue, 'bolt');
            else target.damage(this.damageValue, game, ang, 120, 'bolt');
            game.burstParticles(this.x, this.y, 8, 'flame', 140);
            this.dead = true;
          }
        }
        return;
      }

      this.x += this.vx * dt;
      this.y += this.vy * dt;
      const d2 = W.dist2(this.x, this.y, p.x, p.y);
      const hitR = this.r + p.r - 4;
      if (d2 < hitR * hitR) {
        if (p.isDashing) {
          this.dead = true;
          game.onOrbShattered(this, true);
        } else if (p.invuln <= 0) {
          this.dead = true;
          game.onOrbShattered(this, false);
          p.hurt(this.damage, this.x - this.vx, this.y - this.vy, game);
        }
      }
      if (Math.hypot(this.x, this.y) > W.WORLD_RADIUS + 30) this.dead = true;
    }
  };
})();
