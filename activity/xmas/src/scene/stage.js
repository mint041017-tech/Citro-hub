// 舞台：树与星河之间的变形、镜头、照片挂在哪里。只算数，不碰画布；每帧 step() 推进，frame() 给出渲染器要的全部数值
import { CARD_STRIDE, FLOOR, FOV, GALAXY, HALF_FOV, MAX_CARDS, SHORE, STAGGER, STAR, THREAD_STRIDE, TREE, treeRadius } from './layout.js';
import {
  GOLDEN_ANGLE,
  TAU,
  add,
  approach,
  burstEase,
  clamp01,
  cross,
  dot,
  gatherEase,
  lerp,
  lookAt,
  mix,
  multiply,
  normalize,
  perspective,
  project,
  rotateAround,
  rotateY,
  scale,
  smooth,
  subtract,
} from './math.js';

const UP = [0, 1, 0];
/** 画面里至少要装下这么大的范围，中心在 LOOK_AT 的高度 */
const VIEW = { height: 8.4, width: 5.2 };
const LOOK_AT = -1;
const PHOTO = { width: 0.82, height: 1.025 };
/** 散开与聚拢各要几秒 */
const MORPH_SECONDS = { galaxy: 1.25, tree: 1.4, opening: 2.6 };
const SPIN = 0.105;
const IGNITE_SECONDS = 2;
const ARRIVE_SECONDS = 5.2;
/** 拿起来的照片离镜头多远 */
const FOCUS_DISTANCE = 5.5;
const ZOOM = { near: 0.42, far: 1.25 };
const BURST_GLOW = 1.05;
const LONG_AGO = -1e4;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** 照片从一处移到另一处的中间姿态 */
function between(from, to, t) {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const up = normalize(mix(from.up, to.up, t), to.up);
  const right = mix(from.right, to.right, t);
  return {
    center: mix(from.center, to.center, t),
    right: normalize(subtract(right, scale(up, dot(right, up))), to.right),
    up,
    size: lerp(from.size, to.size, t),
  };
}

/** 新挂上的照片弹出来 */
const pop = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** 点在不在凸多边形里 */
function inside(corners, x, y) {
  let side = 0;
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % corners.length];
    const turn = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (turn === 0) continue;
    if (side !== 0 && turn !== side) return false;
    side = turn;
  }
  return true;
}

export class Stage {
  /** tree 或 galaxy */
  mode = 'tree';
  /** 片头期间先不点亮 */
  hold = false;
  /** 拿起来的是第几张，没有就是 -1 */
  focused = -1;
  /** 大图准备好了，换成清晰的那张 */
  sharpFace = false;

  /** 系统要求减少动态效果 */
  #still;
  #clock = 0;
  /** 画面里的时间，#still 时停住 */
  #time = 0;
  /** 0 是树，1 是星河 */
  #morph;
  #ignite;
  #arrival;
  #glow;
  #yaw = 0;
  #pitch = 0.12;
  #spin;
  /** 手势指定的转速，null 是没有 */
  #steering = null;
  #grabbed = false;
  #fling = 0;
  #hovered = -1;
  #focusing = 0;
  #zoom = 1;
  #zoomTarget = 1;
  #rise = 0;
  #riseTarget = 0;
  #halfHeight = VIEW.height;
  #pulse = 0;
  #pulseTarget = 0;
  /** 最近两次爆闪的时刻，轮流用 */
  #burstAt = [LONG_AGO, LONG_AGO];
  #nextBurst = 0;
  #tilt = [0, 0];
  #tiltTarget = [0, 0];
  #pointer = [0, 0];
  #pointerTarget = [0, 0];
  #pointing = 0;
  #pointingTarget = 0;
  #stir = 0;
  #cards = [];
  /** 每张照片这一帧的姿态 */
  #poses = [];
  #eye = [0, 0, 1];
  #width = 1;
  #height = 1;

