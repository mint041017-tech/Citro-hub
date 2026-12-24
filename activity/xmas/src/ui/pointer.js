// 画布上的鼠标、触摸与滚轮：拖动旋转、双指或滚轮缩放、指着照片、点一下
const TAP_DISTANCE = 6;
const WHEEL_SPEED = 0.0012;

export class Pointer {
  #canvas;
  #stage;
  #onTap;
  /** 正在拖动的那根手指或鼠标 */
  #dragging = null;
  #touches = new Map();
  /** 鼠标停在画布的哪里，占宽高的比例；不在画布上时是 null */
  hovering = null;

  constructor(canvas, stage, onTap, signal) {
    this.#canvas = canvas;
    this.#stage = stage;
    this.#onTap = onTap;
    const on = (type, handler, options) => canvas.addEventListener(type, handler, { signal, ...options });
    on('pointerdown', (event) => this.#down(event));
    on('pointermove', (event) => this.#move(event));
    on('pointerup', (event) => this.#up(event));
    on('pointercancel', (event) => {
      this.#touches.delete(event.pointerId);
      this.#abandon();
    });
    on('pointerleave', () => this.leave());
    on('wheel', (event) => this.#wheel(event), { passive: false });
  }

  leave() {
    this.hovering = null;
    this.#stage.hoverLeave();
  }

  /** 事件在画布上的位置，占宽高的比例 */
  #at(event) {
    const { left, top, width, height } = this.#canvas.getBoundingClientRect();
    return width && height ? [(event.clientX - left) / width, (event.clientY - top) / height] : null;
  }

  #down(event) {
    if (event.pointerType === 'touch') {
      this.#touches.set(event.pointerId, [event.clientX, event.clientY]);
      if (this.#touches.size === 2) this.#abandon();
    }
    if (!event.isPrimary || this.#touches.size > 1) return;
    this.#canvas.setPointerCapture(event.pointerId);
    this.hovering = null;
    this.#dragging = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, travel: 0 };
    this.#stage.grab();
  }

  #move(event) {
    if (this.#pinch(event)) return;
    const drag = this.#dragging;
    if (drag?.id !== event.pointerId) return this.#hover(event);
    const height = this.#canvas.clientHeight || 1;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    this.#stage.drag(dx / height, dy / height, (event.timeStamp - drag.at) / 1000);
    Object.assign(drag, { x: event.clientX, y: event.clientY, at: event.timeStamp, travel: drag.travel + Math.hypot(dx, dy) });
  }

  #up(event) {
    this.#touches.delete(event.pointerId);
    const drag = this.#dragging;
    if (drag?.id !== event.pointerId) return;
    this.#dragging = null;
    this.#stage.letGo((event.timeStamp - drag.at) / 1000);
    if (drag.travel < TAP_DISTANCE) this.#onTap(this.#at(event));
  }

  /** 不拖了，也不算点 */
  #abandon() {
    if (!this.#dragging) return;
    this.#dragging = null;
    this.#stage.letGo(1);
  }

  #spread() {
    const [a, b] = this.#touches.values();
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  }

  #pinch(event) {
    if (!this.#touches.has(event.pointerId)) return false;
    const before = this.#spread();
    this.#touches.set(event.pointerId, [event.clientX, event.clientY]);
    const after = this.#spread();
    if (!before || !after) return false;
    this.#stage.zoom(before / after);
    return true;
  }

  #hover(event) {
    const at = event.pointerType === 'mouse' && this.#at(event);
    if (!at) return;
    this.hovering = at;
    const [x, y] = [at[0] * 2 - 1, at[1] * 2 - 1];
    this.#stage.hover(x, -y);
    if (this.#stage.focused >= 0) this.#stage.tiltTowards(x, y);
  }

  #wheel(event) {
    event.preventDefault();
    const at = this.#at(event);
    if (at && this.#stage.focused < 0) this.#stage.zoom(Math.exp(event.deltaY * WHEEL_SPEED), 1 - at[1] * 2);
  }
}
