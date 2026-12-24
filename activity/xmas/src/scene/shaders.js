// 着色器源码的拼装。.glsl 里写 #include <名字>：同名文件，或者这里由布局、材质、摆设生成的常量
import cardsFrag from '../shaders/cards.frag.glsl';
import cardsVert from '../shaders/cards.vert.glsl';
import compositeFrag from '../shaders/composite.frag.glsl';
import decorFrag from '../shaders/decor.frag.glsl';
import decorVert from '../shaders/decor.vert.glsl';
import downFrag from '../shaders/down.frag.glsl';
import fireworksFrag from '../shaders/fireworks.frag.glsl';
import fireworksVert from '../shaders/fireworks.vert.glsl';
import fullscreenVert from '../shaders/fullscreen.vert.glsl';
import hash from '../shaders/hash.glsl';
import palette from '../shaders/palette.glsl';
import particlesFrag from '../shaders/particles.frag.glsl';
import particlesVert from '../shaders/particles.vert.glsl';
import sceneAurora from '../shaders/scene-aurora.glsl';
import sceneFireworks from '../shaders/scene-fireworks.glsl';
import sceneSnowfall from '../shaders/scene-snowfall.glsl';
import sceneVillage from '../shaders/scene-village.glsl';
import scenes from '../shaders/scenes.glsl';
import shells from '../shaders/shells.glsl';
import skyFrag from '../shaders/sky.frag.glsl';
import spin from '../shaders/spin.glsl';
import spraysFrag from '../shaders/sprays.frag.glsl';
import spraysVert from '../shaders/sprays.vert.glsl';
import threadsFrag from '../shaders/threads.frag.glsl';
import threadsVert from '../shaders/threads.vert.glsl';
import upFrag from '../shaders/up.frag.glsl';
import { propsGlsl } from './decor.js';
import { FLOOR, GALAXY, HALF_FOV, SHORE, STAGGER, STAR, TREE } from './layout.js';
import { KIND } from './particles.js';
import { NOISE } from './noise.js';
import { CYCLE, EMBER, RISE, SHELLS } from './shells.js';
import { materialGlsl } from './themes.js';

const float = (name, value) => `const float ${name} = ${value.toFixed(3)};`;
const constants = [
  ...Object.entries(KIND).map(([name, id]) => `const int ${name.toUpperCase()} = ${id};`),
  float('BASE', TREE.base),
  float('HEIGHT', TREE.height),
  float('RADIUS', TREE.radius),
  float('TIERS', TREE.tiers),
  float('BLAST_Y', GALAXY.center),
  float('BLAST_R', GALAXY.radius),
  float('REACH', GALAXY.far),
  float('FLOOR', FLOOR),
  float('SHORE', SHORE),
  float('STAGGER', STAGGER),
  `const float HALF_FOV = ${HALF_FOV.toFixed(5)};`,
  `const int SHELLS = ${SHELLS};`,
  `const int NOISE = ${NOISE};`,
  float('CYCLE', CYCLE),
  float('RISE', RISE),
  float('EMBER', EMBER),
  `const vec3 TOP = vec3(${STAR.map((value) => value.toFixed(3)).join(', ')});`,
  'const float SPIKES = 5.8;',
  'const float PI = 3.14159265;',
  'const float TAU = 6.28318531;',
].join('\n');

const chunks = {
  constants,
  ...materialGlsl,
  props: propsGlsl(),
  hash,
  palette,
  spin,
  shells,
  scenes,
  'scene-aurora': sceneAurora,
  'scene-village': sceneVillage,
  'scene-snowfall': sceneSnowfall,
  'scene-fireworks': sceneFireworks,
};
const resolve = (source) => source.replace(/#include <([\w-]+)>/g, (_, name) => resolve(chunks[name]));
/** #version 必须在第一行，开关写在它后面 */
const define = (source, line) => source.replace('\n', () => `\n#define ${line}\n`);

/** 一种背景场景的天空：[顶点, 片元] */
export const skySource = (place) => [fullscreenVert, resolve(define(skyFrag, `PLACE ${place}`))];
/** 极光的光幕，先单独画进小图 */
export const glowSource = [fullscreenVert, resolve(define(define(skyFrag, 'PLACE 1'), 'GLOW'))];

export const SOURCES = {
  fireworks: [resolve(fireworksVert), fireworksFrag],
  decor: [resolve(decorVert), resolve(decorFrag)],
  sprays: [resolve(spraysVert), resolve(spraysFrag)],
  particles: [resolve(particlesVert), resolve(particlesFrag)],
  cards: [cardsVert, resolve(cardsFrag)],
  threads: [threadsVert, resolve(threadsFrag)],
  prefilter: [fullscreenVert, define(downFrag, 'PREFILTER')],
  down: [fullscreenVert, downFrag],
  up: [fullscreenVert, upFrag],
  composite: [fullscreenVert, resolve(compositeFrag)],
};
