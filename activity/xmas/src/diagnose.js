(() => {
  const errors = [];
  const push = (text) => errors.push(String(text).slice(0, 300));
  addEventListener('error', (e) => push((e.message || '资源加载失败') + (e.filename ? ' @' + e.filename.slice(0, 60) + ':' + e.lineno : '') + (e.target && e.target !== window ? ' [' + e.target.tagName + ']' : '')), true);
  addEventListener('unhandledrejection', (e) => push('Promise: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  const origError = console.error;
  console.error = (...args) => { push('console: ' + args.map((a) => (a && a.message) || a).join(' ')); origError.apply(console, args); };

  const yes = (v) => (v ? '支持' : '不支持 ✗');
  const safe = (f) => { try { return f(); } catch (e) { return false; } };
  setTimeout(() => {
    const tree = document.querySelector('xmas-tree');
    const gl = safe(() => document.createElement('canvas').getContext('webgl2'));
    const rows = [
      ['UA', navigator.userAgent],
      ['屏幕', innerWidth + '×' + innerHeight + ' @' + devicePixelRatio],
      ['import map', yes(safe(() => HTMLScriptElement.supports && HTMLScriptElement.supports('importmap')))],
      ['WebGL2', yes(gl)],
      ['WebGL2 纹理上限', gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : '-'],
      ['popover', yes('popover' in HTMLElement.prototype)],
      ['CSS 范围断点', yes(safe(() => matchMedia('(width >= 1px)').matches))],
      ['CSS @layer', yes(safe(() => typeof CSSLayerBlockRule !== 'undefined'))],
      ['IndexedDB', yes(safe(() => indexedDB))],
      ['自定义元素已启动', yes(safe(() => customElements.get('xmas-tree')))],
      ['渲染分辨率', safe(() => { const c = document.querySelector('[data-tree-canvas]'); const r = c.getBoundingClientRect(); return c.width + '×' + c.height + '，屏幕像素的 ' + Math.round(c.width / (r.width * devicePixelRatio) * 100) + '%'; }) || '-'],
      ['树状态', tree ? JSON.stringify(Object.assign({}, tree.dataset)).slice(0, 200) : '没有找到'],
      ['报错', errors.length ? errors.join('\n') : '无'],
    ];
    const panel = document.createElement('pre');
    panel.textContent = rows.map((r) => r[0] + '：' + r[1]).join('\n');
    panel.setAttribute('style', 'position:fixed;z-index:2147483647;left:8px;right:8px;top:8px;max-height:70vh;overflow:auto;margin:0;padding:10px;background:rgba(255,255,255,.92);color:#000;font:12px/1.5 monospace;white-space:pre-wrap;word-break:break-all;border-radius:8px');
    panel.addEventListener('click', () => panel.remove());
    document.body.appendChild(panel);
  }, 10000);
})();
