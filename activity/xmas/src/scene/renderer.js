// 把一帧画出来：天空 → 烟花 → 礼物与玩偶 → 枝叶 → 球饰 → 照片 → 挂线 → 发光的粒子 → 泛光 → 调色
import { FACE, FOCUS_FACE, FONT } from '../photos/card-face.js';
import { createDecor } from './decor.js';
import { canvasTexture, compile, compiled, photoTexture, renderTarget, staticBuffer, tableTexture, uniformsOf, vertexArray } from './gl.js';
import { CARD_STRIDE, FLOOR, HALF_FOV, MAX_CARDS, SHORE, THREAD_STRIDE } from './layout.js';
import { clamp01, smooth } from './math.js';
import { NOISE, noiseTable } from './noise.js';
import { STRIDE } from './particles.js';
import { SOURCES, glowSource, skySource } from './shaders.js';
import { SHELLS, shellsAt } from './shells.js';
import { SPRAY, createSprays } from './sprays.js';
import { themeOf } from './themes.js';

/** 背景场景，顺序就是着色器里的 PLACE */
export const PLACES = ['night', 'aurora', 'village', 'moon', 'fireworks'];
const AURORA = PLACES.indexOf('aurora');
const FIREWORKS = PLACES.indexOf('fireworks');
/** 与 fireworks.vert.glsl 的 SPINE 对应；最后一朵的星多一些 */
const FIREWORK = { corners: 32, stars: 150, finale: 320 };
/** 上半年看到的是今年，下半年是明年 */
const NEXT_YEAR = ((now) => now.getFullYear() + Number(now.getMonth() > 5))(new Date());

const BLOOM = { levels: 4, threshold: 0.92, strength: 0.5 };
/** 绒毛一层层往外长 */
const FUR_SHELLS = 9;
const TRAIN_SPEED = 0.16;

export class Renderer {
  #gl;
  #programs;
  #uniforms;
  /** 每个场景的天空，选到时才编译 */
  #skies = [];
  /** 极光的光幕很柔，用一半的宽高画，再铺到天上 */
  #glow = null;
  #glowTarget = null;
  #year = null;
  #palette;
  #colors;
  #noise;
  #shells;
  #arrays;
  #buffers;
  #counts;
  #solid;
  #glowing;
  #faces;
  #focusFace;
  #stale = { faces: false, focus: false };
  #hdr;
  #samples;
  #maxPoint;
  #width = 0;
  #height = 0;
  #multisampled = null;
  #target = null;
  #bloom = [];

