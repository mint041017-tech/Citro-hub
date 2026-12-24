// Citro 圣诞贺卡活动：在线制作、云端保存与分享链接、我的贺卡（Citro 账号同步）。
// 原模板本身无登录系统，这里直接复用 Citro 账号接口（X-Trash-Token / 会话 Cookie）。

const qsParams = new URLSearchParams(location.search);
const isCitroHost = location.hostname === 'citro.cn' || location.hostname === 'www.citro.cn';
const apiBase = (qsParams.get('apiBase') || (isCitroHost ? location.origin + '/trashapi' : 'https://citro.cn/trashapi')).replace(/\/+$/, '');
const CREATOR_KEY_STORE = 'citro_card_creator_key';
const CARD_TOKEN_STORE = 'citro_card_token';
const AUTHOR_STORE = 'citro_card_author';
const KEYS_STORE = 'citro_card_edit_keys';

function randomHex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function creatorKey() {
  try {
    let k = localStorage.getItem(CREATOR_KEY_STORE);
    if (k && /^[a-f0-9-]{16,64}$/.test(k)) return k;
    k = randomHex(16);
    localStorage.setItem(CREATOR_KEY_STORE, k);
    return k;
  } catch {
    return randomHex(16);
  }
}

let syncedUserName = '';

function readToken() {
  try {
    if (typeof window.__CITRO_TOKEN__ === 'string' && window.__CITRO_TOKEN__) return window.__CITRO_TOKEN__;
    const synced = localStorage.getItem(CARD_TOKEN_STORE);
    if (synced) return synced;
    const appTok = localStorage.getItem('flutter.chimu_auth_token');
    if (appTok) {
      try { const v = JSON.parse(appTok); if (typeof v === 'string' && v) return v; } catch {}
      return appTok.replace(/^"|"$/g, '');
    }
    return '';
  } catch {
    return '';
  }
}

let authToastShown = false;
let mineModalEl = null;
function applySyncedAuth(token, userName = '') {
  if (typeof token !== 'string' || !token || token.length > 256) return;
  window.__CITRO_TOKEN__ = token;
  if (userName) window.__CITRO_USER_NAME__ = userName;
  syncedUserName = userName || syncedUserName;
  try { localStorage.setItem(CARD_TOKEN_STORE, token); } catch {}
  const authorEl = document.getElementById('cf-author');
  if (authorEl && userName && (!authorEl.value.trim() || ['一位朋友', '热心树友'].includes(authorEl.value.trim()))) {
    authorEl.value = userName;
    try { localStorage.setItem(AUTHOR_STORE, userName); } catch {}
  }
  if (!authToastShown && document.body) {
    authToastShown = true;
    toast(userName ? `已自动同步 Citro 登录：${userName}` : '已自动同步 Citro 登录');
  }
  if (mineModalEl && mineModalEl.classList.contains('open')) loadMine();
}

// Bridge for Flutter App (native JS injection or postMessage into iframe / WebView).
if (window.__CITRO_TOKEN__ && typeof window.__CITRO_TOKEN__ === 'string') {
  applySyncedAuth(window.__CITRO_TOKEN__, window.__CITRO_USER_NAME__ || '');
}
window.addEventListener('message', (event) => {
  const d = event.data;
  if (d && typeof d === 'object' && d.__citroAuth === 1 && typeof d.token === 'string') {
    applySyncedAuth(d.token, typeof d.userName === 'string' ? d.userName : '');
  }
});

function readKeys() {
  try { return JSON.parse(localStorage.getItem(KEYS_STORE) || '{}') || {}; } catch { return {}; }
}
function writeKeys(map) {
  try { localStorage.setItem(KEYS_STORE, JSON.stringify(map)); } catch {}
}

