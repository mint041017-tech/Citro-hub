// 画一张拍立得：照片或贺词在上，手写的一行字在下
import { TAU } from '../scene/math.js';

/** 树上的照片与拿起来看的照片，贴图各多大 */
export const FACE = { width: 384, height: 480 };
export const FOCUS_FACE = { width: 1152, height: 1440 };

export const FONT = {
  label: 'Archivo, "Oct Han", sans-serif',
  hanzi: '"Oct Han", Archivo, sans-serif',
  script: '"Pinyon Script", cursive',
  hand: '"Long Cang", "Pinyon Script", cursive',
};

/** 没挂照片时树上的贺词，glyph 留空的画一颗星 */
export const GREETINGS = [
  { glyph: '光', caption: 'Light' },
  { glyph: 'Noël', caption: '圣诞快乐' },
  { glyph: '雪', caption: 'Snow' },
  { glyph: '12.25', caption: 'Merry Christmas' },
  { glyph: '暖', caption: 'Warmth' },
  { glyph: 'Joy', caption: '平安喜乐' },
  { glyph: '愿', caption: 'Wish' },
  { glyph: '', caption: 'Silent Night' },
];

/** 相纸的配色固定；贺词那一面的配色跟着主题换，由 setCardColors 改 */
const PAPER = { sheet: ['#f4efe6', '#e9e2d6'], pen: '#4a3f45', rim: 'rgb(60 40 50 / 0.22)' };
let colors;
export const setCardColors = (card) => (colors = card);

/** 画面在相纸上的位置，按相纸宽 100 算 */
const WINDOW = { x: 6, y: 6, width: 88, height: 89 };
const CAPTION_Y = (WINDOW.y + WINDOW.height + 125) / 2;

export const loadHandwriting = (text) => document.fonts.load(`400 64px ${FONT.hand}`, text).catch(() => []);
export const loadCardFonts = () =>
  Promise.all([
    document.fonts.load(`300 64px ${FONT.hanzi}`, GREETINGS.map(({ glyph }) => glyph).join('')),
    document.fonts.load(`500 64px ${FONT.label}`, 'Merry Christmas'),
    document.fonts.load(`400 64px ${FONT.script}`, 'Noël Joy 12.25 Merry Christmas'),
    loadHandwriting(GREETINGS.map(({ caption }) => caption).join('')),
  ]);

/** 渐变上均匀放几个颜色 */
function gradient(pen, [x0, y0, x1, y1], stops) {
  const fill = pen.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((color, i) => fill.addColorStop(i / (stops.length - 1), color));
  return fill;
}

/** face 是 { kind: 'photo', image, width, height, caption, video } 或 { kind: 'greeting', index } */
export function drawCard(canvas, face) {
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const { width, height } = canvas;
  const unit = width / 100;
  const frame = { x: WINDOW.x * unit, y: WINDOW.y * unit, width: WINDOW.width * unit, height: WINDOW.height * unit };
  pen.save();
  pen.textBaseline = 'middle';
  pen.fillStyle = gradient(pen, [0, 0, 0, height], PAPER.sheet);
  pen.fillRect(0, 0, width, height);

  pen.save();
  pen.beginPath();
  pen.rect(frame.x, frame.y, frame.width, frame.height);
  pen.clip();
  pen.translate(frame.x, frame.y);
  if (face.kind === 'photo') drawPhoto(pen, face, frame.width, frame.height);
  else drawGreeting(pen, face.index, frame.width, frame.height);
  pen.restore();

  pen.strokeStyle = PAPER.rim;
  pen.lineWidth = 0.3 * unit;
  pen.strokeRect(frame.x, frame.y, frame.width, frame.height);
  pen.fillStyle = PAPER.pen;
  const caption = face.kind === 'photo' ? face.caption : GREETINGS[face.index].caption;
  pen.font = `400 ${9 * unit}px ${FONT.hand}`;
  // 字太长就缩小，给右边的记号留出位置
  const fit = Math.min(1, (frame.width - 11 * unit) / Math.max(pen.measureText(caption).width, 1));
  pen.font = `400 ${9 * unit * fit}px ${FONT.hand}`;
  pen.fillText(caption, frame.x + 1.5 * unit, CAPTION_Y * unit);
  const mark = [frame.x + frame.width - 4 * unit, CAPTION_Y * unit];
  if (face.video) drawPlay(pen, ...mark, 3 * unit);
  else drawStar(pen, ...mark, 3.4 * unit);
  pen.restore();
}

/** 居中裁满 */
function drawPhoto(pen, { image, width, height }, frameWidth, frameHeight) {
  const zoom = Math.max(frameWidth / width, frameHeight / height);
  const cropWidth = frameWidth / zoom;
  const cropHeight = frameHeight / zoom;
  pen.drawImage(image, (width - cropWidth) / 2, (height - cropHeight) / 2, cropWidth, cropHeight, 0, 0, frameWidth, frameHeight);
}

function drawGreeting(pen, index, width, height) {
  const unit = width / 100;
  const { glyph } = GREETINGS[index];
  pen.fillStyle = gradient(pen, [0, 0, 0, height], colors.paper);
  pen.fillRect(0, 0, width, height);
  pen.strokeStyle = colors.frame;
  pen.lineWidth = 0.25 * unit;
  pen.strokeRect(6 * unit, 6 * unit, width - 12 * unit, height - 12 * unit);

  const x = width / 2;
  const y = height * 0.46;
  pen.textAlign = 'center';
  pen.save();
  pen.fillStyle = gradient(pen, [x - 30 * unit, 0, x + 30 * unit, 0], [colors.gold, colors.ink, colors.gold]);
  pen.shadowColor = colors.glow;
  pen.shadowBlur = 5 * unit;
  if (!glyph) drawStar(pen, x, y, 20 * unit);
  else {
    if (/^[\u0000-ɏ]+$/.test(glyph)) {
      pen.font = `400 ${30 * unit}px ${FONT.script}`;
      const fit = Math.min(1, (70 * unit) / pen.measureText(glyph).width);
      pen.font = `400 ${30 * unit * fit}px ${FONT.script}`;
    } else pen.font = `300 ${40 * unit}px ${FONT.hanzi}`;
    pen.fillText(glyph, x, y);
  }
  pen.restore();

  pen.fillStyle = colors.gold;
  pen.fillRect(x - 5 * unit, height * 0.74, 10 * unit, 0.3 * unit);
  pen.fillStyle = colors.soft;
  pen.letterSpacing = `${0.4 * unit}px`;
  pen.font = `500 ${3.2 * unit}px ${FONT.label}`;
  const number = (value) => String(value).padStart(2, '0');
  pen.fillText(`${number(index + 1)} / ${number(GREETINGS.length)}`, x, height - 13 * unit);
}

/** 八角星，横竖四个角最长 */
function drawStar(pen, x, y, radius) {
  const tips = [0.8, 0.4, 1, 0.4, 0.8, 0.4, 1, 0.4];
  pen.beginPath();
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * TAU;
    const reach = radius * (i % 2 ? 0.07 : tips[i / 2]);
    pen.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
  }
  pen.closePath();
  pen.fill();
}

function drawPlay(pen, x, y, size) {
  pen.beginPath();
  pen.moveTo(x - size * 0.6, y - size * 0.8);
  pen.lineTo(x + size * 0.8, y);
  pen.lineTo(x - size * 0.6, y + size * 0.8);
  pen.closePath();
  pen.fill();
}