  /** 浏览器不支持 WebGL2 或着色器编译不过时返回 null */
  static async create(canvas, particles) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const sources = { night: skySource(0), ...SOURCES };
    const programs = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, compile(gl, source)]));
    return (await compiled(gl, Object.values(programs), '圣诞树')) ? new Renderer(gl, programs, particles) : null;
  }

  constructor(gl, programs, { data, solid }) {
    this.#gl = gl;
    this.#programs = programs;
    this.#uniforms = Object.fromEntries(Object.entries(programs).map(([name, program]) => [name, uniformsOf(gl, program)]));
    this.#skies[0] = { program: programs.night, uniforms: this.#uniforms.night };

    // 实心的球饰单独画，其余发光的在它前后两段
    const rest = solid.first + solid.count;
    this.#solid = solid;
    this.#glowing = [
      [0, solid.first],
      [rest, data.length / STRIDE - rest],
    ];
    this.#hdr = gl.getExtension('EXT_color_buffer_float') !== null;
    const samples = this.#hdr ? [...gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES)] : [gl.getParameter(gl.MAX_SAMPLES)];
    this.#samples = Math.min(4, ...samples);
    this.#maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] ?? 64;

    this.#palette = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.#palette);
    gl.bufferData(gl.UNIFORM_BUFFER, themeOf().data, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.#palette);

    this.#noise = tableTexture(gl, noiseTable(), NOISE);
    this.#shells = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, this.#shells);
    gl.bufferData(gl.UNIFORM_BUFFER, shellsAt(0, 1, themeOf().data).data, gl.DYNAMIC_DRAW);
    this.#colors = themeOf().data;

    const sprays = createSprays();
    const decor = createDecor();
    this.#counts = { sprays: sprays.length / SPRAY, train: decor.train, toys: decor.toys, fur: decor.fur, decor: decor.indices.length };
    this.#buffers = { cards: gl.createBuffer(), threads: gl.createBuffer() };
    this.#arrays = {
      particles: vertexArray(gl, staticBuffer(gl, data), [3, 3, 4]),
      decor: vertexArray(gl, staticBuffer(gl, decor.data), [3, 3, 1], { indices: decor.indices }),
      sprays: vertexArray(gl, staticBuffer(gl, sprays), [3, 3, 4], { divisor: 1 }),
      cards: vertexArray(gl, this.#buffers.cards, [3, 3, 3, 4], { divisor: 1, capacity: MAX_CARDS }),
      threads: vertexArray(gl, this.#buffers.threads, [4], { capacity: MAX_CARDS * 2 }),
    };
    this.#faces = photoTexture(gl, FACE, MAX_CARDS);
    this.#focusFace = photoTexture(gl, FOCUS_FACE);

    this.#use('cards');
    gl.uniform1i(this.#uniforms.cards.uFaces, 0);
    gl.uniform1i(this.#uniforms.cards.uFocusFace, 1);
    this.#use('composite');
    gl.uniform1i(this.#uniforms.composite.uScene, 0);
    gl.uniform1i(this.#uniforms.composite.uBloom, 1);
    this.#use('prefilter');
    gl.uniform1f(this.#uniforms.prefilter.uThreshold, BLOOM.threshold);
  }

  /** 换用一个程序，返回它的 uniform */
  #use(name) {
    this.#gl.useProgram(this.#programs[name]);
    return this.#uniforms[name];
  }

  setPalette(data) {
    const gl = this.#gl;
    this.#colors = data;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.#palette);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, data);
  }

  /** 场景能不能画了；第一次问到时开始编译 */
  prepare(place) {
    this.#skies[place] ??= this.#compileSky(place);
    return this.#skies[place].uniforms !== null;
  }

  #compileSky(place) {
    const gl = this.#gl;
    const sky = { program: compile(gl, skySource(place)), uniforms: null };
    const glow = place === AURORA ? { program: compile(gl, glowSource), uniforms: null } : null;
    const parts = glow ? [glow, sky] : [sky];
    compiled(gl, parts.map(({ program }) => program), `场景 ${place} `).then((ok) => {
      if (ok) for (const part of parts) part.uniforms = uniformsOf(gl, part.program);
    });
    if (glow) this.#glow = glow;
    if (place === FIREWORKS) document.fonts.load(`400 64px ${FONT.script}`, String(NEXT_YEAR)).finally(() => this.#writeYear());
    return sky;
  }

  /** 烟花里的年份：左半张写前两位，右半张写后两位 */
  #writeYear() {
    const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 160 });
    const pen = canvas.getContext('2d');
    pen.font = `400 150px ${FONT.script}`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillStyle = pen.strokeStyle = '#fff';
    pen.lineWidth = 5;
    const year = String(NEXT_YEAR);
    [year.slice(0, 2), year.slice(2)].forEach((digits, i) => {
      pen.fillText(digits, 128 + 256 * i, 84);
      pen.strokeText(digits, 128 + 256 * i, 84);
    });
    this.#year = canvasTexture(this.#gl, canvas);
  }

  resize(width, height) {
    if (width === this.#width && height === this.#height) return;
    const gl = this.#gl;
    this.#width = width;
    this.#height = height;
    gl.canvas.width = width;
    gl.canvas.height = height;
    this.#release();
    const format = this.#hdr
      ? { internal: gl.R11F_G11F_B10F, format: gl.RGB, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };

    if (this.#samples > 1) {
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      const renderbuffers = [
        [format.internal, gl.COLOR_ATTACHMENT0],
        [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
      ].map(([internal, attachment]) => {
        const renderbuffer = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.#samples, internal, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, renderbuffer);
        return renderbuffer;
      });
      this.#multisampled = { framebuffer, renderbuffers };
    }

    this.#target = { ...renderTarget(gl, width, height, format), depth: null };
    if (!this.#multisampled) {
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      this.#target.depth = depth;
    }
    this.#glowTarget = renderTarget(gl, Math.ceil(width / 2), Math.ceil(height / 2), format);
    for (let level = 1; level <= BLOOM.levels; level++)
      this.#bloom.push(renderTarget(gl, Math.max(1, Math.round(width / 2 ** level)), Math.max(1, Math.round(height / 2 ** level)), format));
  }

  #release() {
    const gl = this.#gl;
    for (const target of [this.#target, this.#glowTarget, ...this.#bloom]) {
      if (!target) continue;
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    if (this.#target?.depth) gl.deleteRenderbuffer(this.#target.depth);
    if (this.#multisampled) {
      gl.deleteFramebuffer(this.#multisampled.framebuffer);
      this.#multisampled.renderbuffers.forEach((renderbuffer) => gl.deleteRenderbuffer(renderbuffer));
    }
    this.#multisampled = null;
    this.#target = null;
    this.#bloom = [];
  }

  /** 更新树上第 layer 张照片 */
  setFace(layer, canvas) {
    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.#faces);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, FACE.width, FACE.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    this.#stale.faces = true;
  }

  /** 更新拿起来看的那张大图 */
  setFocusFace(canvas) {
    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D, this.#focusFace);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FOCUS_FACE.width, FOCUS_FACE.height, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    this.#stale.focus = true;
  }

  #refreshMipmaps() {
    const gl = this.#gl;
    if (this.#stale.faces) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.#faces);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    }
    if (this.#stale.focus) {
      gl.bindTexture(gl.TEXTURE_2D, this.#focusFace);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.#stale = { faces: false, focus: false };
  }

  /** frame 来自 Stage.frame()，另加 place、from（场景编号）与 veil（切换进度） */
  draw(frame) {
    const target = this.#target;
    if (!target) return;
    const gl = this.#gl;
    const showing = (place) => frame.place === place || (frame.veil < 1 && frame.from === place);
    const shells = showing(FIREWORKS) ? this.#launch(frame) : null;
    if (showing(AURORA)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.#glowTarget.framebuffer);
      gl.viewport(0, 0, this.#glowTarget.width, this.#glowTarget.height);
      this.#paintSky(frame, shells, this.#glow, 1);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#multisampled?.framebuffer ?? target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.#drawSky(frame, shells);
    if (shells) this.#drawFireworks(frame, shells);
    gl.enable(gl.DEPTH_TEST);
    if (frame.presence > 0.01) this.#drawDecor(frame);
    if (frame.morph < 0.4) this.#drawSprays(frame);
    this.#drawOrnaments(frame);
    if (frame.cardCount > 0) this.#drawCards(frame);

    // 往下都是发光的，叠加上去，不写深度
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (frame.cardCount > 0) this.#drawThreads(frame);
    this.#drawParticles(frame);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);

    if (this.#multisampled) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.#multisampled.framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer);
      gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      // 多重采样的内容合并完就没用了，告诉显卡不必写回内存，手机上省下大量带宽
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    }
    this.#drawBloom(target);
    this.#composite(frame, target);
  }

  /** 这一刻天上有哪些烟花，写进着色器共用的缓冲 */
  #launch(frame) {
    const gl = this.#gl;
    const shells = shellsAt(frame.time, this.#width / this.#height, this.#colors);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.#shells);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, shells.data);
    return shells;
  }

  #drawSky(frame, shells) {
    const gl = this.#gl;
    const fading = frame.veil < 1;
    this.#paintSky(frame, shells, this.#skies[fading ? frame.from : frame.place], 1);
    if (!fading) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.#paintSky(frame, shells, this.#skies[frame.place], frame.veil);
    gl.disable(gl.BLEND);
  }

  #paintSky(frame, shells, { program, uniforms }, veil) {
    const gl = this.#gl;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.#year);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.#noise);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.#glowTarget.texture);
    gl.uniform1f(uniforms.uAspect, this.#width / this.#height);
    gl.uniform1f(uniforms.uIgnite, frame.ignite);
    gl.uniform1f(uniforms.uTime, frame.time);
    gl.uniform1f(uniforms.uYaw, frame.yaw);
    gl.uniform1f(uniforms.uMorph, frame.morph);
    gl.uniform1f(uniforms.uBurst, frame.sinceBurst);
    gl.uniform2fv(uniforms.uBase, frame.base);
    gl.uniform2fv(uniforms.uStar, frame.star);
    gl.uniform1f(uniforms.uDim, frame.dim);
    gl.uniform4fv(uniforms.uPointer, frame.pointer);
    gl.uniform1f(uniforms.uPulse, frame.pulse);
    gl.uniform1f(uniforms.uVeil, veil);
    gl.uniform1f(uniforms.uScale, frame.scale);
    gl.uniform3fv(uniforms.uEye, frame.eye);
    gl.uniformMatrix4fv(uniforms.uView, false, frame.view);
    gl.uniform1i(uniforms.uYear, 0);
    gl.uniform1i(uniforms.uNoise, 1);
    gl.uniform1i(uniforms.uGlow, 2);
    if (shells) gl.uniform1i(uniforms.uBurstShells, shells.burst);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  #drawFireworks(frame, shells) {
    const showing = (frame.place === FIREWORKS ? frame.veil : 0) + (frame.from === FIREWORKS ? 1 - frame.veil : 0);
    const strength = showing * (1 - smooth(clamp01((frame.morph - 0.05) / 0.7)));
    if (strength <= 0) return;
    const gl = this.#gl;
    const uniforms = this.#use('fireworks');
    // 对岸的地面投到屏幕上的高度，烟花从那里升起
    const [x, y, z] = frame.eye;
    const away = Math.hypot(x, z) || 1;
    const shore = [(-x / away) * SHORE - x, FLOOR - y, (-z / away) * SHORE - z];
    const inView = (row) => frame.view[row] * shore[0] + frame.view[row + 4] * shore[1] + frame.view[row + 8] * shore[2];
    gl.uniform1f(uniforms.uTime, frame.time);
    gl.uniform1f(uniforms.uAspect, this.#width / this.#height);
    gl.uniform1f(uniforms.uGround, 0.5 + (0.5 * inView(1)) / Math.max(-inView(2), 0.1) / HALF_FOV);
    gl.uniform1f(uniforms.uPixel, 1 / (this.#height * frame.scale));
    gl.uniform1f(uniforms.uScale, frame.scale);
    gl.uniform1f(uniforms.uStrength, strength * frame.dim);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    shells.stars.forEach((index, slot) => {
      gl.uniform1i(uniforms.uShell, slot);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, FIREWORK.corners, index === SHELLS - 1 ? FIREWORK.finale : FIREWORK.stars);
    });
    gl.disable(gl.BLEND);
  }

  #drawDecor(frame) {
    const gl = this.#gl;
    const { train, toys, fur, decor } = this.#counts;
    const triangles = (from, to) => gl.drawElements(gl.TRIANGLES, to - from, gl.UNSIGNED_INT, from * 4);
    const uniforms = this.#use('decor');
    gl.uniformMatrix4fv(uniforms.uViewProj, false, frame.viewProj);
    gl.uniform1f(uniforms.uPresence, frame.presence);
    gl.uniform3fv(uniforms.uEye, frame.eye);
    gl.uniform1f(uniforms.uIgnite, frame.ignite);
    gl.uniform1f(uniforms.uDim, frame.dim);
    gl.uniform1f(uniforms.uTime, frame.time);
    gl.bindVertexArray(this.#arrays.decor);

    // 雪堆的边缘渐渐融进地面，所以要混合
    gl.uniform1i(uniforms.uShell, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(uniforms.uYaw, frame.yaw);
    triangles(0, train);
    gl.uniform1f(uniforms.uYaw, frame.yaw + frame.time * TRAIN_SPEED);
    triangles(train, toys);
    gl.uniform1f(uniforms.uYaw, frame.yaw);
    triangles(toys, fur);
    gl.disable(gl.BLEND);

    // 从最外一层往里画，被外层挡住的不用再算
    gl.uniform1i(uniforms.uShell, FUR_SHELLS);
    gl.drawElementsInstanced(gl.TRIANGLES, decor - fur, gl.UNSIGNED_INT, fur * 4, FUR_SHELLS);
  }

  #drawSprays(frame) {
    const gl = this.#gl;
    const uniforms = this.#use('sprays');
    gl.uniformMatrix4fv(uniforms.uViewProj, false, frame.viewProj);
    gl.uniform3fv(uniforms.uEye, frame.eye);
    gl.uniform1f(uniforms.uYaw, frame.yaw);
    gl.uniform1f(uniforms.uMorph, frame.morph);
    gl.uniform1f(uniforms.uTime, frame.time);
    gl.uniform1f(uniforms.uIgnite, frame.ignite);
    gl.uniform1f(uniforms.uDim, frame.dim);
    gl.uniform1f(uniforms.uPulse, frame.pulse);
    gl.uniform1i(uniforms.uPlace, frame.place);
    gl.uniform1i(uniforms.uFrom, frame.from);
    gl.uniform1f(uniforms.uVeil, frame.veil);
    gl.bindVertexArray(this.#arrays.sprays);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.#counts.sprays);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  #drawOrnaments(frame) {
    const gl = this.#gl;
    const uniforms = this.#use('particles');
    gl.uniformMatrix4fv(uniforms.uView, false, frame.view);
    gl.uniformMatrix4fv(uniforms.uProj, false, frame.proj);
    gl.uniform1f(uniforms.uTime, frame.time);
    gl.uniform1f(uniforms.uMorph, frame.morph);
    gl.uniform1f(uniforms.uBlast, frame.blast);
    gl.uniform1f(uniforms.uYaw, frame.yaw);
    gl.uniform1f(uniforms.uPixelScale, frame.pixelScale);
    gl.uniform1f(uniforms.uFocus, frame.focus);
    gl.uniform1f(uniforms.uAperture, frame.aperture);
    gl.uniform1f(uniforms.uMaxBlur, frame.maxBlur);
    gl.uniform1f(uniforms.uMaxPoint, this.#maxPoint);
    gl.uniform1f(uniforms.uDim, frame.dim);
    gl.uniform1f(uniforms.uGlow, frame.glow);
    gl.uniform1f(uniforms.uIgnite, frame.ignite);
    gl.uniform2fv(uniforms.uBursts, frame.bursts);
    gl.uniform4fv(uniforms.uPointer, frame.pointer);
    gl.uniform1f(uniforms.uPulse, frame.pulse);
    gl.bindVertexArray(this.#arrays.particles);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.drawArrays(gl.POINTS, this.#solid.first, this.#solid.count);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  #drawCards(frame) {
    const gl = this.#gl;
    this.#refreshMipmaps();
    const uniforms = this.#use('cards');
    gl.uniformMatrix4fv(uniforms.uViewProj, false, frame.viewProj);
    gl.uniform3fv(uniforms.uEye, frame.eye);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.#faces);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.#focusFace);
    gl.bindVertexArray(this.#arrays.cards);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffers.cards);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.cards, 0, frame.cardCount * CARD_STRIDE);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, frame.cardCount);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  #drawThreads(frame) {
    const gl = this.#gl;
    const uniforms = this.#use('threads');
    gl.uniformMatrix4fv(uniforms.uViewProj, false, frame.viewProj);
    gl.bindVertexArray(this.#arrays.threads);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffers.threads);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.threads, 0, frame.cardCount * THREAD_STRIDE);
    gl.drawArrays(gl.LINES, 0, frame.cardCount * 2);
  }

  /** 发光的粒子。uniform 在 #drawOrnaments 里已经设好 */
  #drawParticles(frame) {
    const gl = this.#gl;
    const uniforms = this.#use('particles');
    gl.bindVertexArray(this.#arrays.particles);
    const glowing = () => {
      for (const [first, count] of this.#glowing) gl.drawArrays(gl.POINTS, first, count);
    };
    // 地面上的倒影先画
    for (const reflected of frame.morph < 1 ? [1, 0] : [0]) {
      gl.uniform1f(uniforms.uReflect, reflected);
      glowing();
    }
    if (frame.morph <= 0 || frame.morph >= 1) return;
    // 飞的时候拖三重残影，起步与到位时渐隐，亮度才不会突变
    const trail = 0.2 * smooth(clamp01(Math.min(frame.morph, 1 - frame.morph) / 0.35));
    for (const step of [1, 2, 3]) {
      gl.uniform1f(uniforms.uMorph, clamp01(frame.morph + (frame.blast ? -0.016 : 0.016) * step));
      gl.uniform1f(uniforms.uDim, (frame.dim * trail) / step);
      glowing();
    }
  }

  /** 亮处逐级缩小，再逐级叠回来 */
  #drawBloom(scene) {
    const gl = this.#gl;
    const blur = (name, from, to) => {
      const uniforms = this.#use(name);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffer);
      gl.viewport(0, 0, to.width, to.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      const small = from.width < to.width ? from : to;
      gl.uniform2f(uniforms.uHalf, 0.5 / small.width, 0.5 / small.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const levels = this.#bloom;
    blur('prefilter', scene, levels[0]);
    for (let i = 1; i < levels.length; i++) blur('down', levels[i - 1], levels[i]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = levels.length - 1; i > 0; i--) blur('up', levels[i], levels[i - 1]);
    gl.disable(gl.BLEND);
  }

  #composite(frame, scene) {
    const gl = this.#gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, scene.width, scene.height);
    const uniforms = this.#use('composite');
    gl.uniform2f(uniforms.uResolution, scene.width, scene.height);
    gl.uniform1f(uniforms.uBloomStrength, BLOOM.strength);
    gl.uniform2fv(uniforms.uStar, frame.star);
    gl.uniform1f(uniforms.uStarGlow, frame.glow * frame.dim);
    gl.uniform1f(uniforms.uBurst, frame.sinceBurst);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.#bloom[0].texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
