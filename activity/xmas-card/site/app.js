import { createMusic } from './music.js';

const $ = (selector) => document.querySelector(selector);
const main = $('main');
const stage = $('#stage');
const button = $('#toggle');
const statusLine = $('#status');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let scene;
let music = { start() {} };
let open = false;

const ORBIT_PER_PX = { yaw: 0.0065, pitch: 0.005 };
const TAP_MOVE_PX = 7;
const TAP_MAX_MS = 600;

function syncToggleButton() {
  button.setAttribute('aria-label', open ? '合上贺卡' : '翻开贺卡');
  button.setAttribute('title', open ? '合上' : '翻开');
  button.setAttribute('aria-expanded', String(open));
}

function flip() {
  if (button.disabled) return;
  open = !open;
  scene?.resetView();
  $('#zoom-reset').hidden = true;
  main.dataset.zoom = '1.000';
  main.dataset.open = String(open);
  $('#letter').hidden = !open;
  syncToggleButton();
  scene?.setOpen(open);
  if (open) music.start();
}

function attachControls() {
  const resetButton = $('#zoom-reset');
  const pointers = new Map();
  let pinch = null;
  let suppressTap = false;
  let flatView = { zoom: 1, x: 0, y: 0 };
  let down = null;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let vx = 0;
  let vy = 0;

  function applyView(zoom, x = 0, y = 0) {
    main.dataset.zoom = zoom.toFixed(3);
    if (resetButton) resetButton.hidden = zoom <= 1.02;
    if (!scene?.getView) {
      flatView = { zoom, x, y };
      stage.style.transformOrigin = '0 0';
      stage.style.transform = zoom > 1.001
        ? `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${zoom.toFixed(4)})`
        : '';
    }
  }

  function resetZoom() {
    scene?.resetView();
    applyView(1, 0, 0);
  }

  function getZoom() {
    return scene?.getView ? scene.getView().zoom : flatView.zoom;
  }

  function panView(dx, dy) {
    if (scene?.panBy) scene.panBy(dx, dy);
    else applyView(flatView.zoom, flatView.x + dx, flatView.y + dy);
  }

  function pinchView(scale, midDx, midDy, clientX, clientY) {
    if (scene?.pinchBy) {
      scene.pinchBy(scale, midDx, midDy, clientX, clientY);
      return;
    }
    const nextZoom = Math.min(4, Math.max(1, flatView.zoom * scale));
    if (nextZoom <= 1.001) { resetZoom(); return; }
    const rect = stage.getBoundingClientRect();
    const sx = clientX - (rect.left + rect.width / 2);
    const sy = (rect.top + rect.height / 2) - clientY;
    const ratio = nextZoom / flatView.zoom;
    applyView(
      nextZoom,
      flatView.x * ratio + sx * (1 - ratio) + midDx,
      flatView.y * ratio + sy * (1 - ratio) - midDy,
    );
  }

  function pinchMetrics() {
    const pts = [...pointers.values()];
    const [a, b] = pts;
    return {
      dist: Math.max(8, Math.hypot(b.x - a.x, b.y - a.y)),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  function capturePointer(id) {
    try { stage.setPointerCapture(id); } catch {}
  }

  button.addEventListener('click', () => {
    resetZoom();
    flip();
  });
  resetButton?.addEventListener('click', (event) => {
    event.stopPropagation();
    resetZoom();
  });

  stage.addEventListener('pointerdown', (event) => {
    const onWriting = Boolean(event.target.closest('.writing'));
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (onWriting && main.dataset.renderer !== 'webgl') return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    capturePointer(event.pointerId);

    if (pointers.size >= 2) {
      suppressTap = true;
      down = null;
      scene?.releaseOrbit(0, 0);
      scene?.setPointer(0, 0, false, 0, 0);
      pinch = pinchMetrics();
      return;
    }
    if (suppressTap) return;

    const base = scene?.getOrbit ? scene.getOrbit() : { x: 0, y: 0 };
    down = {
      x0: event.clientX,
      y0: event.clientY,
      t0: performance.now(),
      moved: 0,
      baseX: base.x,
      baseY: base.y,
      onWriting,
      panning: getZoom() > 1.01,
    };
    lastX = event.clientX;
    lastY = event.clientY;
    lastT = down.t0;
    vx = 0;
    vy = 0;
  });

  stage.addEventListener('pointermove', (event) => {
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pointers.size >= 2) {
      const next = pinchMetrics();
      if (pinch) {
        pinchView(next.dist / pinch.dist, next.midX - pinch.midX, next.midY - pinch.midY, next.midX, next.midY);
      }
      pinch = next;
      return;
    }

    const now = performance.now();
    const dt = Math.max(0.004, (now - lastT) / 1000);
    const dxStep = event.clientX - lastX;
    const dyStep = event.clientY - lastY;
    vx = vx * 0.4 + (dxStep / dt) * 0.6;
    vy = vy * 0.4 + (dyStep / dt) * 0.6;
    lastX = event.clientX;
    lastY = event.clientY;
    lastT = now;

    if (down) {
      down.moved = Math.max(down.moved, Math.hypot(event.clientX - down.x0, event.clientY - down.y0));
      if (down.panning || getZoom() > 1.01) {
        down.panning = true;
        panView(dxStep, dyStep);
        return;
      }
      if (!reduced.matches && down.moved >= TAP_MOVE_PX) {
        const dx = event.clientX - down.x0;
        const dy = event.clientY - down.y0;
        scene?.setOrbit(
          down.baseX + dy * ORBIT_PER_PX.pitch,
          down.baseY + dx * ORBIT_PER_PX.yaw,
          true,
        );
      }
      if (!reduced.matches && !open) {
        scene?.setPointer(event.clientX, event.clientY, true, vx, vy);
      }
      return;
    }

    if (event.pointerType !== 'mouse' || reduced.matches || open || getZoom() > 1.01) return;
    scene?.setPointer(event.clientX, event.clientY, true, vx, vy);
  });

  stage.addEventListener('pointerup', (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size >= 2) {
      pinch = pinchMetrics();
      suppressTap = true;
      down = null;
      return;
    }
    if (pinch) {
      pinch = null;
      down = null;
      scene?.releaseOrbit(0, 0);
      if (pointers.size === 0) suppressTap = false;
      return;
    }
    if (pointers.size === 0) suppressTap = false;
    if (!down) return;
    const heldMs = performance.now() - down.t0;
    const isTap = down.moved < TAP_MOVE_PX && heldMs < TAP_MAX_MS;
    const onWriting = down.onWriting;
    down = null;
    if (isTap) {
      if (onWriting) return;
      const onCard = scene?.hitCard ? scene.hitCard(event.clientX, event.clientY) : true;
      if (onCard) { resetZoom(); flip(); }
    } else if (!reduced.matches && getZoom() <= 1.01) {
      scene?.releaseOrbit(vx, vy);
    }
    if (event.pointerType !== 'mouse' || open) {
      scene?.setPointer(0, 0, false, 0, 0);
    }
  });

  stage.addEventListener('pointercancel', (event) => {
    pointers.delete(event.pointerId);
    down = null;
    if (pointers.size >= 2) pinch = pinchMetrics();
    else pinch = null;
    if (pointers.size === 0) suppressTap = false;
    scene?.releaseOrbit(0, 0);
    scene?.setPointer(0, 0, false, 0, 0);
  });

  stage.addEventListener('pointerleave', () => {
    if (!down && pointers.size === 0) scene?.setPointer(0, 0, false, 0, 0);
  });
}

