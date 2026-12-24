// 手势识别：在 Worker 里跑手部关键点模型，主线程把关键点变成手势与指向。
// 构建时接在 src/vendor/ 的 lzma() 与 MediaPipe（其中 Q 是 HandLandmarker）后面，拼成一个文件：Worker 要拿这个文件自己的源码去跑
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_KNUCKLE = 9;
/** 四指从指根到指尖的关节 */
const FINGERS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const PALM = [0, 5, 9, 13, 17];

/** 手势要连着出现多久才算数（毫秒的时间常数）；中间偶尔错认一帧不会清零 */
const SETTLE = { none: 70, pinch: 50, open: 85, fist: 85 };
/** 手一时没认出来，先当它还在 */
const LOST = 260;

const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;

/** 由 21 个三维关节判断手势。只看关节弯没弯、指尖合没合，与手朝哪边、离多远无关；held 是当前手势，已经做出来的放宽一点，免得在边界上来回跳 */
function classify(hand, held) {
  const gap = (a, b) => Math.hypot(hand[a].x - hand[b].x, hand[a].y - hand[b].y, hand[a].z - hand[b].z);
  const size = gap(WRIST, MIDDLE_KNUCKLE) || 1;
  // 指根到指尖的直线距离除以指长：伸直接近 1，握紧约 0.4
  const straight = FINGERS.map(([a, b, c, d]) => gap(a, d) / (gap(a, b) + gap(b, c) + gap(c, d) || 1));
  const pinch = gap(THUMB_TIP, INDEX_TIP) / size;
  const loose = (gesture, amount) => (held === gesture ? amount : 0);

  // 握拳时拇指也贴着食指尖，但食指尖是卷回掌心的；捏合时它伸在外面
  const outward = gap(WRIST, INDEX_TIP) / size;
  if (pinch < 0.34 + loose('pinch', 0.2) && outward > 1.22 - loose('pinch', 0.08)) return 'pinch';
  if (Math.min(...straight) > 0.8 - loose('open', 0.1) && mean(straight) > 0.88 - loose('open', 0.08)) return 'open';
  if (Math.max(...straight) < 0.74 + loose('fist', 0.08) && mean(straight) < 0.64 + loose('fist', 0.08)) return 'fist';
  return 'none';
}

/** 每种手势各记一个 0 到 1 的把握，够高才切换 */
function steady() {
  const sure = { none: 1, pinch: 0, open: 0, fist: 0 };
  let current = 'none';
  let last = 0;
  return {
    get current() {
      return current;
    },
    feed(seen, time) {
      const elapsed = Math.min(Math.max(time - last, 0), 100);
      last = time;
      for (const name in sure) sure[name] += ((name === seen ? 1 : 0) - sure[name]) * (1 - Math.exp(-elapsed / SETTLE[name]));
      if (seen !== current && sure[seen] > 0.7) current = seen;
      return current;
    },
  };
}

/** 一欧元滤波：手停着时压住抖动，手快动时不拖后 */
function smooth() {
  let value = null;
  let speed = 0;
  let last = 0;
  const share = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
  return (next, time) => {
    const dt = (time - last) / 1000;
    last = time;
    if (value === null || dt <= 0 || dt > 0.4) {
      speed = 0;
      return (value = next);
    }
    speed += ((next - value) / dt - speed) * share(1, dt);
    return (value += (next - value) * share(1.4 + 9 * Math.abs(speed), dt));
  };
}

class GestureError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

async function openCamera() {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
  } catch (error) {
    throw new GestureError(['NotAllowedError', 'SecurityError'].includes(error?.name) ? 'denied' : 'missing');
  }
}

/** Worker 里执行的部分 */
function workerMain() {
  let model;
  onmessage = async ({ data }) => {
    if (data.init) {
      const [loader, wasm, weights] = data.init.map((bytes) => lzma(new Uint8Array(bytes)));
      const url = (bytes, type) => URL.createObjectURL(new Blob([bytes], { type }));
      const files = { wasmLoaderPath: url(loader, 'text/javascript'), wasmBinaryPath: url(wasm, 'application/wasm') };
      for (const delegate of ['CPU', 'GPU']) {
        try {
          model = await Q.createFromOptions(files, { baseOptions: { modelAssetBuffer: new Uint8Array(weights), delegate }, runningMode: 'VIDEO', numHands: 1 });
          return postMessage({ ready: true });
        } catch {}
      }
      return postMessage({ failed: true });
    }
    let found = null;
    try {
      const { landmarks, worldLandmarks } = model.detectForVideo(data.frame, data.time);
      if (landmarks[0]) found = { flat: landmarks[0], solid: worldLandmarks[0] };
    } catch {}
    data.frame.close();
    postMessage({ found, time: data.time });
  };
}

