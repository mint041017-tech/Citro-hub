// 由 src/ 生成 public/：
// - index.html：网页版，字体与手势拆进 assets/，文件名带内容哈希，长期缓存
// - offline.html：完整单文件，本地双击与「分享文件」都用它
// - diagnose.html：网页版加诊断面板，用来排查内置浏览器的兼容问题
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { build, transform } from 'esbuild';

const root = join(import.meta.dirname, '..');
const src = (name) => join(root, 'src', name);
const OUT = join(root, 'public');
const ASSETS = join(OUT, 'assets');
/** 与 gesture.js 里 Worker 解包的顺序一致 */
const HAND_ASSETS = ['hand/loader.js.lzma', 'hand/vision.wasm.lzma', 'hand/hand-landmarker.task.lzma'];
const MIME = { '.woff2': 'font/woff2', '.woff': 'font/woff', '.js': 'text/javascript' };

const text = (name) => readFileSync(src(name), 'utf8').replace(/\r\n/g, '\n');
const mb = (page) => `${(Buffer.byteLength(page) / 1024 / 1024).toFixed(2)} MB`;

/** 内联进页面的脚本 */
function script(code, attributes = '') {
  if (/<\/script|<!--/i.test(code)) throw new Error('内联脚本里不能出现 </script 或 <!--');
  return `<script${attributes}>${code}</script>`;
}

/** 大件的两种放法：写进 assets/ 返回站内地址，或者变成 data URL 留在页面里 */
const hosted = (name, bytes) => {
  const extension = extname(name);
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
  const file = `${basename(name, extension)}.${hash}${extension}`;
  writeFileSync(join(ASSETS, file), bytes);
  return `./assets/${file}`;
};
const embedded = (name, bytes) => `data:${MIME[extname(name)]};base64,${bytes.toString('base64')}`;

/** 手势的 wasm、加载器与模型开启手势时才取：网页版去下载，单文件从页尾读 */
function handAssets(offline) {
  const files = HAND_ASSETS.map((name) => [name, readFileSync(src(name))]);
  if (!offline) {
    const urls = JSON.stringify(files.map(([name, bytes]) => hosted(name, bytes)));
    return script(
      `globalThis.__xmasHandAssets=()=>Promise.all(${urls}.map(async(url)=>{const response=await fetch(url);if(!response.ok)throw new Error("手势资源加载失败 "+response.status);return response.arrayBuffer()}))`,
    );
  }
  const inlined = files.map(([, bytes]) => script(bytes.toString('base64'), ' type="text/plain" data-hand-asset'));
  return [
    script(
      'globalThis.__xmasHandAssets=()=>Promise.all(Array.from(document.querySelectorAll("[data-hand-asset]"),async(asset)=>(await fetch("data:application/octet-stream;base64,"+asset.textContent)).arrayBuffer()))',
    ),
    ...inlined,
  ].join('');
}

const [main, styles] = await Promise.all([
  build({
    entryPoints: [src('main.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2022',
    charset: 'utf8',
    loader: { '.glsl': 'text' },
    external: ['@xmas/gesture'],
    write: false,
  }).then(({ outputFiles }) => outputFiles[0].text),
  transform(text('styles/app.css') + text('styles/fonts.css') + text('styles/citro.css'), { loader: 'css', minify: true, charset: 'utf8' }).then(({ code }) => code),
]);
const gesture = Buffer.from(['vendor/mediapipe-vision.js', 'vendor/lzma.js', 'hand/gesture.js'].map(text).join('\n'));

function page(offline) {
  const place = offline ? embedded : hosted;
  const css = styles.replace(/url\(\.\.\/(fonts\/[^)]+)\)/g, (_, name) => `url(${place(name, readFileSync(src(name)))})`);
  const parts = {
    styles: `<style>${css}</style>`,
    gesture: script(JSON.stringify({ imports: { '@xmas/gesture': place('hand/gesture.js', gesture) } }), ' type="importmap"'),
    main: script(main, ' type="module"'),
    hand: handAssets(offline),
    // 分享文件时靠这个标签找到插入礼物的位置，写法与 runtime.js 的 RUNTIME 一致
    runtime: script(text('runtime.js'), ' id="xmas-gift-runtime"'),
  };
  return text('index.html').replace(/<!-- build:(\w+) -->/g, (_, name) => parts[name]);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(ASSETS, { recursive: true });

const site = page(false);
const offline = page(true);
const diagnose = site.replace('<meta charset="utf-8">', (tag) => tag + script(text('diagnose.js')));

writeFileSync(join(OUT, 'index.html'), site);
writeFileSync(join(OUT, 'offline.html'), offline);
writeFileSync(join(OUT, 'diagnose.html'), diagnose);
copyFileSync(src('_headers'), join(OUT, '_headers'));

console.log(`offline.html ${mb(offline)}，index.html ${mb(site)}，diagnose.html ${mb(diagnose)}`);