async function resolveCard() {
  try {
    const draftRaw = sessionStorage.getItem('citro_card_draft');
    if (draftRaw) {
      sessionStorage.removeItem('citro_card_draft');
      const draft = JSON.parse(draftRaw);
      if (draft && typeof draft === 'object' && typeof draft.message === 'string') return draft;
    }
  } catch {}
  if (typeof globalThis.__citroResolveCard === 'function') {
    const cloudCard = await globalThis.__citroResolveCard();
    if (cloudCard) return cloudCard;
  }
  const response = await fetch('./card.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`card.json: HTTP ${response.status}`);
  const card = await response.json();
  card.credit = false;
  return card;
}

async function load() {
  statusLine.textContent = '';
  const card = await resolveCard();
  for (const key of ['title', 'greeting', 'message', 'signature']) {
    if (typeof card?.[key] !== 'string') throw new Error(`card.json：${key} 必须是文本`);
    $(key === 'title' ? 'h1' : `#${key}`).textContent = card[key];
  }
  document.title = card.title;
  $('#letter')?.setAttribute('data-font', card.font || 'hand-zh');
  $('#letter')?.setAttribute('data-ink', card.ink || 'black');
  globalThis.__currentCard = { ...card };
  $('#credit')?.remove();
  music = createMusic(card.music, $('#bgm'), $('#music-toggle'));
  button.disabled = false;
  syncToggleButton();
  attachControls();
  try {
    if (sessionStorage.getItem('citro_card_open_after_boot') === '1') {
      sessionStorage.removeItem('citro_card_open_after_boot');
      flip();
    }
  } catch {}
  try {
    const { createScene } = await import('./scene.js?v=20261224-6');
    scene = await createScene($('canvas'), card);
    scene.setViewChangeHandler?.(({ zoom }) => {
      main.dataset.zoom = zoom.toFixed(3);
      $('#zoom-reset').hidden = zoom <= 1.02;
    });
    scene.setOpen(open);
    main.dataset.renderer = 'webgl';
    statusLine.textContent = '';
  } catch (error) {
    main.dataset.renderer = 'flat';
    statusLine.textContent = '3D 未能载入，已切换为平面预览，仍可翻页。';
    console.warn('3D preview unavailable:', error);
  }
}
if (location.protocol !== 'file:') {
  load().catch((error) => {
    statusLine.textContent = `无法读取贺卡，请检查本地服务和配置。${error.message}`;
  });
}
