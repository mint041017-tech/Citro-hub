(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});

  W.VERSION = '1.0.0';
  W.TAU = Math.PI * 2;
  W.WORLD_RADIUS = 1320;
  W.WORLD_EXTENT = 1750;

  W.PALETTE = {
    night: '#0b1f35',
    nightDeep: '#071526',
    iceLight: '#bfe8f1',
    iceMid: '#79b8ce',
    iceDark: '#2f6888',
    paper: '#f4ecdd',
    cream: '#fff7e6',
    ink: '#2e2a22',
    orange: '#e8912b',
    gold: '#ffbe55',
    flame: '#ff7b2e',
    sage: '#7fb58f',
    sageDeep: '#3f7552',
    cyan: '#6fd9f2',
    scarf: '#d94f36'
  };

  W.BEACON_SPOTS = [
    { x: 0, y: -760 },
    { x: 722, y: -235 },
    { x: 447, y: 615 },
    { x: -447, y: 615 },
    { x: -722, y: -235 }
  ];

  W.STORY_NIGHTS = [
    {
      name: '初雪',
      kicker: '第一夜',
      poem: '雪落无声，先把第一盏灯叫醒。',
      beacons: 3,
      emberNeed: 10,
      spawnInterval: 1.65,
      maxEnemies: 24,
      wind: 0.2,
      weights: { wisp: 1, shooter: 0, charger: 0 }
    },
    {
      name: '白毛风',
      kicker: '第二夜',
      poem: '风把脚印吹散，别把心里的火弄丢。',
      beacons: 4,
      emberNeed: 15,
      spawnInterval: 1.2,
      maxEnemies: 36,
      wind: 0.48,
      weights: { wisp: 0.44, shooter: 0.3, charger: 0.26 }
    },
    {
      name: '极光夜',
      kicker: '第三夜',
      poem: '所有灯火汇成星河，去会一会极夜的王。',
      beacons: 5,
      emberNeed: 18,
      spawnInterval: 1.0,
      maxEnemies: 44,
      wind: 0.56,
      weights: { wisp: 0.35, shooter: 0.32, charger: 0.33 },
      boss: true
    }
  ];

  const ENDLESS_NAMES = ['初雪', '白毛风', '雾凇谷', '极光盘旋', '寒星落', '永夜回廊'];
  const ENDLESS_POEMS = [
    '第一夜之后，雪原记住了你的名字。',
    '风更急了，灯火却也更懂得彼此靠近。',
    '雾凇挂满枝头，每一步都要听冰的声音。',
    '极光在头顶旋转，像一条不会结冰的河。',
    '寒星低垂，守住最后一点体温。',
    '没有终点的夜，也能走出自己的光。'
  ];

  W.getNightConfig = function (mode, nightNum) {
    if (mode === 'story' && nightNum <= W.STORY_NIGHTS.length) {
      return Object.assign({}, W.STORY_NIGHTS[nightNum - 1]);
    }
    if (mode === 'story') {
      return Object.assign({}, W.STORY_NIGHTS[W.STORY_NIGHTS.length - 1]);
    }
    const idx = (nightNum - 1) % ENDLESS_NAMES.length;
    const tier = Math.floor((nightNum - 1) / ENDLESS_NAMES.length);
    return {
      name: ENDLESS_NAMES[idx] + (tier > 0 ? ` · ${tier + 1}巡` : ''),
      kicker: `第 ${nightNum} 夜`,
      poem: ENDLESS_POEMS[idx],
      beacons: Math.min(5, 3 + Math.floor(nightNum / 2)),
      emberNeed: Math.min(30, 11 + nightNum * 2),
      spawnInterval: Math.max(0.5, 1.85 - nightNum * 0.14),
      maxEnemies: Math.min(64, 20 + nightNum * 5),
      wind: Math.min(0.9, 0.2 + nightNum * 0.07),
      weights: {
        wisp: Math.max(0.26, 0.7 - nightNum * 0.06),
        shooter: Math.min(0.38, 0.18 + nightNum * 0.03),
        charger: Math.min(0.38, 0.14 + nightNum * 0.035)
      },
      boss: nightNum % 3 === 0,
      bossScale: nightNum % 3 === 0 ? 1 + Math.floor(nightNum / 3) * 0.45 : 1
    };
  };

  W.getActiveBeaconIndices = function (count, nightNum) {
    const offset = (nightNum - 1) % 5;
    let base;
    if (count <= 3) base = [0, 2, 4];
    else if (count === 4) base = [0, 1, 3, 4];
    else base = [0, 1, 2, 3, 4];
    return base.map((i) => (i + offset) % 5);
  };

  const iconWrap = (inner) =>
    `<svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

  W.UPGRADES = [
    {
      id: 'twinWick',
      name: '双生灯芯',
      tag: '身法 · 冲刺',
      max: 2,
      icon: iconWrap('<path d="M16 38c-5-6-3-13 0-18 1 4 3 5 4 6-1-7 2-12 5-15 4 5 8 10 6 18 3-2 4-4 4-6 3 6 3 11-2 15" fill="#E8912B" stroke="#9A4F0C" stroke-width="2"/><circle cx="35" cy="12" r="5" fill="#7FB58F" stroke="#3F7552" stroke-width="2"/>'),
      desc: '灯笼里多了一根灯芯：冲刺次数上限 +1，冲刺恢复速度提升 12%。',
      apply(game) {
        game.player.dashMax += 1;
        game.player.dashRecharge *= 0.88;
        game.player.dashCharges = game.player.dashMax;
      }
    },
    {
      id: 'echoBell',
      name: '余烬回响',
      tag: '音波 · 回响',
      max: 2,
      icon: iconWrap('<path d="M17 31h14l-3-5v-6a4 4 0 0 0-8 0v6z" fill="#FFBE55" stroke="#7A450C" stroke-width="2"/><path d="M12 17a13 13 0 0 0 0 16M36 17a13 13 0 0 1 0 16" stroke="#3F7552" stroke-width="2.5"/><circle cx="24" cy="33" r="2.5" fill="#7A450C"/>'),
      desc: '摇铃之后 0.55 秒会回荡第二圈较小的震波，且摇铃伤害 +1。',
      apply(game) {
        game.player.echoPulse += 1;
        game.player.pulseDamage += 1;
      }
    },
    {
      id: 'magnet',
      name: '引力灯罩',
      tag: '收集 · 效率',
      max: 3,
      icon: iconWrap('<circle cx="24" cy="24" r="5" fill="#E8912B"/><ellipse cx="24" cy="24" rx="18" ry="9" stroke="#C9761A" stroke-width="2" transform="rotate(-25 24 24)"/><ellipse cx="24" cy="24" rx="18" ry="9" stroke="#3F7552" stroke-width="2" transform="rotate(35 24 24)"/><circle cx="39" cy="15" r="2.5" fill="#FFBE55"/>'),
      desc: '星屑从更远的地方飞向你（拾取范围 +45%），灯塔收献距离也变得更宽。',
      apply(game) {
        game.player.magnetRadius *= 1.45;
        game.player.depositRadius *= 1.18;
      }
    },
    {
      id: 'warmShell',
      name: '焦糖外壳',
      tag: '生存 · 体温',
      max: 3,
      icon: iconWrap('<path d="M24 8l13 5v10c0 9-6 14-13 17-7-3-13-8-13-17V13z" fill="#E8912B" stroke="#8A4D06" stroke-width="2"/><path d="M24 17c4 5 5 8 0 11-5-3-4-6 0-11Z" fill="#FFF7E6"/>'),
      desc: '厚实的摇粒绒外套裹住暖意：体温上限 +25，并立即恢复 35 点体温。',
      apply(game) {
        game.player.maxHp += 25;
        game.player.heal(35);
      }
    },
    {
      id: 'iceBlade',
      name: '破冰银刃',
      tag: '进攻 · 冲刺',
      max: 3,
      icon: iconWrap('<path d="M9 35 35 9l4 4-26 26-5 1z" fill="#DDF4FA" stroke="#2B5E7A" stroke-width="2"/><path d="m15 24 8 8M11 39h28" stroke="#E8912B" stroke-width="3"/><path d="m37 6 1 4 4 1-4 1-1 4-1-4-4-1 4-1z" fill="#FFBE55"/>'),
      desc: '冰刀镶上雪亮的刃口：冲刺伤害 +1，冲刺破冰判定范围扩大。',
      apply(game) {
        game.player.dashDamage += 1;
        game.player.dashRadius += 9;
      }
    },
    {
      id: 'sailScarf',
      name: '顺风围巾',
      tag: '滑行 · 极速',
      max: 3,
      icon: iconWrap('<path d="M9 22c8-8 16 6 28-4l3 6C28 34 20 20 12 28z" fill="#D94F36" stroke="#8C2C1B" stroke-width="2"/><path d="M28 30l5 9 6-3-4-8" fill="#E8912B" stroke="#8A4D06" stroke-width="2"/><path d="M7 13h14M5 34h12" stroke="#7FB58F" stroke-width="2"/>'),
      desc: '红围巾吃饱了风：滑行极速 +13%，转向响应更轻盈。',
      apply(game) {
        game.player.speedMult *= 1.13;
        game.player.accelMult *= 1.1;
      }
    },
    {
      id: 'sparkBloom',
      name: '星火溅射',
      tag: '进攻 · 追击',
      max: 3,
      icon: iconWrap('<path d="M24 8l4 11 11 4-11 4-4 11-4-11-11-4 11-4z" fill="#FFBE55" stroke="#A8560B" stroke-width="2"/><circle cx="10" cy="10" r="2.5" fill="#E8912B"/><circle cx="39" cy="37" r="3" fill="#7FB58F"/><circle cx="38" cy="9" r="2" fill="#6FD9F2"/>'),
      desc: '击败寒霜精怪时，爆出会自动追向附近敌人的暖火星（每级多 2 颗）。',
      apply(game) {
        game.player.sparkBloom += 1;
      }
    },
    {
      id: 'auroraShield',
      name: '极光护符',
      tag: '守护 · 护盾',
      max: 3,
      icon: iconWrap('<path d="M24 7 37 14v10c0 9-6.5 14-13 17-6.5-3-13-8-13-17V14z" fill="#D7F6EE" stroke="#3F7552" stroke-width="2.2"/><path d="m18 24 4 4 8-9" stroke="#E8912B" stroke-width="3"/>'),
      desc: '极光凝结成一圈薄盾，周期性替你挡下一次伤害（首次获得立即生成护盾）。',
      apply(game) {
        game.player.shieldInterval = game.player.shieldInterval > 0 ? game.player.shieldInterval - 2 : 13;
        game.player.shieldReady = true;
        game.player.shieldTimer = 0;
      }
    },
    {
      id: 'beaconResonance',
      name: '灯塔共鸣',
      tag: '灯塔 · 增幅',
      max: 2,
      icon: iconWrap('<path d="M19 38h10l-2-20h-6z" fill="#2E2A22"/><path d="M16 18h16l-3-8h-10z" fill="#E8912B" stroke="#7A450C" stroke-width="2"/><circle cx="24" cy="14" r="3" fill="#FFF7E6"/><path d="M12 8l-5-4M36 8l5-4M9 15H3M39 15h6" stroke="#E8912B" stroke-width="2.5"/>'),
      desc: '献灯距离 +30%，摇铃范围扩大；点亮的灯塔还会用光柱灼烧附近的敌人。',
      apply(game) {
        game.player.depositRadius *= 1.3;
        game.player.pulseRadius += 26;
        game.player.beaconBeams += 1;
      }
    },
    {
      id: 'bellHaste',
      name: '长风铃舌',
      tag: '音波 · 频率',
      max: 3,
      icon: iconWrap('<path d="M14 29h20l-4-7v-5a6 6 0 0 0-12 0v5z" fill="#7FB58F" stroke="#2F5E43" stroke-width="2"/><path d="M9 14a19 19 0 0 0 0 22M39 14a19 19 0 0 1 0 22" stroke="#E8912B" stroke-width="2.5"/><circle cx="24" cy="32" r="3" fill="#E8912B"/>'),
      desc: '铜铃摇得更轻快：摇铃冷却缩短 18%，震波半径额外 +20。',
      apply(game) {
        game.player.pulseCooldownMax *= 0.82;
        game.player.pulseRadius += 20;
      }
    },
    {
      id: 'emberHeal',
      name: '薪火相传',
      tag: '续航 · 丰饶',
      max: 3,
      icon: iconWrap('<path d="M11 35c0-6 7-9 13-15 6 6 13 9 13 15a13 13 0 0 1-26 0Z" fill="#E8912B" stroke="#8A4D06" stroke-width="2"/><path d="M24 29c3 3 4 6 0 9-4-3-3-6 0-9Z" fill="#FFF7E6"/><path d="M36 9l1.5 4L42 14.5 38 16l-1.5 4L35 16l-4-1.5L35 13z" fill="#7FB58F"/>'),
      desc: '每一颗星屑都更暖：拾取星屑额外恢复体温，所有得分提升 20%。',
      apply(game) {
        game.player.emberHealBonus += 1.5;
        game.player.scoreMult += 0.2;
      }
    }
  ];

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  W.clamp = clamp;
  W.lerp = (a, b, t) => a + (b - a) * t;
  W.rand = (lo, hi) => lo + Math.random() * (hi - lo);
  W.randInt = (lo, hi) => Math.floor(lo + Math.random() * (hi - lo + 1));
  W.choose = (arr) => arr[Math.floor(Math.random() * arr.length)];
  W.dist2 = (ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    return dx * dx + dy * dy;
  };
  W.dist = (ax, ay, bx, by) => Math.sqrt(W.dist2(ax, ay, bx, by));
  W.angleDiff = (a, b) => {
    let d = (b - a) % W.TAU;
    if (d > Math.PI) d -= W.TAU;
    if (d < -Math.PI) d += W.TAU;
    return d;
  };
  W.easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  W.formatNum = (n) => Math.floor(n).toLocaleString('zh-CN');

  W.RNG = class RNG {
    constructor(seed) {
      this.s = (seed >>> 0) || 0x9e3779b9;
    }
    next() {
      let t = (this.s += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(lo, hi) {
      return lo + this.next() * (hi - lo);
    }
    int(lo, hi) {
      return Math.floor(this.range(lo, hi + 1));
    }
    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    }
  };

  W.multForCombo = function (combo) {
    return Math.min(8, 1 + Math.floor(combo / 8) * 0.5);
  };
})();