async function startWorker() {
  try {
    const source = await (await fetch(import.meta.url)).text();
    const assets = await globalThis.__xmasHandAssets();
    const code = `"use strict";(()=>{${source.replace(/export\s*\{[^}]*\};?\s*$/, '').replace(/import\.meta/g, 'self')}\n;(${workerMain})()})()`;
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    return await new Promise((ok, fail) => {
      const give = () => {
        worker.terminate();
        fail(new GestureError('model'));
      };
      worker.onerror = give;
      worker.onmessage = ({ data }) => (data.ready ? ok(worker) : give());
      worker.postMessage({ init: assets }, assets);
    });
  } catch (error) {
    throw error instanceof GestureError ? error : new GestureError('model');
  }
}

class HandTracker {
  #video;
  #stream;
  #worker;
  #frame = -1;
  #busy = false;
  #seen = 0;
  #stale = false;
  #hand = null;
  #gesture = steady();
  #filters = Array.from({ length: 4 }, smooth);

  constructor(video, stream, worker) {
    this.#video = video;
    this.#stream = stream;
    this.#worker = worker;
    worker.onmessage = ({ data }) => this.#take(data);
  }

  static async start(video) {
    if (!navigator.mediaDevices?.getUserMedia) throw new GestureError('insecure');
    const loading = startWorker();
    let stream;
    try {
      stream = await openCamera();
    } catch (error) {
      loading.then((worker) => worker.terminate(), () => {});
      throw error;
    }
    try {
      const worker = await loading;
      video.srcObject = stream;
      await video.play();
      return new HandTracker(video, stream, worker);
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      throw error;
    }
  }

  /** 每帧调用：有新画面且上一张已算完，就送去识别；返回最近一次的结果 */
  update(time) {
    const video = this.#video;
    if (!this.#busy && video.readyState >= 2 && video.currentTime !== this.#frame) {
      this.#frame = video.currentTime;
      this.#busy = true;
      createImageBitmap(video).then(
        (frame) => this.#worker.postMessage({ frame, time }, [frame]),
        () => (this.#busy = false),
      );
    }
    return this.#hand;
  }

  #take({ found, time }) {
    this.#busy = false;
    this.#stale = true;
    if (!found) {
      if (time - this.#seen > LOST) {
        this.#gesture = steady();
        this.#hand = null;
      }
      return;
    }
    this.#seen = time;
    const { flat, solid } = found;
    const at = (points, axis) => mean(points.map((i) => flat[i][axis]));
    const tips = [THUMB_TIP, INDEX_TIP];
    // 画面是镜像的，横坐标翻过来
    const [px, py, tx, ty] = [1 - at(PALM, 'x'), at(PALM, 'y'), 1 - at(tips, 'x'), at(tips, 'y')].map((value, i) => this.#filters[i](value, time));
    this.#hand = {
      gesture: this.#gesture.feed(classify(solid, this.#gesture.current), time),
      palm: [px, py],
      pinch: [tx, ty],
      landmarks: flat,
    };
  }

  /** 把手的骨架画在小窗上 */
  paint(canvas) {
    if (!this.#stale) return;
    this.#stale = false;
    const pen = canvas.getContext('2d');
    if (!pen) return;
    const { width, height } = canvas;
    pen.clearRect(0, 0, width, height);
    const points = this.#hand?.landmarks;
    if (!points) return;
    pen.strokeStyle = 'rgb(255 255 255 / 0.55)';
    pen.fillStyle = '#fff';
    pen.lineWidth = 1.5;
    pen.beginPath();
    for (const { start, end } of Q.HAND_CONNECTIONS) {
      pen.moveTo(points[start].x * width, points[start].y * height);
      pen.lineTo(points[end].x * width, points[end].y * height);
    }
    pen.stroke();
    for (const { x, y } of points) {
      pen.beginPath();
      pen.arc(x * width, y * height, 2.5, 0, Math.PI * 2);
      pen.fill();
    }
  }

  stop() {
    for (const track of this.#stream.getTracks()) track.stop();
    this.#video.srcObject = null;
    this.#worker.terminate();
  }
}

export { HandTracker };
