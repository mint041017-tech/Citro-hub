(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});
  const PREFIX = 'citro-winter-lights:';

  W.storage = {
    get(key, fallback) {
      try {
        const raw = window.localStorage.getItem(PREFIX + key);
        if (raw === null || raw === undefined) return fallback;
        return JSON.parse(raw);
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
      } catch (_) {
        // 隐私模式或沙箱 iframe 中 localStorage 不可写时静默降级为内存运行。
      }
    }
  };

  let seq = 0;
  const pending = new Map();

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.__citroReply !== 1) return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    entry(data.result);
  });

  function callNative(name, args) {
    const bridge = window.flutter_inappwebview;
    if (!bridge || typeof bridge.callHandler !== 'function') return null;
    try {
      return Promise.resolve(bridge.callHandler.apply(bridge, [name].concat(args || []))).catch(() => null);
    } catch (_) {
      return null;
    }
  }

  function callParent(name, args) {
    if (!window.parent || window.parent === window) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      try {
        window.parent.postMessage({ __citro: 1, id, name, args: args || [] }, '*');
      } catch (_) {
        pending.delete(id);
        resolve(null);
      }
      window.setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          resolve(null);
        }
      }, 1800);
    });
  }

  W.Bridge = {
    call(name, args) {
      const nativeResult = callNative(name, args);
      if (nativeResult) return nativeResult;
      return callParent(name, args);
    },
    submitScore(payload) {
      const safe = {
        score: Math.max(0, Math.floor(Number(payload.score) || 0)),
        mode: payload.mode === 'endless' ? 'endless' : 'story',
        night: Math.max(1, Math.floor(Number(payload.night) || 1)),
        beacons: Math.max(0, Math.floor(Number(payload.beacons) || 0)),
        kills: Math.max(0, Math.floor(Number(payload.kills) || 0)),
        maxCombo: Math.max(0, Math.floor(Number(payload.maxCombo) || 0)),
        victory: Boolean(payload.victory),
        durationSec: Math.max(0, Math.round(Number(payload.durationSec) || 0))
      };
      W.storage.set('lastRun', Object.assign({ at: Date.now() }, safe));
      const rankGame = safe.mode === 'endless' ? 'winter:endless' : 'winter:story';
      const body = Object.assign({}, safe, { game: rankGame });
      return this.call('citroScore', [body])
        .then((cloud) => {
          if (cloud && typeof cloud === 'object') return Object.assign({}, safe, cloud);
          return Object.assign({ ok: true, localOnly: true }, safe);
        })
        .catch(() => Object.assign({ ok: false, localOnly: true }, safe));
    },

    reportLive(data) {
      const payload = Object.assign({ playing: false }, data || {});
      const b = window.flutter_inappwebview;
      if (b && typeof b.callHandler === 'function') {
        try {
          b.callHandler('citroLiveState', payload);
        } catch (_) {}
      } else if (window.parent && window.parent !== window) {
        try {
          window.parent.postMessage(Object.assign({ __citroWinter: 1, type: 'live' }, payload), '*');
        } catch (_) {}
      }
    }
  };

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.__citroWinterHost !== 1) return;
    if (typeof window.__citroWinterCommand === 'function') {
      window.__citroWinterCommand(data.command || '', data.value ?? data.mode);
    }
  });
})();