async function api(path, { method = 'GET', body } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const headers = { 'x-creator-key': creatorKey() };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const tok = readToken();
    if (tok) headers['x-trash-token'] = tok;
    const res = await fetch(apiBase + path, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: body !== undefined ? JSON.stringify({ ...body, creatorKey: creatorKey() }) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = { err: text.slice(0, 120) }; }
    if (!res.ok || data.ok === false) {
      throw new Error(data.err || `请求失败 (${res.status})`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const shareUrlFor = (id) => {
  const dir = location.pathname.endsWith('/') ? location.pathname : location.pathname.slice(0, location.pathname.lastIndexOf('/') + 1);
  return `${location.origin}${dir}?id=${encodeURIComponent(id)}`;
};

let toastTimer = 0;
function toast(text) {
  let el = document.querySelector('.cb-toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'cb-toast';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/* Resolve card for app.js (runs before app.js module body). */
globalThis.__citroResolveCard = async () => {
  const id = qsParams.get('id');
  const themeParam = qsParams.get('theme');
  if (!id && themeParam && THEMES.some((t) => t.key === themeParam)) {
    const base = await fetch('./card.json', { cache: 'no-store' }).then((r) => r.json());
    return { ...base, theme: themeParam, credit: false };
  }
  if (!id) return null;
  const data = await api(`/api/activity/card?id=${encodeURIComponent(id)}`);
  const c = data.card || {};
  return {
    title: c.title || '圣诞快乐',
    greeting: c.greeting || '',
    message: c.message || '',
    signature: c.signature || '',
    font: c.font || 'hand-zh',
    ink: c.ink || 'black',
    theme: THEMES.some((t) => t.key === c.theme) ? c.theme : 'winter',
    credit: false,
    music: './music/bgm.wav',
    __id: c.id || id,
    __author: c.author || '',
  };
};

const THEMES = [
  { key: 'winter', label: '冬夜月光', sub: '雪屋金月', cover: './art/cover.webp', lit: './art/fan-lit/winter.webp' },
  { key: 'forest-letter', label: '森林来信', sub: '提灯小鹿', cover: './art/themes/forest-letter/cover.webp', lit: './art/fan-lit/forest-letter.webp' },
  { key: 'gift-atelier', label: '圣诞橱窗', sub: '礼物玩偶', cover: './art/themes/gift-atelier/cover.webp', lit: './art/fan-lit/gift-atelier.webp' },
  { key: 'snow-town', label: '雪镇桥景', sub: '雪人花环', cover: './art/themes/snow-town/cover.webp', lit: './art/fan-lit/snow-town.webp' },
  { key: 'pine-noel', label: '松绿金夜', sub: '松绿星礼', cover: './art/themes/pine-noel/cover.webp', lit: './art/fan-lit/pine-noel.webp' },
];

/* ---------------- UI construction ---------------- */

const bar = document.createElement('div');
bar.className = 'cb-bar';
bar.innerHTML = `
  <button type="button" class="cb-pill" data-cb="make">做一张贺卡</button>
  <button type="button" class="cb-pill primary" data-cb="share">寄出分享</button>
  <button type="button" class="cb-pill" data-cb="mine">我的贺卡</button>`;
document.querySelector('main')?.appendChild(bar);

const chip = document.createElement('div');
chip.className = 'cb-source-chip';
chip.hidden = true;
document.querySelector('main')?.appendChild(chip);

// Maker modal
const makerMask = document.createElement('div');
makerMask.className = 'cb-mask';
makerMask.innerHTML = `
  <div class="cb-sheet" role="dialog" aria-modal="true" aria-label="制作圣诞手札">
    <div class="cb-sheet-head"><h2 data-m-title>定制你的圣诞手札</h2><button type="button" class="cb-close" data-m-close aria-label="关闭">×</button></div>
    <p class="cb-sub">五款冬日主题任选其一，写上称呼与祝福，先预览 3D 效果，满意后一键寄到云端生成链接。</p>
    <div class="cb-field">
      <div class="cb-field-head"><label>贺卡样式（5 选 1）</label></div>
      <div class="cb-theme-grid" data-theme-grid></div>
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label for="cf-title">封面标题</label><span class="cb-count" data-c-for="cf-title"></span></div>
      <input type="text" id="cf-title" maxlength="24" placeholder="圣诞快乐" autocomplete="off" />
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label for="cf-greeting">给谁的称呼</label><span class="cb-count" data-c-for="cf-greeting"></span></div>
      <input type="text" id="cf-greeting" maxlength="24" placeholder="亲爱的朋友（留空则写「亲爱的朋友」）" autocomplete="off" />
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label for="cf-message">祝福正文（内页）</label><span class="cb-count" data-c-for="cf-message"></span></div>
      <textarea id="cf-message" maxlength="120" placeholder="写下想对 TA 说的话…"></textarea>
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label for="cf-signature">落款署名</label><span class="cb-count" data-c-for="cf-signature"></span></div>
      <input type="text" id="cf-signature" maxlength="20" placeholder="你的朋友" autocomplete="off" />
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label>手写字体</label></div>
      <div class="cb-choices" data-choice-group="font">
        <button type="button" class="cb-choice" data-val="hand-zh">手写中文</button>
        <button type="button" class="cb-choice" data-val="hand-en">手写英文</button>
        <button type="button" class="cb-choice" data-val="serif">典雅衬线</button>
      </div>
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label>墨水颜色</label></div>
      <div class="cb-choices" data-choice-group="ink">
        <button type="button" class="cb-choice" data-val="black"><i class="cb-dot" style="background:#2b2623"></i>墨黑</button>
        <button type="button" class="cb-choice" data-val="red"><i class="cb-dot" style="background:#a8322c"></i>朱红</button>
        <button type="button" class="cb-choice" data-val="gold"><i class="cb-dot" style="background:#c9a24a"></i>烫金</button>
      </div>
    </div>
    <div class="cb-field">
      <div class="cb-field-head"><label for="cf-author">你的昵称（对方打开可见）</label></div>
      <input type="text" id="cf-author" maxlength="12" placeholder="一位朋友" autocomplete="off" />
    </div>
    <div class="cb-err" data-m-err></div>
    <div class="cb-actions">
      <button type="button" class="cb-btn" data-m="preview">预览 3D 效果</button>
      <button type="button" class="cb-btn primary" data-m="save">保存并生成链接</button>
    </div>
    <div class="cb-linkrow" data-m-extra hidden>
      <button type="button" class="cb-textbtn" data-m="saveas">另存为一张新贺卡（不改动原链接）</button>
    </div>
  </div>`;
document.body.appendChild(makerMask);

// Share modal
const shareMask = document.createElement('div');
shareMask.className = 'cb-mask';
shareMask.innerHTML = `
  <div class="cb-sheet" role="dialog" aria-modal="true" aria-label="贺卡分享">
    <div class="cb-sheet-head"><h2>贺卡已包好，寄给 TA 吧</h2><button type="button" class="cb-close" data-s-close aria-label="关闭">×</button></div>
    <p class="cb-sub" data-s-sub></p>
    <div class="cb-url-row"><input type="text" readonly data-s-url aria-label="贺卡分享链接" /></div>
    <div class="cb-actions">
      <button type="button" class="cb-btn" data-s="open">打开看看</button>
      <button type="button" class="cb-btn primary" data-s="copy">复制链接</button>
    </div>
  </div>`;
document.body.appendChild(shareMask);

// Mine modal
const mineMask = document.createElement('div');
mineMask.className = 'cb-mask';
mineMask.innerHTML = `
  <div class="cb-sheet" role="dialog" aria-modal="true" aria-label="我寄出的贺卡">
    <div class="cb-sheet-head"><h2>我寄出的贺卡</h2><button type="button" class="cb-close" data-my-close aria-label="关闭">×</button></div>
    <p class="cb-sub">保存在 Citro 云端，点开链接即可打开 3D 贺卡。</p>
    <div class="cb-acct" data-my-acct></div>
    <div data-my-list></div>
  </div>`;
document.body.appendChild(mineMask);
mineModalEl = mineMask;

/* ---------------- State & helpers ---------------- */

let editingId = null; // id currently targeted for edit (not necessarily loaded view id)
let selectedTheme = 'winter';
let selectedFont = 'hand-zh';
let selectedInk = 'black';

const themeGrid = makerMask.querySelector('[data-theme-grid]');
for (const t of THEMES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cb-theme-card';
  btn.dataset.themeKey = t.key;
  btn.title = `${t.label} · ${t.sub}`;
  btn.innerHTML = `<img src="${t.cover}" alt="${t.label}" loading="lazy" draggable="false" /><span class="cb-theme-name">${t.label}</span><span class="cb-theme-sub">${t.sub}</span>`;
  const autoTitles = {
    winter: ['圣诞快乐', '亲爱的朋友，'],
    'forest-letter': ['冬日来信', '致亲爱的朋友'],
    'gift-atelier': ['圣诞礼赞', '致最牵挂的你'],
    'snow-town': ['雪镇冬安', '致亲爱的你'],
    'pine-noel': ['松绿圣诞', '致远方的你'],
  };
  btn.addEventListener('click', () => {
    selectedTheme = t.key;
    const titleEl = document.getElementById('cf-title');
    const greetEl = document.getElementById('cf-greeting');
    const knownTitles = Object.values(autoTitles).map((x) => x[0]);
    const knownGreets = Object.values(autoTitles).map((x) => x[1]).concat(['亲爱的朋友']);
    if (!titleEl.value.trim() || knownTitles.includes(titleEl.value.trim())) titleEl.value = autoTitles[t.key][0];
    if (!greetEl.value.trim() || knownGreets.includes(greetEl.value.trim())) greetEl.value = autoTitles[t.key][1];
    updateCounters();
    syncThemeChoice();
  });
  themeGrid.appendChild(btn);
}

function syncThemeChoice() {
  themeGrid.querySelectorAll('.cb-theme-card').forEach((el) => el.classList.toggle('on', el.dataset.themeKey === selectedTheme));
}
let shareTargetUrl = '';
let busy = false;

function readForm() {
  const title = document.getElementById('cf-title').value.trim();
  const greeting = document.getElementById('cf-greeting').value.trim();
  const message = document.getElementById('cf-message').value;
  const signature = document.getElementById('cf-signature').value.trim();
  const author = document.getElementById('cf-author').value.trim();
  return { title: title || '圣诞快乐', greeting, message, signature: signature || '你的朋友', font: selectedFont, ink: selectedInk, theme: selectedTheme, credit: false, music: './music/bgm.wav', author };
}

function setForm(card = {}) {
  document.getElementById('cf-title').value = card.title || '圣诞快乐';
  document.getElementById('cf-greeting').value = card.greeting || '';
  document.getElementById('cf-message').value = card.message || '';
  document.getElementById('cf-signature').value = card.signature || '';
  let author = card.author || card.__author || '';
  if (!author) {
    try { author = localStorage.getItem(AUTHOR_STORE) || ''; } catch {}
  }
  document.getElementById('cf-author').value = author;
  selectedTheme = THEMES.some((t) => t.key === card.theme) ? card.theme : 'winter';
  selectedFont = ['hand-zh', 'hand-en', 'serif'].includes(card.font) ? card.font : 'hand-zh';
  selectedInk = ['black', 'red', 'gold'].includes(card.ink) ? card.ink : 'black';
  syncChoices();
  syncThemeChoice();
  updateCounters();
}

function syncChoices() {
  makerMask.querySelectorAll('[data-choice-group="font"] .cb-choice').forEach((b) => b.classList.toggle('on', b.dataset.val === selectedFont));
  makerMask.querySelectorAll('[data-choice-group="ink"] .cb-choice').forEach((b) => b.classList.toggle('on', b.dataset.val === selectedInk));
}

function updateCounters() {
  const fields = [['cf-title', 24], ['cf-greeting', 24], ['cf-message', 120], ['cf-signature', 20]];
  for (const [id, max] of fields) {
    const input = document.getElementById(id);
    const span = makerMask.querySelector(`[data-c-for="${id}"]`);
    if (input && span) span.textContent = `${[...input.value].length}/${max}`;
  }
}
makerMask.querySelectorAll('input[type="text"], textarea').forEach((i) => i.addEventListener('input', updateCounters));
makerMask.querySelectorAll('.cb-choice').forEach((btn) => {
  btn.addEventListener('click', () => {
    const group = btn.closest('[data-choice-group]')?.dataset.choiceGroup;
    if (group === 'font') selectedFont = btn.dataset.val;
    if (group === 'ink') selectedInk = btn.dataset.val;
    syncChoices();
  });
});

function validateMessage(card) {
  const m = (card.message || '').trim();
  if (!m) return '请先写一句祝福正文';
  if ([...m].length > 120) return '正文最多 120 字';
  if (m.split(/\r?\n/).length > 10) return '正文最多 10 行';
  return '';
}

function openMaker() {
  const cur = globalThis.__currentCard || {};
  editingId = null;
  setForm({
    title: cur.title || '圣诞快乐',
    greeting: cur.greeting || '',
    message: cur.message || '',
    signature: cur.signature || '',
    font: cur.font || 'hand-zh',
    ink: cur.ink || 'black',
    theme: THEMES.some((t) => t.key === cur.theme) ? cur.theme : 'winter',
  });
  makerMask.querySelector('[data-m-title]').textContent = '定制你的圣诞手札';
  makerMask.querySelector('[data-m-err]').textContent = '';
  makerMask.querySelector('[data-m="save"]').textContent = '保存并生成链接';
  makerMask.querySelector('[data-m-extra]').hidden = true;
  makerMask.classList.add('open');
}

function openShare(id, extraNote = '') {
  shareTargetUrl = shareUrlFor(id);
  shareMask.querySelector('[data-s-sub]').textContent = extraNote || '链接已存到 Citro 云端。把链接发给朋友，对方打开就是这张 3D 贺卡，随时可打开查看。';
  const input = shareMask.querySelector('[data-s-url]');
  input.value = shareTargetUrl;
  shareMask.classList.add('open');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    toast(ok ? '链接已复制' : '请长按链接手动复制');
    return ok;
  }
}

async function saveNew() {
  const f = readForm();
  const err = validateMessage(f);
  if (err) { makerMask.querySelector('[data-m-err]').textContent = err; return; }
  const btn = makerMask.querySelector('[data-m="save"]');
  btn.setAttribute('disabled', '');
  makerMask.querySelector('[data-m-err]').textContent = '正在存到云端…';
  try {
    try { localStorage.setItem(AUTHOR_STORE, f.author); } catch {}
    const data = await api('/api/activity/card', {
      method: 'POST',
      body: { author: f.author, card: f },
    });
    const keys = readKeys();
    if (data.id && data.editKey) { keys[data.id] = data.editKey; writeKeys(keys); }
    editingId = data.id;
    makerMask.querySelector('[data-m-err]').textContent = '';
    makerMask.classList.remove('open');
    toast('贺卡已存到云端！');
    // Open clean cloud view of the new card so rendered view == saved view.
    const u = new URL(shareUrlFor(data.id));
    if (qsParams.get('apiBase')) u.searchParams.set('apiBase', qsParams.get('apiBase'));
    location.href = u.toString();
  } catch (e) {
    makerMask.querySelector('[data-m-err]').textContent = e.message || '保存失败，请重试';
  } finally {
    btn.removeAttribute('disabled');
  }
}

async function saveEdit() {
  if (!editingId) return saveNew();
  const f = readForm();
  const err = validateMessage(f);
  if (err) { makerMask.querySelector('[data-m-err]').textContent = err; return; }
  const keys = readKeys();
  const btn = makerMask.querySelector('[data-m="save"]');
  btn.setAttribute('disabled', '');
  makerMask.querySelector('[data-m-err]').textContent = '正在更新云端贺卡…';
  try {
    const data = await api('/api/activity/card/edit', {
      method: 'POST',
      body: { id: editingId, editKey: keys[editingId] || '', card: f },
    });
    const id = data.id || editingId;
    makerMask.classList.remove('open');
    toast('已更新原贺卡链接！');
    const u = new URL(shareUrlFor(id));
    if (qsParams.get('apiBase')) u.searchParams.set('apiBase', qsParams.get('apiBase'));
    location.href = u.toString();
  } catch (e) {
    makerMask.querySelector('[data-m-err]').textContent = e.message || '保存失败';
  } finally {
    btn.removeAttribute('disabled');
  }
}

function previewDraft() {
  const f = readForm();
  const err = validateMessage(f);
  if (err) { makerMask.querySelector('[data-m-err]').textContent = err; return; }
  try {
    sessionStorage.setItem('citro_card_draft', JSON.stringify(f));
    sessionStorage.setItem('citro_card_open_after_boot', '1');
  } catch {}
  makerMask.classList.remove('open');
  const u = new URL(location.href);
  u.searchParams.delete('id');
  u.searchParams.set('edit', '1');
  location.href = u.toString();
}

/* ---------------- Mine list & Citro account login ---------------- */

function fmtTime(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function loadMine() {
  const acctEl = mineMask.querySelector('[data-my-acct]');
  const listEl = mineMask.querySelector('[data-my-list]');
  acctEl.textContent = '正在读取…';
  listEl.innerHTML = '<div class="cb-empty">正在同步云端贺卡…</div>';
  try {
    const data = await api(`/api/activity/card/mine?creatorKey=${encodeURIComponent(creatorKey())}`);
    acctEl.innerHTML = '';
    if (data.account) {
      const line = document.createElement('div');
      line.innerHTML = `<strong>已接入 Citro 账号：${escapeHtml(data.account)}</strong><br>你的贺卡归属该账号，换设备也能在这里找到。`;
      acctEl.appendChild(line);
    } else {
      const line = document.createElement('div');
      line.innerHTML = '<strong>当前为游客身份</strong>：无需登录也能寄贺卡；登录 Citro 账号后可在不同设备同步管理「我寄出的」贺卡。';
      acctEl.appendChild(line);
      const form = document.createElement('div');
      form.className = 'cb-login-form';
      form.innerHTML = `
        <input type="text" placeholder="Citro 手机号 / 邮箱" aria-label="Citro 账号" autocomplete="username" data-lg-acc />
        <input type="password" placeholder="登录密码" aria-label="登录密码" autocomplete="current-password" data-lg-pwd />
        <button type="button" data-lg-submit>用 Citro 账号登录</button>`;
      acctEl.appendChild(form);
      form.querySelector('[data-lg-submit]').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const account = form.querySelector('[data-lg-acc]').value.trim();
        const password = form.querySelector('[data-lg-pwd]').value;
        if (!account || !password) { toast('请输入账号和密码'); return; }
        btn.setAttribute('disabled', '');
        try {
          const r = await fetch(apiBase + '/api/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ account, password }),
          });
          const j = await r.json();
          if (!r.ok || !j.token) throw new Error(j.err || '登录失败，请检查账号密码');
          try { localStorage.setItem(CARD_TOKEN_STORE, j.token); } catch {}
          toast(`欢迎回来，${j.user?.name || account}`);
          await loadMine();
        } catch (e) {
          toast(e.message || '登录失败');
        } finally {
          btn.removeAttribute('disabled');
        }
      });
    }

    const cards = Array.isArray(data.cards) ? data.cards : [];
    listEl.innerHTML = '';
    if (!cards.length) {
      listEl.innerHTML = '<div class="cb-empty">还没有寄出贺卡，点上方「做一张贺卡」开始吧</div>';
      return;
    }
    const keys = readKeys();
    for (const c of cards) {
      const item = document.createElement('div');
      item.className = 'cb-list-item';
      item.innerHTML = `
        <div class="cb-list-title">${escapeHtml(c.title || '圣诞手札')}</div>
        <div class="cb-list-meta">${escapeHtml((c.greeting || '').slice(0, 24))} · ${fmtTime(c.ts)}</div>
        <div class="cb-list-ops">
          <button type="button" class="cb-op" data-op="open">打开</button>
          <button type="button" class="cb-op" data-op="copy">复制链接</button>
          <button type="button" class="cb-op" data-op="edit">编辑</button>
          <button type="button" class="cb-op danger" data-op="del">收回</button>
        </div>`;
      item.querySelector('[data-op="open"]').addEventListener('click', () => {
        mineMask.classList.remove('open');
        openCloudView(c.id);
      });
      item.querySelector('[data-op="copy"]').addEventListener('click', () => copyText(shareUrlFor(c.id)));
      item.querySelector('[data-op="edit"]').addEventListener('click', () => {
        mineMask.classList.remove('open');
        setForm({ ...c, __id: c.id });
        editingId = c.id;
        makerMask.querySelector('[data-m-title]').textContent = '修改这张贺卡';
        makerMask.querySelector('[data-m="save"]').textContent = '保存修改';
        makerMask.querySelector('[data-m-extra]').hidden = false;
        makerMask.querySelector('[data-m-err]').textContent = (keys[c.id] || data.account) ? '' : '提示：这张卡非本机创建，修改可能需要本人权限';
        makerMask.classList.add('open');
      });
      const delBtn = item.querySelector('[data-op="del"]');
      delBtn.addEventListener('click', async () => {
        if (delBtn.dataset.confirm !== '1') {
          delBtn.dataset.confirm = '1';
          delBtn.textContent = '再点一次确认收回';
          setTimeout(() => { delBtn.dataset.confirm = ''; delBtn.textContent = '收回'; }, 3200);
          return;
        }
        try {
          await api('/api/activity/card/delete', {
            method: 'POST',
            body: { id: c.id, editKey: keys[c.id] || '' },
          });
          toast('已收回这张贺卡，原链接已失效');
          await loadMine();
        } catch (e) {
          toast(e.message || '收回失败');
        }
      });
      listEl.appendChild(item);
    }
  } catch (e) {
    listEl.innerHTML = `<div class="cb-empty">${escapeHtml(e.message || '加载失败，请稍后重试')}</div>`;
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function openCloudView(id) {
  const u = new URL(shareUrlFor(id));
  if (qsParams.get('apiBase')) u.searchParams.set('apiBase', qsParams.get('apiBase'));
  location.href = u.toString();
}

async function saveOrShareCurrent() {
  if (busy) return;
  const cur = globalThis.__currentCard || {};
  if (cur.__id) {
    openShare(cur.__id);
    return;
  }
  // Unsaved local/draft/sample card -> save a cloud copy then show link.
  busy = true;
  const btn = bar.querySelector('[data-cb="share"]');
  btn.setAttribute('disabled', '');
  try {
    const data = await api('/api/activity/card', {
      method: 'POST',
      body: { author: cur.author || '', card: {
        title: cur.title || '圣诞快乐',
        greeting: cur.greeting || '',
        message: cur.message || '圣诞快乐，平安喜乐。',
        signature: cur.signature || '你的朋友',
        font: cur.font || 'hand-zh',
        ink: cur.ink || 'black',
        theme: THEMES.some((t) => t.key === cur.theme) ? cur.theme : 'winter',
      } },
    });
    const keys = readKeys();
    if (data.id && data.editKey) { keys[data.id] = data.editKey; writeKeys(keys); }
    toast('已保存这张到云端！');
    chip.hidden = true;
    openShare(data.id, '已把当前这张贺卡保存到云端，复制链接即可送给朋友。');
  } catch (e) {
    toast(e.message || '保存失败，请重试');
  } finally {
    busy = false;
    btn.removeAttribute('disabled');
  }
}

/* ---------------- Wire events ---------------- */

bar.querySelector('[data-cb="make"]').addEventListener('click', () => openMaker(null));
bar.querySelector('[data-cb="share"]').addEventListener('click', () => { saveOrShareCurrent(); });
bar.querySelector('[data-cb="mine"]').addEventListener('click', () => { mineMask.classList.add('open'); loadMine(); });

makerMask.querySelector('[data-m-close]').addEventListener('click', () => makerMask.classList.remove('open'));
makerMask.addEventListener('click', (e) => { if (e.target === makerMask) makerMask.classList.remove('open'); });
makerMask.querySelector('[data-m="preview"]').addEventListener('click', previewDraft);
makerMask.querySelector('[data-m="save"]').addEventListener('click', () => { if (editingId) saveEdit(); else saveNew(); });
makerMask.querySelector('[data-m="saveas"]').addEventListener('click', saveNew);

shareMask.querySelector('[data-s-close]').addEventListener('click', () => shareMask.classList.remove('open'));
shareMask.addEventListener('click', (e) => { if (e.target === shareMask) shareMask.classList.remove('open'); });
shareMask.querySelector('[data-s="copy"]').addEventListener('click', () => copyText(shareTargetUrl));
shareMask.querySelector('[data-s="open"]').addEventListener('click', () => { window.open(shareTargetUrl, '_blank', 'noopener'); });

mineMask.querySelector('[data-my-close]').addEventListener('click', () => mineMask.classList.remove('open'));
mineMask.addEventListener('click', (e) => { if (e.target === mineMask) mineMask.classList.remove('open'); });

// Show sender/source chip on cloud cards and update dock share label contextually.
const paintMeta = () => {
  const cur = globalThis.__currentCard;
  if (!cur) return false;
  if (cur.__id) {
    chip.hidden = false;
    chip.textContent = cur.__author ? `来自 ${cur.__author} 的 3D 圣诞手札` : '一张云端圣诞手札';
  } else if (qsParams.get('edit') === '1') {
    chip.hidden = false;
    chip.textContent = '本地预览中 · 满意后点「寄出分享」生成链接';
  }
  return true;
};
let metaTries = 0;
const metaTimer = setInterval(() => {
  if (paintMeta() || ++metaTries > 40) clearInterval(metaTimer);
}, 250);

/* ---------------- Five-cover fan landing showcase ---------------- */

const baseDirUrl = (() => {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  return u.toString();
})();

function openThemeView(key) {
  const u = new URL(baseDirUrl);
  u.searchParams.set('theme', key);
  if (qsParams.get('apiBase')) u.searchParams.set('apiBase', qsParams.get('apiBase'));
  location.href = u.toString();
}

const wantFan =
  !qsParams.get('id') &&
  !qsParams.get('theme') &&
  qsParams.get('edit') !== '1' &&
  !sessionStorage.getItem('citro_card_draft');

if (wantFan) {
  const host = document.querySelector('main');
  if (host) {
    host.dataset.fan = '1';
    document.body.classList.add('cb-fan-mode');
    const order = ['winter', 'forest-letter', 'gift-atelier', 'snow-town', 'pine-noel'];
    const byKey = Object.fromEntries(THEMES.map((t) => [t.key, t]));
    let centerIdx = 2; // gift-atelier red showcase card in the center

    const screen = document.createElement('div');
    screen.className = 'cb-fan-screen';
    screen.innerHTML = `
      <div class="cb-fan-head">
        <h2 class="cb-fan-title">冬日圣诞手札</h2>
        <p class="cb-fan-sub">五款冬日 3D 纸雕封面 · 挑一款寄给重要的人</p>
      </div>
      <div class="cb-fan-stage" data-fan-stage></div>
      <div class="cb-fan-foot">
        <button type="button" class="cb-fan-cta" data-fan-cta></button>
        <span class="cb-fan-hint">点击两侧卡片换位 · 点击中间卡片或下方按钮看 3D 动效</span>
      </div>`;
    host.appendChild(screen);

    const stageEl = screen.querySelector('[data-fan-stage]');
    const ctaEl = screen.querySelector('[data-fan-cta]');
    const cardEls = order.map((key, i) => {
      const t = byKey[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cb-fan-card pre-enter';
      btn.style.setProperty('--card-img', `url("${t.lit}")`);
      btn.style.animationDelay = `${-i * 1.05}s`;
      btn.setAttribute('aria-label', `挑选贺卡样式：${t.label}`);
      btn.innerHTML = `
        <div class="cb-fan-float" style="animation-delay: ${-i * 1.05}s">
          <img class="cb-fan-img" src="${t.lit}" alt="${t.label}" draggable="false" />
          <span class="cb-fan-sheen" style="animation-delay: ${-i * 1.3}s"></span>
        </div>`;
      btn.addEventListener('click', () => {
        if (i === centerIdx) openThemeView(order[centerIdx]);
        else {
          centerIdx = i;
          layoutFan(false);
        }
      });
      stageEl.appendChild(btn);
      return btn;
    });

    function posOf(i) {
      let d = i - centerIdx;
      if (d > 2) d -= 5;
      if (d < -2) d += 5;
      return d;
    }

    function layoutFan(initial = false) {
      cardEls.forEach((el, i) => {
        const pos = posOf(i);
        el.dataset.pos = String(pos);
        el.style.zIndex = String(10 - Math.abs(pos));
        if (!initial) el.style.transitionDelay = `${Math.abs(pos) * 30}ms`;
      });
      const active = byKey[order[centerIdx]];
      ctaEl.textContent = `用「${active.label}」制作 3D 贺卡`;
    }

    // Staggered unfold from a stacked deck into the fan on first paint.
    layoutFan(true);
    setTimeout(() => {
      cardEls.forEach((el, i) => {
        el.classList.remove('pre-enter');
        el.style.transitionDelay = `${(5 - Math.abs(posOf(i))) * 55}ms`;
      });
      setTimeout(() => cardEls.forEach((el) => { el.style.transitionDelay = ''; }), 1300);
    }, 110);

    // Pointer-driven 3D tilt parallax across the whole fan.
    screen.addEventListener('pointermove', (e) => {
      const r = screen.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
      const ny = ((e.clientY - r.top) / Math.max(1, r.height)) * 2 - 1;
      stageEl.style.setProperty('--tilt-y', `${(nx * 10).toFixed(2)}deg`);
      stageEl.style.setProperty('--tilt-x', `${(-ny * 6.5).toFixed(2)}deg`);
    });
    screen.addEventListener('pointerleave', () => {
      stageEl.style.setProperty('--tilt-y', '0deg');
      stageEl.style.setProperty('--tilt-x', '0deg');
    });

    ctaEl.addEventListener('click', () => openThemeView(order[centerIdx]));
  }
}

// Back-to-fan pill on single-theme preview pages (no ?id= cloud card).
if (!qsParams.get('id') && qsParams.get('theme') && qsParams.get('edit') !== '1') {
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'cb-fan-back';
  backBtn.textContent = '⊞ 五款封面';
  backBtn.title = '返回五款封面扇形挑选';
  backBtn.addEventListener('click', () => {
    const u = new URL(baseDirUrl);
    if (qsParams.get('apiBase')) u.searchParams.set('apiBase', qsParams.get('apiBase'));
    location.href = u.toString();
  });
  document.querySelector('main')?.appendChild(backBtn);
}
