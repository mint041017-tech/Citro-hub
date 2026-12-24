(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});
  const $ = (id) => document.getElementById(id);

  W.Game = class Game {
    constructor() {
      this.canvas = $('stage');
      this.audio = new W.AudioEngine();
      this.renderer = new W.Renderer(this.canvas);
      this.world = new W.World(20261224);
      this.player = new W.Player();

      this.state = 'title';
      this.mode = 'story';
      this.selectedMode = 'story';
      this.nightNum = 1;
      this.nightConfig = W.getNightConfig('story', 1);
      this.activeNightBeacons = 3;
      this.nightCleared = false;
      this.endingSoon = false;
      this.submitted = false;

      this.score = 0;
      this.kills = 0;
      this.beaconsLitTotal = 0;
      this.totalLitCount = 0;
      this.runTime = 0;
      this.upgradeLevels = {};
      this.upgradeChoices = [];

      this.enemies = [];
      this.pickups = [];
      this.projectiles = [];
      this.particles = [];
      this.texts = [];
      this.ringEffects = [];
      this.beams = [];
      this.delayedActions = [];
      this.boss = null;

      this.spawnTimer = 2.5;
      this.windAngle = -0.4;
      this.windX = 8;
      this.windY = 4;
      this.windStrength = 0.12;
      this.blizzardActive = false;
      this.blizzardLeft = 0;
      this.nextBlizzardIn = 20;
      this.warmFlash = 0;

      this.records = W.storage.get('records', { storyBest: 0, endlessBest: 0, furthestNight: 0, victories: 0 });
      this.bestAtRunStart = 0;

      const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.reducedMotion = W.storage.get('reducedMotion', prefersReduced);
      document.documentElement.classList.toggle('reduced-motion', this.reducedMotion);

      this.keys = new Set();
      this.mouseHeld = false;
      this.mouseScreen = { x: 0, y: 0 };
      this.joy = { active: false, id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
      this.isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
      this.hudTimer = 0;
      this.toastTimer = 0;
      this.interTimer = null;
      this.helpReturnState = 'title';

      this.player.x = 52;
      this.player.y = 62;
      this.player.angle = -2.2;
      this.applyTouchClass();
      this.bindUI();
      this.bindInput();
      this.updateSoundButtons();
      this.updateMotionButtons();
      this.updateTitleRecords();

      const query = new URLSearchParams(window.location.search);
      this.standardShell =
        query.get('shell') === 'standard' ||
        document.body.classList.contains('citro-standard') ||
        document.documentElement.classList.contains('citro-embedded');
      this.hostTimer = 0;
      if (this.standardShell) {
        document.body.classList.add('citro-standard');
        document.documentElement.classList.add('citro-embedded');
        this.selectedMode = query.get('mode') === 'endless' ? 'endless' : 'story';
        this.mode = this.selectedMode;
        this.startGame(this.selectedMode);
      }

      window.addEventListener('resize', () => this.renderer.resize());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && this.state === 'playing') this.pauseGame();
      });

      this.lastTime = performance.now();
      this.accumulator = 0;
      requestAnimationFrame((t) => this.loop(t));
    }

    applyTouchClass() {
      document.body.classList.toggle('touch-mode', this.isTouch);
      const showTouch = this.isTouch && this.state === 'playing';
      $('touchControls').classList.toggle('is-hidden', !showTouch);
      if (!showTouch) this.resetJoystick();
    }

    bindUI() {
      const click = (id, fn) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.audio.unlock();
          fn(e);
        });
      };

      document.querySelectorAll('.mode-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.audio.unlock();
          this.audio.ui();
          this.selectedMode = btn.dataset.mode === 'endless' ? 'endless' : 'story';
          document.querySelectorAll('.mode-tab').forEach((b) => {
            const active = b === btn;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          $('modeHintText').textContent = this.selectedMode === 'story'
            ? '故事模式共三夜。每夜点亮全部灯塔即可暂歇并挑选一枚火芯祝福。'
            : '无尽模式寒潮层层升级，每三夜还会遭遇霜冠。所有纪录按模式分别保存。';
        });
      });

      click('startBtn', () => this.startGame(this.selectedMode));
      click('helpStartBtn', () => {
        $('helpModal').classList.add('is-hidden');
        this.startGame(this.selectedMode);
      });
      click('helpBtn', () => {
        this.audio.ui();
        this.helpReturnState = this.state;
        $('helpModal').classList.remove('is-hidden');
        $('helpModal').querySelector('.dialog-close').focus();
      });
      document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => {
          $(btn.dataset.close).classList.add('is-hidden');
          this.audio.ui();
        });
      });
      $('helpModal').addEventListener('click', (e) => {
        if (e.target === $('helpModal')) $('helpModal').classList.add('is-hidden');
      });

      click('soundBtn', () => this.toggleSound());
      click('titleSoundBtn', () => this.toggleSound());
      click('pauseSoundBtn', () => this.toggleSound());
      click('motionToggleBtn', () => this.toggleMotion());
      click('pauseMotionBtn', () => this.toggleMotion());

      click('pauseBtn', () => this.pauseGame());
      click('resumeBtn', () => this.resumeGame());
      click('pauseRestartBtn', () => this.startGame(this.mode));
      click('pauseHomeBtn', () => this.returnToTitle());
      click('retryBtn', () => this.startGame(this.mode));
      click('endHomeBtn', () => this.returnToTitle());

      click('dashHudBtn', () => this.player.tryDash(this));
      click('pulseHudBtn', () => this.player.tryPulse(this));
      click('touchDashBtn', () => this.player.tryDash(this));
      click('touchPulseBtn', () => this.player.tryPulse(this));
    }

    bindInput() {
      const blockKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
      window.addEventListener('keydown', (e) => {
        if (blockKeys.has(e.code) && this.state === 'playing') e.preventDefault();

        if (e.code === 'Escape') {
          if (!$('helpModal').classList.contains('is-hidden')) {
            $('helpModal').classList.add('is-hidden');
            return;
          }
          if (this.state === 'playing') this.pauseGame();
          else if (this.state === 'paused') this.resumeGame();
          return;
        }
        if (e.code === 'KeyP' && (this.state === 'playing' || this.state === 'paused')) {
          if (this.state === 'playing') this.pauseGame();
          else this.resumeGame();
          return;
        }
        if (e.code === 'KeyM') {
          this.toggleSound();
          return;
        }

        if (this.state === 'upgrade' && !e.repeat) {
          if (e.code === 'Digit1' || e.code === 'Numpad1') this.chooseUpgrade(0);
          else if (e.code === 'Digit2' || e.code === 'Numpad2') this.chooseUpgrade(1);
          else if (e.code === 'Digit3' || e.code === 'Numpad3') this.chooseUpgrade(2);
          return;
        }

        if (this.state === 'title' && !e.repeat && e.code === 'Enter') {
          const tag = document.activeElement && document.activeElement.tagName;
          if (tag !== 'BUTTON') {
            this.startGame(this.selectedMode);
            return;
          }
        }

        if (this.state !== 'playing') return;
        this.keys.add(e.code);
        if (!e.repeat && (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight')) {
          const tag = document.activeElement && document.activeElement.tagName;
          if (tag !== 'BUTTON' || e.code !== 'Space') {
            e.preventDefault();
            this.audio.unlock();
            this.player.tryDash(this);
          }
        } else if (!e.repeat && e.code === 'KeyE') {
          this.audio.unlock();
          this.player.tryPulse(this);
        }
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.code);
      });
      window.addEventListener('blur', () => {
        this.keys.clear();
        this.mouseHeld = false;
        this.resetJoystick();
      });

      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      this.canvas.addEventListener('pointerdown', (e) => {
        this.audio.unlock();
        if (e.pointerType === 'touch') {
          this.enableTouch();
          // 右半屏空白触摸也可触发方向牵引
          if (this.state !== 'playing' || this.joy.active) return;
          this.startJoystick(e.clientX, e.clientY, e.pointerId, false);
          return;
        }
        if (this.state !== 'playing') return;
        if (e.button === 2) {
          this.player.tryPulse(this);
        } else if (e.button === 0) {
          this.mouseHeld = true;
          this.mouseScreen.x = e.clientX;
          this.mouseScreen.y = e.clientY;
        }
      });

      window.addEventListener('pointermove', (e) => {
        if (e.pointerId === this.joy.id && this.joy.active) {
          const maxR = 46;
          const dx = e.clientX - this.joy.ox;
          const dy = e.clientY - this.joy.oy;
          const len = Math.hypot(dx, dy);
          const k = len > maxR ? maxR / len : 1;
          this.joy.dx = (dx * k) / maxR;
          this.joy.dy = (dy * k) / maxR;
          const knob = $('joyKnob');
          knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        }
        if (e.pointerType !== 'touch') {
          this.mouseScreen.x = e.clientX;
          this.mouseScreen.y = e.clientY;
        }
      });

      const endPointer = (e) => {
        if (e.pointerId === this.joy.id) this.resetJoystick();
        if (e.pointerType !== 'touch') this.mouseHeld = false;
      };
      window.addEventListener('pointerup', endPointer);
      window.addEventListener('pointercancel', endPointer);

      const joyZone = $('joyZone');
      joyZone.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.audio.unlock();
        this.enableTouch();
        if (this.state !== 'playing' || this.joy.active) return;
        this.startJoystick(e.clientX, e.clientY, e.pointerId, true);
      });
    }

    startJoystick(x, y, id, showVisual) {
      this.joy.active = true;
      this.joy.id = id;
      this.joy.ox = x;
      this.joy.oy = y;
      this.joy.dx = 0;
      this.joy.dy = 0;
      const base = $('joyBase');
      if (showVisual || this.isTouch) {
        base.classList.remove('is-hidden');
        base.style.left = `${x}px`;
        base.style.top = `${y}px`;
      }
      $('joyKnob').style.transform = 'translate(0px, 0px)';
    }

    resetJoystick() {
      this.joy.active = false;
      this.joy.id = null;
      this.joy.dx = 0;
      this.joy.dy = 0;
      $('joyBase').classList.add('is-hidden');
      $('joyKnob').style.transform = 'translate(0px, 0px)';
    }

    enableTouch() {
      if (!this.isTouch) {
        this.isTouch = true;
        this.applyTouchClass();
      }
    }

    getMoveInput() {
      if (this.state !== 'playing') return { x: 0, y: 0 };
      if (this.joy.active && Math.hypot(this.joy.dx, this.joy.dy) > 0.08) {
        return { x: this.joy.dx, y: this.joy.dy };
      }
      let x = 0;
      let y = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
      if (x !== 0 || y !== 0) {
        const l = Math.hypot(x, y);
        return { x: x / l, y: y / l };
      }
      if (this.mouseHeld) {
        const rect = this.canvas.getBoundingClientRect();
        const worldPt = this.renderer.screenToWorld(this.mouseScreen.x - rect.left, this.mouseScreen.y - rect.top);
        const dx = worldPt.x - this.player.x;
        const dy = worldPt.y - this.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 26) return { x: (dx / d) * Math.min(1, d / 120), y: (dy / d) * Math.min(1, d / 120) };
      }
      return { x: 0, y: 0 };
    }

    toggleSound() {
      this.audio.toggleMuted();
      this.updateSoundButtons();
    }

    updateSoundButtons() {
      const muted = this.audio.muted;
      $('soundBtn').classList.toggle('is-muted', muted);
      $('soundBtn').setAttribute('aria-label', muted ? '开启声音' : '关闭声音');
      $('titleSoundLabel').textContent = muted ? '声音关' : '声音开';
      $('titleSoundWaves').setAttribute('d', muted ? 'm16.5 9.5 5 5m0-5-5 5' : 'M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12');
      $('pauseSoundBtn').textContent = muted ? '开启声音' : '关闭声音';
    }

    toggleMotion() {
      this.reducedMotion = !this.reducedMotion;
      W.storage.set('reducedMotion', this.reducedMotion);
      document.documentElement.classList.toggle('reduced-motion', this.reducedMotion);
      this.updateMotionButtons();
      this.audio.ui();
    }

    updateMotionButtons() {
      const label = this.reducedMotion ? '舒缓' : '标准';
      $('motionToggleBtn').textContent = label;
      $('pauseMotionBtn').textContent = `动态效果：${label}`;
    }

    updateTitleRecords() {
      const best = Math.max(this.records.storyBest || 0, this.records.endlessBest || 0);
      $('recordScore').textContent = W.formatNum(best);
      $('recordStage').textContent = this.records.furthestNight > 0
        ? (this.records.furthestLabel || `第 ${this.records.furthestNight} 夜`)
        : '尚未启程';
    }

    hideAllOverlays() {
      ['titleScreen', 'helpModal', 'pauseModal', 'upgradeModal', 'endScreen'].forEach((id) => $(id).classList.add('is-hidden'));
    }

    startGame(mode) {
      this.audio.unlock();
      this.audio.ui();
      this.mode = mode === 'endless' ? 'endless' : 'story';
      this.state = 'playing';
      this.player.resetForRun();
      this.world.clearTrails();
      this.enemies.length = 0;
      this.pickups.length = 0;
      this.projectiles.length = 0;
      this.particles.length = 0;
      this.texts.length = 0;
      this.ringEffects.length = 0;
      this.beams.length = 0;
      this.delayedActions.length = 0;
      this.boss = null;
      this.score = 0;
      this.kills = 0;
      this.beaconsLitTotal = 0;
      this.totalLitCount = 0;
      this.runTime = 0;
      this.upgradeLevels = {};
      this.bestAtRunStart = this.mode === 'story' ? this.records.storyBest : this.records.endlessBest;
      this.submitted = false;
      this.mouseHeld = false;
      this.keys.clear();
      this.resetJoystick();

      this.hideAllOverlays();
      $('hud').classList.remove('is-hidden');
      this.setupNight(1);
      this.applyTouchClass();
      this.updateHUD(true);
      $('endCloudNote').textContent = '';
      this.reportHostLive();
    }

    handleHostCommand(command, value) {
      if (command === 'standard') {
        this.standardShell = true;
        document.body.classList.add('citro-standard');
        document.documentElement.classList.add('citro-embedded');
        return;
      }
      if (command === 'restart') {
        const m = value === 'endless' || value === 'story' ? value : this.mode;
        this.startGame(m);
        return;
      }
      if (command === 'mode') {
        const m = value === 'endless' ? 'endless' : 'story';
        this.selectedMode = m;
        if (this.mode !== m || this.state !== 'playing') this.startGame(m);
      }
    }

    reportHostLive() {
      const p = this.player;
      const lit = this.litActiveCount();
      const progress = this.boss && !this.boss.dead
        ? `${this.nightConfig.kicker} · 霜冠 Boss`
        : `${this.nightConfig.kicker} · 灯 ${lit}/${this.activeNightBeacons}`;
      W.Bridge.reportLive({
        score: this.state === 'title' ? 0 : this.score,
        best: Math.max(this.bestAtRunStart || 0, this.state === 'title' ? 0 : this.score),
        night: this.nightNum,
        nightLabel: this.nightConfig.kicker,
        hp: Math.max(0, Math.round(p.hp)),
        playing: this.state === 'playing',
        progress
      });
    }

    returnToTitle() {
      this.audio.ui();
      this.state = 'title';
      this.keys.clear();
      this.mouseHeld = false;
      this.enemies.length = 0;
      this.pickups.length = 0;
      this.projectiles.length = 0;
      this.delayedActions.length = 0;
      this.boss = null;
      this.player.resetForRun();
      this.player.x = 52;
      this.player.y = 62;
      this.player.angle = -2.2;
      this.world.clearTrails();
      this.world.setupShowcase();
      this.totalLitCount = this.world.beacons.filter((b) => b.lit).length;
      this.hideAllOverlays();
      $('titleScreen').classList.remove('is-hidden');
      $('hud').classList.add('is-hidden');
      $('intertitle').classList.add('is-hidden');
      $('bossBarWrap').classList.add('is-hidden');
      $('toast').classList.remove('is-visible');
      this.applyTouchClass();
      this.updateTitleRecords();
    }

    setupNight(n) {
      this.nightNum = n;
      this.nightConfig = W.getNightConfig(this.mode, n);
      this.activeNightBeacons = this.nightConfig.beacons;
      this.nightCleared = false;
      this.endingSoon = false;
      this.world.resetForNight(this.nightConfig, n, true);
      this.enemies.length = 0;
      this.projectiles.length = 0;
      this.boss = null;
      this.player.x = 0;
      this.player.y = 215;
      this.player.vx = 0;
      this.player.vy = 0;
      this.player.angle = -Math.PI / 2;
      this.player.invuln = 2.6;
      this.player.lastTrackX = this.player.x;
      this.player.lastTrackY = this.player.y;
      this.player.heal(n === 1 ? 100 : 20);
      this.spawnTimer = 2.6;
      this.blizzardActive = false;
      this.nextBlizzardIn = 19 + Math.random() * 7;
      this.renderer.camera.x = 0;
      this.renderer.camera.y = 150;

      if (n >= (this.records.furthestNight || 0)) {
        this.records.furthestNight = n;
        this.records.furthestLabel = `${this.nightConfig.kicker} · ${this.nightConfig.name}`;
        W.storage.set('records', this.records);
      }

      this.showIntertitle(this.nightConfig.kicker, this.nightConfig.name, this.nightConfig.poem);
      this.announce(`${this.nightConfig.kicker}，${this.nightConfig.name}。${this.nightConfig.poem}`);
      this.rebuildBeaconPips();
      this.updateHUD(true);
    }

    showIntertitle(kicker, title, poem) {
      const el = $('intertitle');
      $('interKicker').textContent = kicker;
      $('interTitle').textContent = title;
      $('interPoem').textContent = poem;
      clearTimeout(this.interTimer);
      el.classList.remove('is-hidden');
      el.style.animation = 'none';
      el.style.opacity = '1';
      void el.offsetWidth;
      if (this.reducedMotion) {
        el.style.animation = 'none';
        el.style.opacity = '1';
        this.interTimer = setTimeout(() => el.classList.add('is-hidden'), 1700);
      } else {
        el.style.animation = '';
        this.interTimer = setTimeout(() => el.classList.add('is-hidden'), 2650);
      }
    }

    pauseGame() {
      if (this.state !== 'playing') return;
      this.state = 'paused';
      this.mouseHeld = false;
      this.keys.clear();
      this.resetJoystick();
      $('pauseSummary').textContent = `${this.nightConfig.kicker} · ${this.nightConfig.name} ｜ 积分 ${W.formatNum(this.score)} ｜ 已点亮 ${this.beaconsLitTotal} 座灯塔`;
      $('pauseModal').classList.remove('is-hidden');
      $('touchControls').classList.add('is-hidden');
      $('resumeBtn').focus();
      this.audio.ui();
    }

    resumeGame() {
      if (this.state !== 'paused') return;
      $('pauseModal').classList.add('is-hidden');
      this.state = 'playing';
      this.applyTouchClass();
      this.audio.ui();
    }

    litActiveCount() {
      let count = 0;
      for (const b of this.world.beacons) if (b.active && b.lit) count++;
      return count;
    }

    rebuildBeaconPips() {
      const wrap = $('beaconPips');
      wrap.innerHTML = '';
      for (const b of this.world.beacons) {
        const span = document.createElement('span');
        span.className = `beacon-pip${b.active ? '' : ' is-dormant'}`;
        span.innerHTML = '<i></i>';
        wrap.appendChild(span);
      }
    }

    loop(now) {
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;
      // 精确覆盖本帧真实时长的子步长积分：不再因固定累加器丢时间造成顿挫，
      // 120/144Hz 高刷屏也能按原生刷新率平滑物理推进。
      const maxStep = 1 / 60;
      const steps = Math.max(1, Math.min(4, Math.ceil(rawDt / maxStep)));
      const subDt = rawDt / steps;
      for (let i = 0; i < steps; i++) this.tick(subDt);

      this.renderer.draw(this, rawDt);
      this.hudTimer -= rawDt;
      if (this.hudTimer <= 0) {
        this.hudTimer = 0.08;
        if (this.state !== 'title') this.updateHUD(false);
      }
      this.hostTimer -= rawDt;
      if (this.hostTimer <= 0) {
        this.hostTimer = 0.5;
        this.reportHostLive();
      }
      if (this.toastTimer > 0) {
        this.toastTimer -= rawDt;
        if (this.toastTimer <= 0) $('toast').classList.remove('is-visible');
      }

      const lit = this.litActiveCount();
      this.audio.update(rawDt, {
        playing: this.state === 'playing',
        lights: lit + (this.state === 'title' ? 2 : 0),
        wind: this.windStrength + (this.blizzardActive ? 0.4 : 0),
        blizzard: this.blizzardActive && this.state === 'playing',
        fireProximity: Math.max(0, 1 - W.dist(this.player.x, this.player.y, 0, 0) / 420)
      });

      requestAnimationFrame((t) => this.loop(t));
    }

    tick(dt) {
      this.warmFlash = Math.max(0, this.warmFlash - dt * 1.8);

      if (this.state === 'title') {
        this.world.update(dt, null);
        this.windX = 22;
        this.windY = 8;
        this.player.updateLantern(dt);
        this.player.updateScarf(dt, this);
        if (Math.random() < dt * 10) {
          this.addParticle({
            x: W.rand(-14, 14),
            y: W.rand(-22, -6),
            vx: W.rand(-18, 18),
            vy: W.rand(-70, -35),
            life: W.rand(0.7, 1.3),
            size: W.rand(2, 3.5),
            color: Math.random() < 0.5 ? '#ffbe55' : '#ff8a3d',
            kind: 'flame'
          });
        }
        this.updateEffects(dt);
        return;
      }

      if (this.state === 'paused' || this.state === 'upgrade') {
        // 暂停与选牌时风雪轻缓流动，世界逻辑冻结
        this.updateEffects(dt * 0.4);
        return;
      }

      if (this.state === 'gameover' || this.state === 'victory') {
        this.world.update(dt, null);
        this.updateEffects(dt);
        return;
      }

      // playing
      if (this.hitStop > 0) {
        this.hitStop -= dt;
        return;
      }
      this.runTime += dt;
      this.world.update(dt, this);
      this.updateWind(dt);
      this.player.update(dt, this);

      if (this.state !== 'playing') return; // 玩家可能在 update 中倒下

      this.updateDeposits(dt);

      if (!this.endingSoon) {
        this.updateDirector(dt);
      }

      for (const e of this.enemies) {
        if (e.dead) continue;
        e.update(dt, this);
        if (e.dead || e.spawnScale < 0.9) continue;
        const rr = e.r + this.player.r + 2;
        if (W.dist2(e.x, e.y, this.player.x, this.player.y) < rr * rr) {
          this.player.hurt(e.contactDamage, e.x, e.y, this);
          if (this.state !== 'playing') return;
        }
      }
      this.separateEnemies();
      this.enemies = this.enemies.filter((e) => !e.dead);

      if (this.boss && !this.boss.dead) {
        this.boss.update(dt, this);
        if (this.state !== 'playing') return;
      }
      this.resolveCharacterCollisions();

      for (const pr of this.projectiles) pr.update(dt, this);
      this.projectiles = this.projectiles.filter((p) => !p.dead);

      for (const pk of this.pickups) pk.update(dt, this);
      this.pickups = this.pickups.filter((p) => !p.dead);

      this.updateEffects(dt);
    }

    updateEffects(dt) {
      for (const p of this.particles) {
        p.t = (p.t || 0) + dt;
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-(p.drag || 2.2) * dt);
        p.vy *= Math.exp(-(p.drag || 2.2) * dt);
      }
      if (this.particles.length > (this.reducedMotion ? 450 : 950)) {
        this.particles.splice(0, this.particles.length - (this.reducedMotion ? 450 : 950));
      }
      this.particles = this.particles.filter((p) => p.life > 0);

      for (const f of this.texts) {
        f.life -= dt;
        f.y -= dt * 34;
      }
      this.texts = this.texts.filter((f) => f.life > 0);

      for (const fx of this.ringEffects) fx.t += dt;
      this.ringEffects = this.ringEffects.filter((fx) => fx.t < fx.dur);

      for (const bm of this.beams) bm.t += dt;
      this.beams = this.beams.filter((bm) => bm.t < bm.dur);

      for (let i = this.delayedActions.length - 1; i >= 0; i--) {
        const act = this.delayedActions[i];
        act.t -= dt;
        if (act.t <= 0) {
          this.delayedActions.splice(i, 1);
          act.fn();
        }
      }
    }

    updateWind(dt) {
      this.windAngle += dt * 0.06;
      this.windStrength = this.nightConfig.wind || 0.12;
      if (this.nightNum >= 2 || this.mode === 'endless') {
        this.nextBlizzardIn -= dt;
        if (this.nextBlizzardIn <= 0 && !this.blizzardActive) {
          this.blizzardActive = true;
          this.blizzardLeft = 6.5;
          this.windAngle = Math.random() * W.TAU;
          this.toast('白毛风掠过 · 顺风滑行更快，小心惯性');
        }
      }
      let force = this.windStrength * 30;
      if (this.blizzardActive) {
        this.blizzardLeft -= dt;
        force += 95 * (0.5 + 0.5 * Math.min(1, this.blizzardLeft));
        if (this.blizzardLeft <= 0) {
          this.blizzardActive = false;
          this.nextBlizzardIn = 20 + Math.random() * 10;
        }
      }
      this.windX = Math.cos(this.windAngle) * force;
      this.windY = Math.sin(this.windAngle) * force;
    }

    updateDeposits(dt) {
      const p = this.player;
      for (const b of this.world.beacons) {
        if (!b.active || b.lit) continue;
        const d = W.dist(p.x, p.y, b.x, b.y);
        if (d < p.depositRadius && p.carried > 0) {
          b.depositAcc += dt * 14;
          while (b.depositAcc >= 1 && p.carried > 0 && !b.lit) {
            b.depositAcc -= 1;
            p.carried--;
            b.progress++;
            // 从玩家飞向灯塔的金色流光粒子
            const ang = Math.atan2(b.y - 45 - p.y, b.x - p.x);
            this.addParticle({
              x: p.x + W.rand(-8, 8),
              y: p.y - 10 + W.rand(-8, 8),
              vx: Math.cos(ang) * (d * 3.2),
              vy: Math.sin(ang) * (d * 3.2),
              life: Math.min(0.42, d / 420 + 0.1),
              size: 3.8,
              color: '#ffcf70',
              kind: 'flame',
              drag: 0.4
            });
            this.bumpCombo(1);
            this.audio.pickup(p.combo + b.progress);
            if (b.progress >= b.need) {
              this.igniteBeacon(b);
              break;
            }
          }
        } else {
          b.depositAcc = Math.min(b.depositAcc, 0.95);
        }
      }
    }

    igniteBeacon(b) {
      if (b.lit) return;
      b.lit = true;
      b.progress = b.need;
      b.pulseGlow = 1;
      b.depositAcc = 0;
      this.beaconsLitTotal++;
      this.totalLitCount = this.beaconsLitTotal;
      this.player.heal(12);
      this.addScore(500);
      this.bumpCombo(6);
      this.audio.beacon();
      this.warmFlash = 0.85;
      this.shake(7);
      this.addRingEffect(b.x, b.y, 300, '#ffbe55', 0.85);
      this.burstParticles(b.x, b.y - 44, 40, 'flame', 260);
      this.burstParticles(b.x, b.y - 44, 22, 'spark', 220);
      this.floatText(b.x, b.y - 115, '灯塔点亮！', '#ffd06e', 22);
      this.announce(`一座灯塔点亮了，已点亮 ${this.litActiveCount()} / ${this.activeNightBeacons} 座`);

      for (const e of this.enemies) {
        const d = W.dist(b.x, b.y, e.x, e.y);
        if (d < 290) e.damage(7, this, Math.atan2(e.y - b.y, e.x - b.x), 380, 'beacon');
      }

      if (this.litActiveCount() >= this.activeNightBeacons) {
        this.onNightBeaconsComplete();
      } else {
        this.toast(`灯塔点亮（${this.litActiveCount()}/${this.activeNightBeacons}）· 体温恢复`);
      }
      this.updateHUD(true);
    }

    onNightBeaconsComplete() {
      if (this.nightCleared) return;
      this.nightCleared = true;
      this.addScore(1200 * this.nightNum);
      this.warmFlash = 1.2;
      this.shake(9);
      this.addRingEffect(0, 0, 1350, '#8deeff', 1.4);
      this.player.heal(25);

      // 极光扫过全湖：净化现存杂兵与冰弹
      for (const e of this.enemies) {
        if (!e.dead) {
          this.burstParticles(e.x, e.y, 12, 'snow', 180);
          this.burstParticles(e.x, e.y, 8, 'flame', 150);
          e.dead = true;
        }
      }
      this.enemies.length = 0;
      this.projectiles = this.projectiles.filter((pr) => pr.friendly);
      this.audio.win();
      this.floatText(this.player.x, this.player.y - 60, '极光净化了雪原', '#c8f7e8', 22);

      if (this.nightConfig.boss) {
        this.toast('全部灯塔点亮 · 极光祝福已回满体温！');
        this.player.heal(100);
        this.delayedActions.push({ t: 1.7, fn: () => this.spawnBoss() });
      } else {
        this.toast('本夜灯塔全部点亮！');
        this.delayedActions.push({ t: 1.45, fn: () => this.openUpgradeDraft() });
      }
    }

    spawnBoss() {
      if (this.state !== 'playing' || this.boss) return;
      this.projectiles = this.projectiles.filter((pr) => pr.friendly);
      const candidates = [[0, -490], [0, 490], [-480, -120], [480, 120], [0, 0]];
      let spot = candidates.find(([cx, cy]) =>
        W.dist(cx, cy, this.player.x, this.player.y) >= 300 &&
        W.dist(cx, cy, 0, 0) >= 170 &&
        !this.world.beacons.some((b) => W.dist(b.x, b.y, cx, cy) < 150) &&
        !this.world.trees.some((t) => Math.abs(t.x - cx) < 140 && t.y > cy - 250 && t.y < cy + 105)
      ) || candidates[0];
      let bx = spot[0];
      let by = spot[1];
      this.boss = new W.Boss(bx, by, this.nightConfig.bossScale || 1);
      this.bossDefeatedHandled = false;
      this.audio.bossRoar();
      this.shake(12);
      this.addRingEffect(bx, by, 320, '#8deeff', 1.1);
      this.burstParticles(bx, by, 50, 'shard', 280);
      this.showIntertitle('极夜之王', '霜冠苏醒', '用踏雪冲刺与暖光摇铃击碎它的心核。');
      this.toast('终极一战 · 落击后的「霜甲松动」是冲刺良机', 4.5);
      this.announce('Boss 霜冠苏醒了。击败它就能迎来极光。');
    }

    openUpgradeDraft() {
      if (this.state !== 'playing') return;
      this.state = 'upgrade';
      this.mouseHeld = false;
      this.keys.clear();
      this.resetJoystick();
      $('touchControls').classList.add('is-hidden');

      const pool = W.UPGRADES.filter((u) => (this.upgradeLevels[u.id] || 0) < u.max);
      const picked = [];
      while (picked.length < 3 && pool.length > 0) {
        const idx = Math.floor(Math.random() * pool.length);
        picked.push(pool.splice(idx, 1)[0]);
      }
      while (picked.length < 3) {
        const fallback = W.UPGRADES[Math.floor(Math.random() * W.UPGRADES.length)];
        if (!picked.includes(fallback)) picked.push(fallback);
      }
      this.upgradeChoices = picked;

      const wrap = $('upgradeCards');
      wrap.innerHTML = '';
      picked.forEach((u, idx) => {
        const level = this.upgradeLevels[u.id] || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'upgrade-card';
        btn.setAttribute('aria-label', `${u.name}：${u.desc}`);
        btn.innerHTML = `
          <div class="upgrade-card-top">
            <div class="upgrade-icon">${u.icon}</div>
            <span class="upgrade-key">${idx + 1}</span>
          </div>
          <div style="flex:1;display:flex;flex-direction:column">
            <div class="upgrade-tag">${u.tag}</div>
            <h3 class="upgrade-name">${u.name}</h3>
            <p class="upgrade-desc">${u.desc}</p>
            <div class="upgrade-level">当前 ${level} 级 → ${Math.min(u.max, level + 1)} 级 ｜ 上限 ${u.max}</div>
          </div>`;
        btn.addEventListener('click', () => this.chooseUpgrade(idx));
        wrap.appendChild(btn);
      });

      $('upgradeHealNote').textContent = `篝火已恢复体温 ｜ 下一夜：${W.getNightConfig(this.mode, this.nightNum + 1).kicker} · ${W.getNightConfig(this.mode, this.nightNum + 1).name}`;
      $('upgradeModal').classList.remove('is-hidden');
      const first = wrap.querySelector('button');
      if (first) first.focus();
    }

    chooseUpgrade(index) {
      if (this.state !== 'upgrade') return;
      const u = this.upgradeChoices[index];
      if (!u) return;
      u.apply(this);
      this.upgradeLevels[u.id] = (this.upgradeLevels[u.id] || 0) + 1;
      this.audio.upgrade();
      this.state = 'playing';
      $('upgradeModal').classList.add('is-hidden');
      this.setupNight(this.nightNum + 1);
      this.applyTouchClass();
    }

    updateDirector(dt) {
      if (this.boss && this.boss.dead) return;
      this.spawnTimer -= dt;
      if (this.spawnTimer > 0) return;
      const bossFactor = this.boss && !this.boss.dead ? 2.2 : 1;
      this.spawnTimer = this.nightConfig.spawnInterval * W.rand(0.82, 1.18) * bossFactor;
      if (this.enemies.length >= this.nightConfig.maxEnemies) return;

      let weights = this.nightConfig.weights;
      if (this.mode === 'story' && this.nightNum === 1 && this.runTime > 10) {
        weights = { wisp: 0.74, shooter: 0.26, charger: 0 };
      }
      let group = this.nightNum <= 1 ? (Math.random() < 0.32 ? 2 : 1) : (Math.random() < 0.62 ? 2 : 1);
      if (this.nightNum >= 3 && Math.random() < 0.28) group += 1;
      const pos = this.world.randomEdgeSpawn(this.player);
      for (let i = 0; i < group; i++) {
        const kind = this.pickWeighted(weights);
        const x = pos.x + W.rand(-55, 55);
        const y = pos.y + W.rand(-55, 55);
        const eliteChance = this.nightNum >= 2 ? 0.075 + this.nightNum * 0.015 : 0.03;
        this.spawnMinionAt(kind, x, y, Math.random() < eliteChance);
      }
    }

    pickWeighted(weights) {
      let total = 0;
      for (const k in weights) total += weights[k];
      let r = Math.random() * total;
      for (const k in weights) {
        r -= weights[k];
        if (r <= 0) return k;
      }
      return 'wisp';
    }

    spawnMinionAt(kind, x, y, elite) {
      if (this.enemies.length >= 58) return null;
      const r = Math.hypot(x, y);
      if (r > W.WORLD_RADIUS - 60) {
        x = (x / r) * (W.WORLD_RADIUS - 60);
        y = (y / r) * (W.WORLD_RADIUS - 60);
      }
      const hpScale = this.mode === 'endless' ? 1 + (this.nightNum - 1) * 0.2 : 1 + (this.nightNum - 1) * 0.18;
      const speedScale = this.mode === 'endless' ? Math.min(1.45, 1 + this.nightNum * 0.035) : 1 + (this.nightNum - 1) * 0.05;
      const e = new W.Enemy(kind, x, y, { elite, hpScale, speedScale });
      this.enemies.push(e);
      this.burstParticles(x, y, 6, 'snow', 70);
      return e;
    }

    separateEnemies() {
      const list = this.enemies;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (a.dead) continue;
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (b.dead) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const rr = (a.r + b.r) * 0.9;
          const d2 = dx * dx + dy * dy;
          if (d2 < rr * rr && d2 > 0.01) {
            const d = Math.sqrt(d2);
            const push = (rr - d) * 0.52;
            const nx = dx / d;
            const ny = dy / d;
            a.x -= nx * push;
            a.y -= ny * push;
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }
    }

    resolveCharacterCollisions() {
      const p = this.player;

      // 玩家与小怪之间物理挤压分离（即使冲刺穿过附近也会把小怪挤开，不重叠穿模）
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.dead || e.spawnScale < 0.35) continue;
        const minD = p.r + e.r * 0.88;
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD * minD) {
          const d = Math.sqrt(d2) || 0.01;
          const nx = d > 0.02 ? dx / d : 1;
          const ny = d > 0.02 ? dy / d : 0;
          const overlap = minD - d;
          if (p.isDashing) {
            // 冲刺物理推开：小怪被猛力挤向两侧并弹开
            e.x += (nx * 0.65 + p.dashDirX * 0.6) * (overlap + 12);
            e.y += (ny * 0.65 + p.dashDirY * 0.6) * (overlap + 12);
            e.kvx = (e.kvx || 0) + p.dashDirX * 380;
            e.kvy = (e.kvy || 0) + p.dashDirY * 380;
          } else {
            e.x += nx * overlap * 0.7;
            e.y += ny * overlap * 0.7;
            p.x -= nx * overlap * 0.3;
            p.y -= ny * overlap * 0.3;
          }
          this.world.resolveObstacles(e, e.r * 0.8);
        }
      }

      // Boss 与玩家实体分离
      if (this.boss && !this.boss.dead) {
        const b = this.boss;
        const minD = b.r + p.r + 1;
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD * minD) {
          const d = Math.sqrt(d2) || 1;
          p.x = b.x + (dx / d) * minD;
          p.y = b.y + (dy / d) * minD;
          const vn = p.vx * (dx / d) + p.vy * (dy / d);
          if (vn < 0) {
            p.vx -= vn * (dx / d);
            p.vy -= vn * (dy / d);
          }
        }
        // 小怪不钻入 Boss 身体
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (e.dead) continue;
          this.world.resolveCircle(e, e.r * 0.82, b.x, b.y, b.r * 0.94);
        }
      }
      this.world.resolveObstacles(p, p.r);
    }

    handleDashHits() {
      const p = this.player;
      const hitAngle = Math.atan2(p.dashDirY, p.dashDirX);
      let hitSomething = false;

      for (const e of this.enemies) {
        if (e.dead || p.dashHitSet.has(e)) continue;
        const rr = p.dashRadius + e.r;
        if (W.dist2(p.x, p.y, e.x, e.y) < rr * rr) {
          p.dashHitSet.add(e);
          const died = e.damage(p.dashDamage, this, hitAngle, 560, 'dash');
          if (!died && !e.dead) {
            // 未被撞碎的硬怪：立即把它的实体推出冲刺路径
            e.x += p.dashDirX * 26;
            e.y += p.dashDirY * 26;
          }
          hitSomething = true;
        }
      }

      if (this.boss && !this.boss.dead && !p.dashHitSet.has(this.boss)) {
        const rr = p.dashRadius + this.boss.r;
        if (W.dist2(p.x, p.y, this.boss.x, this.boss.y) < rr * rr) {
          p.dashHitSet.add(this.boss);
          this.damageBoss(p.dashDamage + 1, 'dash');
          // 撞上厚重冰甲：冲刺被弹停并回退，绝不进入 Boss 身体
          const dx = p.x - this.boss.x;
          const dy = p.y - this.boss.y;
          const d = Math.hypot(dx, dy) || 1;
          const nx = dx / d;
          const ny = dy / d;
          p.dashTime = Math.min(p.dashTime, 0.03);
          p.vx = nx * 280;
          p.vy = ny * 280;
          p.x = this.boss.x + nx * (this.boss.r + p.r + 2);
          p.y = this.boss.y + ny * (this.boss.r + p.r + 2);
          hitSomething = true;
        }
      }

      for (const c of this.world.crystals) {
        if (c.charges <= 0 || p.dashHitSet.has(c)) continue;
        const rr = p.dashRadius + 26;
        if (W.dist2(p.x, p.y, c.x, c.y) < rr * rr) {
          p.dashHitSet.add(c);
          this.harvestCrystal(c, true);
          hitSomething = true;
        }
      }

      for (const pr of this.projectiles) {
        if (pr.dead || pr.friendly || pr.kind === 'ring') continue;
        const rr = p.dashRadius + pr.r + 8;
        if (W.dist2(p.x, p.y, pr.x, pr.y) < rr * rr) {
          pr.dead = true;
          this.onOrbShattered(pr, true);
          hitSomething = true;
        }
      }

      if (hitSomething) {
        this.shake(3);
        if (!this.reducedMotion) this.hitStop = 0.025;
      }
    }

    harvestCrystal(c, smash) {
      if (c.charges <= 0) return;
      if (smash) {
        const count = c.charges * 2;
        c.charges = 0;
        c.respawn = 13 + Math.random() * 5;
        c.hitFlash = 1;
        this.scatterEmbers(c.x, c.y, count, 0);
        this.burstParticles(c.x, c.y - 12, 16, 'shard', 210);
        this.burstParticles(c.x, c.y - 12, 10, 'spark', 180);
        this.addRingEffect(c.x, c.y, 70, '#a8f0ff', 0.4);
        this.audio.smash();
        this.bumpCombo(2);
      } else {
        c.charges--;
        c.harvestCd = 0.42;
        c.hitFlash = 0.8;
        if (c.charges <= 0) c.respawn = 13 + Math.random() * 5;
        this.spawnEmber(c.x, c.y, 1, 0);
        this.burstParticles(c.x, c.y - 12, 5, 'ice', 90);
      }
    }

    executePulse(x, y, radius, damage, scale) {
      this.audio.pulse();
      this.addRingEffect(x, y, radius, '#ffbe55', 0.58);
      this.addRingEffect(x, y, radius * 0.72, '#fff2cf', 0.45);
      this.burstParticles(x, y, Math.round(26 * scale), 'flame', radius * 1.15);
      this.warmFlash = Math.max(this.warmFlash, 0.38 * scale);
      this.shake(4.5);

      for (const e of this.enemies) {
        if (e.dead) continue;
        const d = W.dist(x, y, e.x, e.y);
        if (d < radius + e.r) {
          const ang = Math.atan2(e.y - y, e.x - x);
          e.damage(damage, this, ang, 410, 'pulse');
        }
      }

      if (this.boss && !this.boss.dead) {
        const d = W.dist(x, y, this.boss.x, this.boss.y);
        if (d < radius + this.boss.r) this.damageBoss(damage, 'pulse');
      }

      let converted = 0;
      for (const pr of this.projectiles) {
        if (pr.dead || pr.friendly || pr.kind === 'ring') continue;
        if (W.dist2(x, y, pr.x, pr.y) < (radius + pr.r) * (radius + pr.r)) {
          pr.dead = true;
          this.burstParticles(pr.x, pr.y, 6, 'spark', 120);
          if (converted < 12) {
            this.spawnEmber(pr.x, pr.y, 1, 0.1);
            converted++;
          }
        }
      }

      for (const c of this.world.crystals) {
        if (c.charges <= 0) continue;
        if (W.dist2(x, y, c.x, c.y) < radius * radius) this.harvestCrystal(c, false);
      }
    }

    addDelayedPulse(delay, radius, damage, player) {
      this.delayedActions.push({
        t: delay,
        fn: () => {
          if (this.state === 'playing') {
            this.executePulse(player.x, player.y, radius, damage, 0.75);
          }
        }
      });
    }

    damageBoss(amount, source) {
      if (!this.boss || this.boss.dead) return;
      const wasDash = source === 'dash';
      this.boss.damage(amount, this, source);
      if (wasDash) {
        this.shake(5);
        this.burstParticles(this.boss.x, this.boss.y - 16, 14, 'spark', 220);
        this.bumpCombo(3);
      }
    }

    fireBeaconLance(b) {
      let target = null;
      if (this.boss && !this.boss.dead && this.boss.state !== 'intro') {
        target = this.boss;
      } else {
        let bestD = 430 * 430;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const d2 = W.dist2(b.x, b.y, e.x, e.y);
          if (d2 < bestD) {
            bestD = d2;
            target = e;
          }
        }
      }
      if (!target) {
        b.beamTimer = 1.2;
        return;
      }
      this.beams.push({ x1: b.x, y1: b.y - 48, x2: target.x, y2: target.y - 10, t: 0, dur: 0.24 });
      this.burstParticles(target.x, target.y - 10, 8, 'flame', 130);
      if (target.kind === 'boss') {
        this.damageBoss(this.player.beaconBeams > 0 ? 7 : 4, 'lance');
      } else {
        target.damage(this.player.beaconBeams > 0 ? 5 : 3, this, Math.atan2(target.y - b.y, target.x - b.x), 150, 'lance');
      }
    }

    spawnFrostRing(x, y) {
      this.projectiles.push(new W.Projectile({ kind: 'ring', x, y, damage: 22, maxR: 380, speed: 355, life: 1.25 }));
    }

    spawnEnemyOrb(x, y, angle, speed, elite, fromBoss) {
      if (this.projectiles.length > 160) return;
      this.projectiles.push(new W.Projectile({
        kind: 'orb',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: elite ? 10 : 8.5,
        damage: fromBoss ? 14 : 12,
        elite,
        fromBoss,
        life: 5.5
      }));
    }

    onOrbShattered(pr, byDash) {
      this.burstParticles(pr.x, pr.y, 8, 'ice', 130);
      if (byDash) {
        this.addScore(15);
        this.bumpCombo(1);
      }
    }

    onPlayerHurt(amount) {
      this.audio.hurt();
      this.shake(9);
      this.burstParticles(this.player.x, this.player.y, 18, 'spark', 200);
      this.burstParticles(this.player.x, this.player.y, 14, 'snow', 170);
      this.floatText(this.player.x, this.player.y - 64, `-${Math.round(amount)}`, '#ff9c8a', 18);
      if (this.player.hp > 0 && this.player.hp / this.player.maxHp < 0.3) {
        this.toast('体温过低！靠近已点亮的灯塔或火塘取暖');
      }
    }

    onShieldBreak() {
      this.audio.shieldBreak();
      this.addRingEffect(this.player.x, this.player.y, 110, '#9ef5da', 0.5);
      this.burstParticles(this.player.x, this.player.y, 20, 'spark', 200);
      this.floatText(this.player.x, this.player.y - 68, '护盾抵挡！', '#b8f7e4', 17);
    }

    killEnemy(e, source) {
      if (e.dead) return;
      e.dead = true;
      this.kills++;
      this.addScore(e.elite ? 180 : 55);
      this.bumpCombo(e.elite ? 6 : 2);
      this.scatterEmbers(e.x, e.y, e.emberDrops, 0);
      this.burstParticles(e.x, e.y, e.elite ? 24 : 14, 'snow', 170);
      this.burstParticles(e.x, e.y, e.elite ? 16 : 7, 'ice', 150);
      this.audio.enemyDie();

      if (this.player.sparkBloom > 0) {
        const bolts = this.player.sparkBloom * 2;
        for (let i = 0; i < bolts; i++) {
          const a = Math.random() * W.TAU;
          this.projectiles.push(new W.Projectile({
            kind: 'bolt',
            friendly: true,
            x: e.x,
            y: e.y - 8,
            vx: Math.cos(a) * 420,
            vy: Math.sin(a) * 420,
            r: 7,
            life: 2.8,
            damageValue: 1.5 + this.player.dashDamage * 0.35
          }));
        }
      }
    }

    onBossDefeated() {
      if (!this.boss || this.boss.dead && this.bossDefeatedHandled) return;
      this.boss.dead = true;
      this.bossDefeatedHandled = true;
      this.addScore(4000);
      this.player.invuln = 5;
      this.endingSoon = true;
      this.audio.win();
      this.warmFlash = 1.5;
      this.shake(15);
      this.addRingEffect(this.boss.x, this.boss.y, 1400, '#ffbe55', 1.8);
      this.addRingEffect(this.boss.x, this.boss.y, 1000, '#8deeff', 1.4);
      this.burstParticles(this.boss.x, this.boss.y, 90, 'flame', 380);
      this.burstParticles(this.boss.x, this.boss.y, 60, 'spark', 320);
      this.burstParticles(this.boss.x, this.boss.y, 60, 'shard', 340);
      this.scatterEmbers(this.boss.x, this.boss.y, 28, 0);
      this.floatText(this.boss.x, this.boss.y - 80, '霜冠崩解！', '#ffd06e', 30);

      for (const e of this.enemies) {
        if (!e.dead) {
          this.burstParticles(e.x, e.y, 8, 'snow', 150);
          e.dead = true;
        }
      }
      this.enemies.length = 0;
      this.projectiles.length = 0;

      if (this.mode === 'story') {
        this.delayedActions.push({ t: 2.2, fn: () => this.triggerEnd(true) });
      } else {
        this.toast('霜冠已被击败！雪原的极光因你驻足');
        this.delayedActions.push({ t: 2.2, fn: () => this.openUpgradeDraft() });
      }
    }

    triggerEnd(victory) {
      if (this.state !== 'playing' && !(this.state === 'victory' || this.state === 'gameover')) return;
      if (this.state === 'victory' || this.state === 'gameover') return;
      this.state = victory ? 'victory' : 'gameover';
      this.endingSoon = true;
      this.keys.clear();
      this.mouseHeld = false;
      this.resetJoystick();
      $('touchControls').classList.add('is-hidden');
      $('intertitle').classList.add('is-hidden');
      $('toast').classList.remove('is-visible');

      if (!victory) this.audio.lose();

      const currentBest = this.mode === 'story' ? this.records.storyBest : this.records.endlessBest;
      const isNewRecord = this.score > 0 && this.score > currentBest;
      if (this.mode === 'story') this.records.storyBest = Math.max(currentBest, Math.floor(this.score));
      else this.records.endlessBest = Math.max(currentBest, Math.floor(this.score));
      if (victory) this.records.victories = (this.records.victories || 0) + 1;
      W.storage.set('records', this.records);

      const card = $('endCard');
      card.classList.toggle('is-defeat', !victory);
      $('endStamp').textContent = victory ? '极光见证' : '风雪留痕';
      $('endKicker').textContent = victory ? '三夜旅途 · 圆满抵达' : '旅途暂歇 · 星光记得你';
      $('endTitle').textContent = victory ? '极光为你亮起' : '炉火暂熄';
      $('endDesc').textContent = victory
        ? '你走过了三夜风雪，把冻湖的灯一盏盏点亮，也让极夜的王化作了漫天星光。'
        : `你在${this.nightConfig.kicker}「${this.nightConfig.name}」停下了脚步。灯笼会凉，但再点一次就好了。`;
      $('endScore').textContent = W.formatNum(this.score);
      $('newRecordBadge').classList.toggle('is-hidden', !isNewRecord);
      $('endStage').textContent = `${this.nightConfig.kicker}`;
      $('endBeacons').textContent = `${this.beaconsLitTotal}`;
      $('endCombo').textContent = `${this.player.maxCombo}`;
      $('endKills').textContent = `${this.kills}`;
      $('retryBtn').textContent = victory ? '再赴雪原' : '再试一次';

      $('endScreen').classList.remove('is-hidden');
      $('retryBtn').focus();
      this.announce(victory ? `恭喜通关！灯火积分 ${Math.floor(this.score)}` : `旅途结束，灯火积分 ${Math.floor(this.score)}`);

      if (!this.submitted) {
        this.submitted = true;
        const cloudNote = $('endCloudNote');
        cloudNote.classList.remove('is-warn');
        cloudNote.textContent = '正在同步成绩…';
        W.Bridge.submitScore({
          score: this.score,
          mode: this.mode,
          night: this.nightNum,
          beacons: this.beaconsLitTotal,
          kills: this.kills,
          maxCombo: this.player.maxCombo,
          victory,
          durationSec: this.runTime
        })
          .then((res) => {
            if (!res) return;
            if (res.empty) {
              cloudNote.textContent = '本局未产生积分 · 再来一局点亮更多灯吧';
              return;
            }
            if (res.localOnly) {
              cloudNote.textContent = '未连接宿主 · 成绩已保存在本机';
              return;
            }
            if (res.ok !== false) {
              cloudNote.textContent = res.rank > 0
                ? `已同步云端排行榜 · 当前第 ${res.rank} 名${res.improved ? ' · 刷新纪录' : ''}`
                : '成绩已同步';
            } else {
              cloudNote.classList.add('is-warn');
              cloudNote.textContent = `云端同步未完成${res.err ? '：' + res.err : ''} · 本地纪录已保留`;
            }
          })
          .catch(() => {
            cloudNote.classList.add('is-warn');
            cloudNote.textContent = '云端暂时不可用 · 成绩已保存在本机';
          });
      }
    }

    collectEmber(pk) {
      const value = pk.value || 1;
      const p = this.player;
      p.carried += value;
      this.bumpCombo(1);
      p.heal(0.7 + p.emberHealBonus);
      if (this.boss && !this.boss.dead) {
        p.pulseCd = Math.max(0, p.pulseCd - 0.07 * value);
      }
      this.addScore(12 * value);
      this.audio.pickup(p.combo);
      this.burstParticles(pk.x, pk.y, 4, 'flame', 90);
    }

    spawnEmber(x, y, value, delay) {
      if (this.pickups.length > 220) {
        this.score += 8;
        return;
      }
      this.pickups.push(new W.Pickup(x, y, value || 1, delay || 0));
    }

    scatterEmbers(x, y, count, delay) {
      for (let i = 0; i < count; i++) {
        this.spawnEmber(x + W.rand(-14, 14), y + W.rand(-14, 14), 1, delay || 0);
      }
    }

    addScore(base) {
      this.score += Math.round(base * this.player.mult * this.player.scoreMult);
    }

    bumpCombo(amount) {
      this.player.combo += amount;
      this.player.comboTimer = 3.5;
      if (this.player.combo > this.player.maxCombo) this.player.maxCombo = this.player.combo;
      if (this.player.combo > 0 && this.player.combo % 24 === 0) {
        this.floatText(this.player.x, this.player.y - 72, `${Math.floor(this.player.mult)} 倍灯火！`, '#ffd06e', 17);
      }
    }

    findNearestTarget(x, y, maxR) {
      let best = null;
      let bestD = maxR * maxR;
      if (this.boss && !this.boss.dead && this.boss.state !== 'intro') {
        const d2 = W.dist2(x, y, this.boss.x, this.boss.y);
        if (d2 < bestD) {
          bestD = d2;
          best = this.boss;
        }
      }
      for (const e of this.enemies) {
        if (e.dead) continue;
        const d2 = W.dist2(x, y, e.x, e.y);
        if (d2 < bestD) {
          bestD = d2;
          best = e;
        }
      }
      return best;
    }

    addParticle(p) {
      p.maxLife = p.life || 1;
      p.t = 0;
      p.vx = p.vx || 0;
      p.vy = p.vy || 0;
      p.rot = p.rot || Math.random() * 6.28;
      p.vr = p.vr || W.rand(-6, 6);
      p.color = p.color || '#ffffff';
      p.size = p.size || 3;
      p.kind = p.kind || 'snow';
      this.particles.push(p);
    }

    burstParticles(x, y, count, kind, speed) {
      const n = this.reducedMotion ? Math.ceil(count * 0.4) : count;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * W.TAU;
        const sp = (speed || 150) * (0.3 + Math.random() * 0.8);
        const life = kind === 'smoke' ? 2.4 : kind === 'shard' ? 0.85 : 0.45 + Math.random() * 0.4;
        let color = '#f2fbff';
        if (kind === 'flame') color = Math.random() < 0.5 ? '#ffbe55' : '#ff7f32';
        else if (kind === 'spark') color = Math.random() < 0.5 ? '#fff2bf' : '#ffcf5c';
        else if (kind === 'ice') color = Math.random() < 0.5 ? '#baf2ff' : '#7cd4ec';
        else if (kind === 'shard') color = Math.random() < 0.5 ? '#c6f5ff' : '#79cde8';
        else if (kind === 'smoke') color = 'rgba(226, 238, 244, 0.45)';
        this.addParticle({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - (kind === 'smoke' ? 35 : kind === 'flame' ? 25 : 0),
          life,
          size: kind === 'smoke' ? 8 + Math.random() * 6 : kind === 'shard' ? 5 + Math.random() * 4 : 2.5 + Math.random() * 3,
          color,
          kind: kind === 'ice' ? 'shard' : kind === 'cyanSnow' ? 'snow' : kind,
          alpha: kind === 'smoke' ? 0.6 : 1,
          drag: kind === 'flame' || kind === 'spark' ? 3.2 : 2.4
        });
      }
    }

    spawnTrailFlame(x, y) {
      this.addParticle({
        x: x + W.rand(-8, 8),
        y: y + W.rand(-8, 8),
        vx: W.rand(-25, 25),
        vy: W.rand(-25, 25),
        life: 0.38,
        size: 4 + Math.random() * 3,
        color: Math.random() < 0.5 ? '#ffbe55' : '#ff8333',
        kind: 'flame'
      });
    }

    spawnSnowSpray(x, y, speed) {
      for (let i = 0; i < 3; i++) {
        this.addParticle({
          x,
          y,
          vx: W.rand(-speed, speed) * 0.5,
          vy: W.rand(-speed, speed) * 0.5,
          life: 0.35 + Math.random() * 0.2,
          size: 2.5 + Math.random() * 2.5,
          color: '#effbff',
          kind: 'snow'
        });
      }
    }

    spawnSmoke(x, y) {
      this.addParticle({
        x,
        y,
        vx: this.windX * 0.35 + 12,
        vy: -28 - Math.random() * 14,
        life: 2.8,
        size: 7 + Math.random() * 4,
        color: 'rgba(226, 238, 244, 0.38)',
        kind: 'smoke',
        alpha: 0.5,
        drag: 0.5
      });
    }

    addRingEffect(x, y, radius, color, dur) {
      this.ringEffects.push({ x, y, radius, color, t: 0, dur: dur || 0.6 });
    }

    floatText(x, y, text, color, size) {
      if (this.texts.length > 40) this.texts.shift();
      this.texts.push({ x, y, text, color, size, life: 1.05, maxLife: 1.05 });
    }

    shake(power) {
      if (this.reducedMotion) return;
      this.renderer.camera.shakePower = Math.min(24, Math.max(this.renderer.camera.shakePower, power));
    }

    toast(text, duration) {
      $('toast').textContent = text;
      $('toast').classList.add('is-visible');
      this.toastTimer = duration || 2.8;
    }

    announce(text) {
      $('liveRegion').textContent = text;
    }

    updateHUD(force) {
      if (this.state === 'title') return;
      const p = this.player;
      $('nightBadge').textContent = this.nightConfig.kicker;
      $('nightName').textContent = this.nightConfig.name;
      $('scoreVal').textContent = W.formatNum(this.score);
      const best = Math.max(this.bestAtRunStart, this.score);
      $('bestVal').textContent = W.formatNum(best);
      const mult = p.mult;
      $('multBadge').textContent = `×${Number.isInteger(mult) ? mult : mult.toFixed(1)}`;
      $('multBadge').classList.toggle('is-hot', mult >= 2);

      $('hpText').textContent = `${Math.ceil(p.hp)}`;
      $('hpFill').style.width = `${W.clamp((p.hp / p.maxHp) * 100, 0, 100)}%`;
      $('hpFill').classList.toggle('is-low', p.hp / p.maxHp < 0.3);
      $('emberCarried').textContent = `${p.carried}`;

      const pips = $('beaconPips').children;
      this.world.beacons.forEach((b, i) => {
        const el = pips[i];
        if (!el) return;
        el.classList.toggle('is-lit', b.active && b.lit);
        el.classList.toggle('is-dormant', !b.active);
        const fill = el.firstChild;
        if (fill) fill.style.setProperty('--fill', b.active ? `${(b.progress / b.need) * 100}%` : '0%');
      });

      if (this.boss && !this.boss.dead) {
        $('objectiveText').textContent = '迎战霜冠 · 捡星屑回血并加速摇铃冷却';
        $('bossBarWrap').classList.remove('is-hidden');
        const pct = W.clamp((this.boss.hp / this.boss.maxHp) * 100, 0, 100);
        $('bossHpFill').style.width = `${pct}%`;
        $('bossHpText').textContent = `${Math.ceil(pct)}%`;
      } else {
        $('bossBarWrap').classList.add('is-hidden');
        if (this.boss && this.boss.dead) $('objectiveText').textContent = '霜冠已破 · 极光重临';
        else if (this.nightCleared) $('objectiveText').textContent = this.nightConfig.boss ? '极光汇聚 · 霜冠即将降临' : '本夜灯火齐明，极光汇聚中…';
        else $('objectiveText').textContent = `点亮本夜灯塔（${this.litActiveCount()}/${this.activeNightBeacons}）· 靠近自动献灯`;
      }

      let dashHtml = '';
      for (let i = 0; i < p.dashMax; i++) {
        if (i < p.dashCharges) dashHtml += '<span class="dash-pip is-ready"><i></i></span>';
        else if (i === p.dashCharges) dashHtml += `<span class="dash-pip"><i style="width:${(p.dashProgress / p.dashRecharge) * 100}%"></i></span>`;
        else dashHtml += '<span class="dash-pip"></span>';
      }
      $('dashPips').innerHTML = dashHtml;
      const cdPct = W.clamp(100 * (1 - p.pulseCd / p.pulseCooldownMax), 0, 100);
      $('pulseCdFill').style.width = `${cdPct}%`;
      $('pulseLabel').textContent = p.pulseCd > 0 ? `暖光摇铃 ${p.pulseCd.toFixed(1)}s` : '暖光摇铃';

      $('touchDashState').textContent = `${p.dashCharges}/${p.dashMax}`;
      $('touchDashBtn').classList.toggle('is-cooling', p.dashCharges <= 0);
      $('touchPulseState').textContent = p.pulseCd > 0 ? `${p.pulseCd.toFixed(1)}s` : '就绪';
      $('touchPulseBtn').classList.toggle('is-cooling', p.pulseCd > 0);
    }

    // 调试与自动化验证接口（不影响正常游玩）
    debugState() {
      return {
        state: this.state,
        mode: this.mode,
        night: this.nightNum,
        nightName: this.nightConfig.name,
        score: this.score,
        hp: Math.round(this.player.hp),
        maxHp: this.player.maxHp,
        carried: this.player.carried,
        dashCharges: this.player.dashCharges,
        pulseCd: Number(this.player.pulseCd.toFixed(2)),
        playerX: Math.round(this.player.x),
        playerY: Math.round(this.player.y),
        enemies: this.enemies.length,
        pickups: this.pickups.length,
        activeBeacons: this.activeNightBeacons,
        litBeacons: this.litActiveCount(),
        totalLit: this.beaconsLitTotal,
        bossHp: this.boss ? this.boss.hp : null,
        bossMaxHp: this.boss ? this.boss.maxHp : null
      };
    }

    debugGrantEmbers(n) {
      this.player.carried += n;
      this.updateHUD(true);
    }

    debugTeleportToBeacon(index) {
      const b = this.world.beacons[index];
      if (!b) return false;
      this.player.x = b.x + 30;
      this.player.y = b.y + 30;
      this.player.vx = 0;
      this.player.vy = 0;
      return true;
    }

    debugLightAllActive() {
      for (const b of this.world.beacons) {
        if (b.active && !b.lit) {
          b.progress = b.need;
          this.igniteBeacon(b);
        }
      }
    }

    debugSkipDelay() {
      for (const a of this.delayedActions) a.t = 0.001;
    }

    debugDefeatBoss() {
      if (this.boss && !this.boss.dead) {
        this.boss.state = 'recover';
        this.boss.hp = 1;
        this.damageBoss(10, 'debug');
      }
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    const game = new W.Game();
    window.__winterGame = game;
    window.__citroWinterCommand = (command, value) => game.handleHostCommand(command, value);
  });
})();