  // 每帧重复使用的缓冲
  #view = new Float32Array(16);
  #proj = new Float32Array(16);
  #viewProj = new Float32Array(16);
  #bursts = new Float32Array(2);
  #pointerData = new Float32Array(4);
  #cardData = new Float32Array(MAX_CARDS * CARD_STRIDE);
  #threadData = new Float32Array(MAX_CARDS * THREAD_STRIDE);

  constructor(still) {
    this.#still = still;
    this.#morph = still ? 0 : 1;
    this.#spin = still ? 0 : SPIN;
    this.#glow = this.#ignite = this.#arrival = still ? 1 : 0;
  }

  layerOf(index) {
    return this.#cards[index]?.layer;
  }

  add(layer) {
    this.#cards.push({ layer, born: this.#clock, focus: 0, hover: 0 });
  }

  remove(index) {
    this.#hovered = -1;
    if (index === this.focused) this.release();
    else if (index < this.focused) this.focused--;
    this.#cards.splice(index, 1);
  }

  clear() {
    this.#hovered = -1;
    this.release();
    this.#cards = [];
  }

  /** 散开或聚拢，返回有没有变化。中途改主意时，从眼下的位置接着走 */
  setMode(mode) {
    if (this.mode === mode) return false;
    const now = clamp01(this.#ease(this.#morph));
    this.mode = mode;
    // 两条曲线都会冲过头，已经到位时不用找，否则会找到冲过头的那一刻，画面顿一下
    let [low, high] = now === 1 ? [1, 1] : [0, 1];
    for (let i = 0; i < 16; i++) {
      const middle = (low + high) / 2;
      if (this.#ease(middle) < now) low = middle;
      else high = middle;
    }
    this.#morph = (low + high) / 2;
    return true;
  }

  focus(index) {
    this.focused = index;
    this.sharpFace = false;
    this.#tiltTarget = [0, 0];
  }

  release() {
    this.focused = -1;
    this.sharpFace = false;
  }

  grab() {
    this.#grabbed = true;
    this.#fling = 0;
  }

  /** dx、dy 是占画面高度的比例 */
  drag(dx, dy, seconds) {
    const turn = dx * 3.2;
    this.#yaw += turn;
    this.#pitch = clamp(this.#pitch + dy * 1.2, -0.12, 0.5);
    if (seconds > 0) this.#fling = lerp(this.#fling, turn / seconds, 0.6);
  }

  /** 松手。停了一会儿再松就不甩出去 */
  letGo(idleSeconds) {
    this.#grabbed = false;
    this.#spin = idleSeconds > 0.08 ? 0 : clamp(this.#fling, -6, 6);
  }

  /** anchor 是指针在画面里的高度（-1 到 1），缩放时那一处不动 */
  zoom(by, anchor = 0) {
    const zoom = clamp(this.#zoomTarget * by, ZOOM.near, ZOOM.far);
    const limit = this.#halfHeight * Math.max(0, 1 - zoom);
    this.#riseTarget = clamp(this.#riseTarget + anchor * this.#halfHeight * (this.#zoomTarget - zoom), -limit, limit);
    this.#zoomTarget = zoom;
  }

  /** 音乐此刻的响度 */
  beat(level) {
    this.#pulseTarget = this.#still ? 0 : level;
  }

  steer(speed) {
    this.#steering = speed;
  }

  nudge(speed) {
    this.#spin += speed;
  }

  burst() {
    if (this.#still) return;
    this.#burstAt[this.#nextBurst] = this.#clock;
    this.#nextBurst = 1 - this.#nextBurst;
  }

  point(index) {
    this.#hovered = index;
  }

  tiltTowards(x, y) {
    this.#tiltTarget = [x, y];
  }

  hover(x, y) {
    const moved = Math.hypot(x - this.#pointerTarget[0], y - this.#pointerTarget[1]);
    if (!this.#still) this.#stir = Math.min(1.5, this.#stir + moved * 2.2);
    this.#pointerTarget = [x, y];
    this.#pointingTarget = 1;
  }

  hoverLeave() {
    this.#pointingTarget = 0;
  }

  step(seconds) {
    const towards = (value, target, rate) => approach(value, target, rate, seconds);
    const towardsBoth = ([x, y], [tx, ty], rate) => [towards(x, tx, rate), towards(y, ty, rate)];
    this.#clock += seconds;
    if (!this.#still) this.#time += seconds;
    this.#arrival = Math.min(1, this.#arrival + seconds / ARRIVE_SECONDS);

    const left = (this.mode === 'galaxy' ? 1 : 0) - this.#morph;
    // 片头第一次聚拢慢一些，与标题的节奏对上
    const opening = this.mode === 'tree' && this.#ignite === 0;
    this.#morph += Math.sign(left) * Math.min(Math.abs(left), seconds / (this.#still ? 0.8 : MORPH_SECONDS[opening ? 'opening' : this.mode]));
    if (!this.#grabbed) {
      const idle = this.#still ? 0 : SPIN * (1 + 0.7 * this.#morph);
      this.#spin = towards(this.#spin, this.#steering ?? idle, this.#steering === null ? 1.2 : 4);
      this.#yaw += this.#spin * seconds;
    }
    this.#cards.forEach((card, i) => {
      card.focus = towards(card.focus, i === this.focused ? 1 : 0, 5);
      card.hover = towards(card.hover, i === this.#hovered && this.focused < 0 ? 1 : 0, 12);
    });
    this.#focusing = towards(this.#focusing, this.focused >= 0 ? 1 : 0, 4);
    this.#pulse = towards(this.#pulse, this.#pulseTarget, this.#pulseTarget > this.#pulse ? 30 : 5);
    this.#zoom = towards(this.#zoom, this.#zoomTarget, 8);
    this.#rise = towards(this.#rise, this.#riseTarget, 8);
    this.#tilt = towardsBoth(this.#tilt, this.#tiltTarget, 6);
    this.#pointer = towardsBoth(this.#pointer, this.#pointerTarget, 8);
    this.#pointing = towards(this.#pointing, this.#pointingTarget, 3.5);
    this.#stir = towards(this.#stir, 0, 2.8);

    // 聚成树以后点亮，亮透的一刻爆闪一次
    if (this.#ignite < 1 && this.#morph < 0.05 && !this.hold) {
      this.#ignite = Math.min(1, this.#ignite + seconds / IGNITE_SECONDS);
      if (this.#ignite === 1) this.burst();
    }
    const gathered = 1 - smooth(clamp01(this.#morph / 0.25));
    this.#glow = towards(this.#glow, (0.35 + 0.65 * gathered) * (this.#ignite === 1 ? 1 : 0.6), 2.5);
  }

  /** width、height 是画布像素，maxBlur 是虚化光斑的上限 */
  frame(width, height, maxBlur) {
    this.#width = width;
    this.#height = height;
    const aspect = width / height;
    const eased = this.#ease(this.#morph);
    const fit = Math.max(VIEW.height / HALF_FOV, VIEW.width / (HALF_FOV * aspect));
    const away = 1 - smooth(this.#arrival);
    this.#halfHeight = fit * HALF_FOV;
    const distance = fit * (1 - 0.24 * eased + 0.5 * away) * this.#zoom;
    const focusing = smooth(this.#focusing);

    // 镜头跟着指针轻轻偏一点
    const sway = this.#grabbed || this.#still ? 0 : this.#pointing * (1 - focusing * 0.7);
    const heading = this.#pointer[0] * 0.055 * sway;
    const pitch = this.#pitch + 0.28 * eased - 0.1 * away + this.#pointer[1] * 0.03 * sway;
    const target = [0, LOOK_AT + (this.#halfHeight - VIEW.height) * 0.8 + 2.4 * away + this.#rise, 0];
    const flat = Math.cos(pitch) * distance;
    this.#eye = [Math.sin(heading) * flat, LOOK_AT + Math.sin(pitch) * distance + this.#rise, Math.cos(heading) * flat];
    lookAt(this.#view, this.#eye, target, UP);
    perspective(this.#proj, FOV, aspect, 0.1, 200);
    multiply(this.#viewProj, this.#proj, this.#view);
    this.#layCards(normalize(subtract(target, this.#eye)), aspect);

    this.#burstAt.forEach((at, i) => (this.#bursts[i] = this.#clock - at));
    const sinceBurst = Math.min(...this.#bursts);
    this.#pointerData.set([...this.#pointer, this.#still ? 0 : this.#pointing, this.#still ? 0 : this.#stir]);
    return {
      view: this.#view,
      proj: this.#proj,
      viewProj: this.#viewProj,
      eye: this.#eye,
      time: this.#time,
      morph: this.#morph,
      blast: this.mode === 'galaxy' ? 1 : 0,
      yaw: this.#yaw,
      glow: this.#glow * (1 + 0.45 * this.#pulse) + BURST_GLOW * Math.exp(-sinceBurst * 2.5),
      pulse: this.#pulse,
      ignite: this.#ignite,
      scale: (fit + SHORE) / (distance + SHORE),
      bursts: this.#bursts,
      sinceBurst,
      pointer: this.#pointerData,
      dim: 1 - 0.55 * focusing,
      base: this.#onScreen([0, FLOOR, 0]),
      star: this.#onScreen(this.#starPoint()),
      presence: 1 - smooth(clamp01(this.#morph / 0.5)),
      focus: lerp(distance, FOCUS_DISTANCE, focusing),
      aperture: lerp(0.012, 0.6, focusing),
      maxBlur,
      pixelScale: height / (2 * HALF_FOV),
      cards: this.#cardData,
      threads: this.#threadData,
      cardCount: this.#cards.length,
    };
  }

  /** 画布上这一点压着第几张照片，没有返回 -1 */
  hit(x, y) {
    let found = -1;
    let nearest = Infinity;
    this.#poses.forEach((pose, i) => {
      const across = (PHOTO.width * pose.size) / 2;
      const along = (PHOTO.height * pose.size) / 2;
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([u, v]) => this.#project(add(pose.center, add(scale(pose.right, u * across), scale(pose.up, v * along)))));
      if (corners.includes(null) || !inside(corners, x, y)) return;
      const depth = Math.min(...corners.map((corner) => corner[2]));
      if (depth < nearest) [nearest, found] = [depth, i];
    });
    return found;
  }

  hitsStar(x, y, radius) {
    const star = this.#project(this.#starPoint());
    return star !== null && Math.hypot(star[0] - x, star[1] - y) < radius;
  }

  /** 离这一点最近、且在 radius 以内的照片，没有返回 -1 */
  nearest(x, y, radius) {
    let found = -1;
    let closest = radius;
    this.#poses.forEach((pose, i) => {
      const at = this.#project(pose.center);
      if (!at) return;
      const away = Math.hypot(at[0] - x, at[1] - y);
      if (away < closest) [closest, found] = [away, i];
    });
    return found;
  }

  #project(point) {
    return project(this.#viewProj, point, this.#width, this.#height);
  }

  /** 占画面的比例，原点在左下；看不见时放到画面外 */
  #onScreen(point) {
    const at = this.#project(point);
    return at ? [at[0] / this.#width, 1 - at[1] / this.#height] : [0.5, -1];
  }

  #ease(t) {
    return this.mode === 'galaxy' ? burstEase(t) : gatherEase(t);
  }

  #starPoint() {
    return mix(STAR, [0, GALAXY.center, 0], clamp01(this.#ease(this.#morph)));
  }

  #layCards(forward, aspect) {
    const count = this.#cards.length;
    const held = this.#inHand(forward, aspect);
    this.#poses = this.#cards.map((card, i) => {
      // 一张接一张地动身
      const travelled = clamp01(this.#ease(clamp01((this.#morph - (i / count) * STAGGER) / (1 - STAGGER))));
      const popped = pop(clamp01((this.#clock - card.born) / 0.9));
      const hung = this.#onTree(i, count);
      const placed = between(between(hung, this.#inGalaxy(i, count), travelled), held, smooth(card.focus));
      const lift = smooth(card.hover) * (1 - card.focus);
      const towardsEye = normalize(subtract(this.#eye, placed.center));
      const pose = { ...placed, center: add(placed.center, scale(towardsEye, 0.5 * lift)), size: placed.size * popped * (1 + 0.16 * lift) };

      const shade = 1 - 0.6 * this.#focusing * (1 - card.focus);
      const light = (lerp(lerp(0.5, 0.56, travelled), 0.66, card.focus) + 0.1 * lift) * shade;
      const sharp = i === this.focused && this.sharpFace ? 1 : 0;
      this.#cardData.set(
        [...pose.center, ...scale(pose.right, PHOTO.width * pose.size), ...scale(pose.up, PHOTO.height * pose.size), card.layer, light, sharp, 0],
        i * CARD_STRIDE,
      );
      const top = add(pose.center, scale(pose.up, (PHOTO.height * pose.size) / 2));
      const thread = (1 - clamp01(Math.max(travelled, card.focus) * 3)) * popped;
      this.#threadData.set([...top, thread, ...hung.anchor, thread], i * THREAD_STRIDE);
      return pose;
    });
  }

  /** 挂在树上，轻轻地晃；anchor 是挂线系在枝上的地方 */
  #onTree(i, count) {
    const e = 0.14 + 0.62 * ((i + 0.5) / count);
    const angle = i * GOLDEN_ANGLE + 0.9;
    const y = TREE.base + e * TREE.height;
    const lower = Math.max(0, e - (PHOTO.height + 0.35) / TREE.height);
    const radius = Math.max(treeRadius(lower), treeRadius(e)) + 0.3;
    const twist = Math.sin(this.#time * 0.35 + i * 2.3) * 0.1;
    const swing = Math.sin(this.#time * 0.7 + i * 1.7) * 0.04;
    const facing = [Math.cos(angle + twist), 0, Math.sin(angle + twist)];
    const right = rotateAround([facing[2], 0, -facing[0]], facing, swing);
    const up = rotateAround(UP, facing, swing);
    const hook = [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
    const branch = treeRadius(Math.min(1, e + 0.05)) * 0.85;
    const turned = (v) => rotateY(v, this.#yaw);
    return {
      center: turned(subtract(hook, scale(up, PHOTO.height / 2 + 0.05))),
      right: turned(right),
      up: turned(up),
      size: 1,
      anchor: turned([Math.cos(angle) * branch, y + 0.45, Math.sin(angle) * branch]),
    };
  }

  /** 环绕着星河，正面朝镜头 */
  #inGalaxy(i, count) {
    const radius = GALAXY.radius * (0.52 + 0.16 * ((i * 0.618034) % 1));
    const angle = (i / count) * TAU + this.#yaw;
    const lift = (((i * 0.381966 + 0.25) % 1) - 0.5) * 6.4 + Math.sin(this.#time * 0.6 + i * 1.7) * 0.25;
    const center = [Math.sin(angle) * radius, GALAXY.center + lift, Math.cos(angle) * radius];
    const facing = normalize(subtract(this.#eye, center));
    const right = normalize(cross(UP, facing), [1, 0, 0]);
    const swing = Math.sin(this.#time * 0.45 + i * 2.3) * 0.07;
    return { center, right: rotateAround(right, facing, swing), up: rotateAround(cross(facing, right), facing, swing), size: 1.3 };
  }

  /** 拿到眼前，跟着指针倾斜 */
  #inHand(forward, aspect) {
    const right = normalize(cross(forward, UP), [1, 0, 0]);
    const up = cross(right, forward);
    const height = 2 * FOCUS_DISTANCE * HALF_FOV;
    const float = Math.sin(this.#time * 0.8) * 0.04;
    const tilted = rotateAround(right, up, this.#tilt[0] * 0.3);
    return {
      center: add(add(this.#eye, scale(forward, FOCUS_DISTANCE)), scale(up, height * 0.03 + float)),
      right: tilted,
      up: rotateAround(up, tilted, this.#tilt[1] * 0.25),
      size: Math.min((height * 0.62) / PHOTO.height, (height * aspect * 0.84) / PHOTO.width),
    };
  }
}
