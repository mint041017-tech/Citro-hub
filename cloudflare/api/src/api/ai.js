// Port of server-rust/src/api/ai.rs: GLM chat (SSE), ASR, weather, play.
// All messages, limits and response shapes mirror the Rust implementation.

import { ApiError, allowedOrigin } from '../core.js';

const GLM_CHAT_URL = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const GLM_ASR_URL = 'https://open.bigmodel.cn/api/paas/v4/audio/transcriptions';
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const WEATHER_UA = 'CitroWeatherProxy/1.0';

const AI_BODY_MAX = 6 * 1024 * 1024;
const AI_RESPONSE_MAX = 4 * 1024 * 1024;
const AI_TEXT_MAX = 32_000;
const IMAGE_MAX = 3_355_443;
const IMAGE_TOTAL_MAX = 4_718_592;
const ASR_BODY_MAX = 8 * 1024 * 1024;
const ASR_RESPONSE_MAX = 2 * 1024 * 1024;
const ASR_AUDIO_MAX = 7 * 1024 * 1024;
const UPSTREAM_BODY_MAX = 2 * 1024 * 1024;

const AI_TIMEOUT_MS = 65_000;
const ASR_TIMEOUT_MS = 45_000;
const WEATHER_TIMEOUT_MS = 12_000;
const GEOCODE_TIMEOUT_MS = 10_000;
const SSE_TOTAL_MS = 300_000;
const SSE_IDLE_MS = 65_000;

const WEATHER_TTL_MS = 60_000;
const WEATHER_CACHE_MAX = 200;

const PLAY_CD_MS = 0;
const PLAY_KEEP = 400;
const PLAY_REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

const decoder = new TextDecoder('utf-8');

/* ------------------------------ JS helpers ------------------------------ */

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objGet(value, key) {
  return isObj(value) && Object.prototype.hasOwnProperty.call(value, key)
    ? value[key]
    : undefined;
}

function isTruthy(value) {
  if (value === null || value === undefined || value === false || value === 0 || value === '') {
    return false;
  }
  if (typeof value === 'number' && Number.isNaN(value)) return true;
  return true;
}

// Rust `js_truthy` on JSON values.
function jsTruthy(value) {
  return isTruthy(value);
}

// Rust `js_text`: falsy collapses to ""; arrays/objects become "".
function jsText(value) {
  if (!isTruthy(value)) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return '';
}

// Rust `js_number_str`: trim, 0x hex prefix, else f64 parse (NaN when invalid).
function jsNumberStr(raw) {
  const text = raw.trim();
  if (text === '') return 0;
  if (text.startsWith('0x') || text.startsWith('0X')) {
    const hex = text.slice(2);
    if (!/^[0-9a-fA-F]+$/.test(hex)) return NaN;
    const value = Number.parseInt(hex, 16);
    return Number.isFinite(value) ? value : NaN;
  }
  // Rust f64::from_str does not accept 0b/0o prefixes.
  if (/^[+-]?0[bBoO]/.test(text)) return NaN;
  const value = Number(text);
  return Number.isNaN(value) ? NaN : value;
}

function jsNumber(value) {
  if (value === undefined) return NaN;
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') return jsNumberStr(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return 0;
    if (value.length === 1) return jsNumber(value[0]);
    return NaN;
  }
  return NaN;
}

function jsOrDefault(value, fallback) {
  if (value === 0 || Number.isNaN(value)) return fallback;
  return value;
}

function clampNumber(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function jsNumberValue(value) {
  if (!Number.isFinite(value)) return null;
  return value;
}

function queryNumber(raw) {
  if (raw === null || raw === undefined) return 0;
  return jsNumberStr(raw);
}

function jsParseInt(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trimStart();
    let sign = 1;
    let rest = trimmed;
    if (rest.startsWith('-')) {
      sign = -1;
      rest = rest.slice(1);
    } else if (rest.startsWith('+')) {
      rest = rest.slice(1);
    }
    let digits = '';
    for (const ch of rest) {
      if (ch >= '0' && ch <= '9') digits += ch;
      else break;
    }
    if (digits === '') return 0;
    try {
      const magnitude = BigInt(digits);
      if (magnitude === 0n) return 0;
      if (magnitude > 9223372036854775807n) return 0;
      const numeric = Number(magnitude);
      return sign < 0 ? -numeric : numeric;
    } catch {
      return 0;
    }
  }
  if (value === true) return 1;
  return 0;
}

/* ------------------------------ timers/HTTP ------------------------------ */

function startTimer(ms) {
  const controller = new AbortController();
  const state = { timedOut: false };
  const timer = setTimeout(() => {
    state.timedOut = true;
    controller.abort();
  }, ms);
  return {
    controller,
    state,
    clear() {
      clearTimeout(timer);
    },
  };
}

// Rust `read_capped`: read chunks, abort with too_large once `max` is exceeded.
async function readCapped(response, max, timerState) {
  if (!response.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (timerState && timerState.timedOut) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return { error: 'timeout' };
      }
      if (total + value.length > max) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return { error: 'too_large' };
      }
      chunks.push(value);
      total += value.length;
    }
  } catch (err) {
    if (timerState && timerState.timedOut) return { error: 'timeout' };
    return { error: 'transport', message: String(err) };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return { ok: true, bytes: out };
}

function parseJsonBytes(bytes) {
  try {
    return { ok: true, value: JSON.parse(decoder.decode(bytes)) };
  } catch {
    return { ok: false, value: null };
  }
}

function upstreamMessage(value) {
  const error = objGet(value, 'error');
  const message = objGet(error, 'message');
  return typeof message === 'string' ? message : null;
}

function parseJsonLenientBytes(bytes, max) {
  if (bytes.length > max || bytes.length === 0) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(decoder.decode(bytes)) };
  } catch {
    throw ApiError.bad('请求格式错误');
  }
}

async function parseJsonLenient(ctx, max) {
  const bytes = await ctx.bodyBytes();
  return parseJsonLenientBytes(bytes, max).value;
}

async function readJsonOrEmpty(ctx, max) {
  const bytes = await ctx.bodyBytes();
  if (bytes.length > max) return null;
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
}

/* ------------------------------ message checks ------------------------------ */

function validDataImageUrl(url) {
  if (typeof url !== 'string') return false;
  const prefix = 'data:image/';
  if (url.length < prefix.length || url.slice(0, prefix.length).toLowerCase() !== prefix) {
    return false;
  }
  const rest = url.slice(prefix.length);
  const index = rest.toLowerCase().indexOf(';base64,');
  if (index < 0) return false;
  const subtype = rest.slice(0, index).toLowerCase();
  if (subtype !== 'jpeg' && subtype !== 'jpg' && subtype !== 'png' && subtype !== 'webp') {
    return false;
  }
  const data = rest.slice(index + ';base64,'.length);
  if (data.length === 0) return false;
  for (const ch of data) {
    if (/[A-Za-z0-9+/=]/.test(ch) || /\s/.test(ch)) continue;
    return false;
  }
  return true;
}

function validObsImageUrl(url) {
  if (typeof url !== 'string') return false;
  const prefix = 'https://obs.citro.cn/';
  if (url.length < prefix.length || url.slice(0, prefix.length).toLowerCase() !== prefix) {
    return false;
  }
  const rest = url.slice(prefix.length);
  if (rest.length === 0) return false;
  for (const ch of rest) {
    if (/\s/.test(ch)) return false;
  }
  return true;
}

function validImageUrl(url) {
  return validDataImageUrl(url) || validObsImageUrl(url);
}

function isBase64Like(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  for (const ch of text) {
    if (/[A-Za-z0-9+/=]/.test(ch) || /\s/.test(ch)) continue;
    return false;
  }
  return true;
}

function sanitizeMessages(body) {
  const raw = objGet(body, 'messages');
  const out = [];
  let chars = 0;
  let imageBytes = 0;
  if (!Array.isArray(raw)) return out;
  const limit = Math.min(raw.length, 30);
  for (let i = 0; i < limit; i += 1) {
    const item = raw[i];
    if (!isObj(item)) continue;
    const role = jsText(objGet(item, 'role'));
    if (role !== 'system' && role !== 'user' && role !== 'assistant') continue;
    const content = objGet(item, 'content');
    if (typeof content === 'string') {
      if (content === '') continue;
      chars += content.length;
      if (chars > AI_TEXT_MAX) throw ApiError.bad('对话内容过长');
      out.push({ role, content });
    } else if (Array.isArray(content)) {
      const parts = [];
      let textLen = 0;
      const partLimit = Math.min(content.length, 4);
      for (let j = 0; j < partLimit; j += 1) {
        const part = content[j];
        if (!isObj(part)) continue;
        const kind = jsText(objGet(part, 'type'));
        if (kind === 'text') {
          const text = jsText(objGet(part, 'text'));
          if (text === '') continue;
          textLen += text.length;
          parts.push({ type: 'text', text });
        } else if (kind === 'image_url' && role === 'user') {
          const image = objGet(part, 'image_url');
          const url = isObj(image) ? jsText(objGet(image, 'url')) : '';
          if (!validImageUrl(url)) throw ApiError.bad('图片格式不支持');
          const urlLen = url.length;
          if (urlLen > IMAGE_MAX) throw ApiError.bad('图片过大');
          imageBytes += urlLen;
          if (imageBytes > IMAGE_TOTAL_MAX) throw ApiError.bad('图片总量过大');
          parts.push({ type: 'image_url', image_url: { url } });
        }
      }
      if (parts.length === 0) continue;
      chars += textLen;
      if (chars > AI_TEXT_MAX) throw ApiError.bad('对话内容过长');
      out.push({ role, content: parts });
    }
  }
  return out;
}

/* --------------------------------- GLM ---------------------------------- */

async function glmPostJson(ctx, url, payload, timeoutMs, accept) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    authorization: `Bearer ${ctx.cfg.glmApiKey}`,
  };
  if (accept) headers.accept = accept;
  const timer = startTimer(timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: timer.controller.signal,
    });
    return { response, timer };
  } catch {
    const timedOut = timer.state.timedOut;
    timer.clear();
    return { error: 'transport', timedOut };
  }
}

async function glmCompletion(ctx, payload) {
  const started = await glmPostJson(ctx, GLM_CHAT_URL, payload, AI_TIMEOUT_MS, null);
  if (started.error) {
    return { error: started.timedOut ? 'AI 响应超时' : 'AI 服务暂不可用' };
  }
  const { response, timer } = started;
  let read;
  try {
    read = await readCapped(response, AI_RESPONSE_MAX, timer.state);
  } finally {
    timer.clear();
  }
  if (read.error === 'too_large') return { error: 'AI 响应过大' };
  if (read.error === 'timeout') return { error: 'AI 响应超时' };
  if (read.error === 'transport') return { error: 'AI 服务暂不可用' };
  const parsed = parseJsonBytes(read.bytes);
  if (!response.ok) {
    let message = null;
    if (parsed.ok) {
      const upstream = upstreamMessage(parsed.value);
      if (upstream !== null && upstream !== '') message = upstream;
    }
    return { error: message !== null ? message : `AI 服务返回 ${response.status}` };
  }
  if (!parsed.ok) return { error: 'AI 返回格式异常' };
  return { value: parsed.value };
}

async function glmStream(ctx, payload) {
  const started = await glmPostJson(ctx, GLM_CHAT_URL, payload, SSE_TOTAL_MS, 'text/event-stream');
  if (started.error) {
    throw ApiError.badGateway(started.timedOut ? 'AI 响应超时' : 'AI 服务暂不可用');
  }
  const { response: upstream, timer } = started;
  if (!upstream.ok) {
    let read;
    try {
      read = await readCapped(upstream, AI_RESPONSE_MAX, timer.state);
    } catch {
      read = { error: 'transport' };
    }
    timer.clear();
    let message = '';
    if (read && read.ok) {
      const parsed = parseJsonBytes(read.bytes);
      if (parsed.ok) {
        const upstreamMsg = upstreamMessage(parsed.value);
        if (upstreamMsg !== null && upstreamMsg !== '') message = upstreamMsg;
      }
    }
    if (message === '') message = `AI 服务返回 ${upstream.status}`;
    throw ApiError.badGateway(message);
  }

  const headers = new Headers();
  headers.set('content-type', 'text/event-stream; charset=utf-8');
  headers.set('cache-control', 'no-cache, no-transform');
  headers.set('connection', 'keep-alive');
  headers.set('vary', 'Origin');
  headers.set('x-accel-buffering', 'no');
  const origin = ctx.headers.get('origin');
  const reflected = allowedOrigin(origin);
  if (reflected) {
    headers.set('access-control-allow-origin', reflected);
    headers.set('access-control-allow-credentials', 'true');
  }

  const reader = upstream.body ? upstream.body.getReader() : null;
  let finished = false;
  const cleanup = () => {
    timer.clear();
  };
  const stream = new ReadableStream({
    async pull(controller) {
      if (finished) return;
      if (!reader) {
        finished = true;
        cleanup();
        controller.close();
        return;
      }
      let idleTimer = null;
      try {
        const result = await new Promise((resolve, reject) => {
          idleTimer = setTimeout(() => reject(new Error('AI stream idle timeout')), SSE_IDLE_MS);
          reader.read().then(resolve, reject);
        });
        clearTimeout(idleTimer);
        if (finished) return;
        if (result.done) {
          finished = true;
          cleanup();
          controller.close();
          return;
        }
        controller.enqueue(result.value);
      } catch (err) {
        if (idleTimer !== null) clearTimeout(idleTimer);
        if (finished) return;
        finished = true;
        cleanup();
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        controller.error(err instanceof Error ? err : new Error('AI stream idle timeout'));
      }
    },
    cancel() {
      finished = true;
      cleanup();
      if (reader) {
        try {
          reader.cancel();
        } catch {
          /* ignore */
        }
      }
    },
  });
  return new Response(stream, { status: 200, headers });
}

async function handleAi(ctx) {
  if (!ctx.cfg.aiEnabled) throw new ApiError(503, 'AI 服务暂未配置');
  if (await ctx.rate.limited(ctx.ip, 'ai', 30, 60_000)) {
    throw ApiError.tooMany('AI 请求太频繁，请稍后再试');
  }

  const parsed = await parseJsonLenient(ctx, AI_BODY_MAX);
  const messages = sanitizeMessages(parsed);
  if (messages.length === 0) throw ApiError.bad('缺少对话内容');

  const maxTokens = clampNumber(
    jsOrDefault(jsNumber(objGet(parsed, 'max_tokens')), 1024),
    64,
    2048,
  );
  const temperature = clampNumber(
    jsOrDefault(jsNumber(objGet(parsed, 'temperature')), 0.6),
    0,
    1.5,
  );
  const wantsStream = objGet(parsed, 'stream') === true;

  const payload = {
    model: ctx.cfg.glmModel,
    messages,
    thinking: { type: 'enabled' },
    reasoning_effort: 'low',
    temperature: jsNumberValue(temperature),
    max_tokens: jsNumberValue(maxTokens),
    stream: wantsStream,
  };

  if (wantsStream) return glmStream(ctx, payload);

  const result = await glmCompletion(ctx, payload);
  if (result.error !== undefined) {
    console.warn('AI upstream failed', result.error);
    throw ApiError.badGateway(result.error);
  }
  return ctx.ok(result.value);
}

/* --------------------------------- ASR ---------------------------------- */

async function glmTranscribe(ctx, payload) {
  const started = await glmPostJson(ctx, GLM_ASR_URL, payload, ASR_TIMEOUT_MS, null);
  if (started.error) {
    return { error: started.timedOut ? '转写超时' : '转写服务暂不可用' };
  }
  const { response, timer } = started;
  let read;
  try {
    read = await readCapped(response, ASR_RESPONSE_MAX, timer.state);
  } finally {
    timer.clear();
  }
  if (read.error === 'too_large') return { error: '转写返回格式异常' };
  if (read.error === 'timeout') return { error: '转写超时' };
  if (read.error === 'transport') return { error: '转写服务暂不可用' };
  const parsed = parseJsonBytes(read.bytes);
  if (!response.ok) {
    let message = null;
    if (parsed.ok) {
      const upstream = upstreamMessage(parsed.value);
      if (upstream !== null && upstream !== '') message = upstream;
    }
    return { error: message !== null ? message : `转写服务返回 ${response.status}` };
  }
  if (!parsed.ok) return { error: '转写返回格式异常' };
  const text = objGet(parsed.value, 'text');
  if (typeof text !== 'string') return { error: '转写返回格式异常' };
  return { value: text };
}

async function handleAsr(ctx) {
  if (!ctx.cfg.aiEnabled) throw new ApiError(503, 'AI 服务暂未配置');
  if (await ctx.rate.limited(ctx.ip, 'asr', 80, 60_000)) {
    throw ApiError.tooMany('语音识别太频繁，请稍后再试');
  }

  const parsed = await parseJsonLenient(ctx, ASR_BODY_MAX);
  const audio = objGet(parsed, 'audio');
  if (typeof audio !== 'string') throw ApiError.bad('缺少音频数据');
  if (audio.length < 100) throw ApiError.bad('缺少音频数据');
  if (!isBase64Like(audio)) throw ApiError.bad('音频格式不支持');
  if (audio.length > ASR_AUDIO_MAX) throw ApiError.bad('音频过大');

  const payload = { model: 'glm-asr-2512', file_base64: audio };
  const result = await glmTranscribe(ctx, payload);
  if (result.error !== undefined) {
    console.warn('ASR upstream failed', result.error);
    throw ApiError.badGateway(result.error);
  }
  return ctx.ok({ text: result.value });
}

/* ------------------------------- Weather -------------------------------- */

const weatherCache = new Map();

function weatherCacheGet(key) {
  const entry = weatherCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at < WEATHER_TTL_MS) return entry.data;
  return undefined;
}

function weatherCacheSet(key, data) {
  weatherCache.set(key, { at: Date.now(), data });
  while (weatherCache.size > WEATHER_CACHE_MAX) {
    const oldest = weatherCache.keys().next().value;
    if (oldest === undefined) break;
    weatherCache.delete(oldest);
  }
}

async function fetchUpstreamJson(url, timeoutMs) {
  const timer = startTimer(timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': WEATHER_UA },
        signal: timer.controller.signal,
      });
    } catch {
      return { error: 'transport' };
    }
    if (response.status !== 200) return { error: 'status' };
    let read;
    try {
      read = await readCapped(response, UPSTREAM_BODY_MAX, timer.state);
    } finally {
      timer.clear();
    }
    if (read.error) return { error: read.error };
    const parsed = parseJsonBytes(read.bytes);
    if (!parsed.ok) return { error: 'json' };
    return { value: parsed.value };
  } finally {
    timer.clear();
  }
}

async function handleWeather(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'weather', 30, 60_000)) {
    throw ApiError.tooMany('查询太频繁');
  }

  let lat = queryNumber(ctx.queryOrNull('lat'));
  let lon = queryNumber(ctx.queryOrNull('lon'));
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  ) {
    throw ApiError.bad('坐标无效');
  }
  if (lat === 0) lat = 0;
  if (lon === 0) lon = 0;

  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = weatherCacheGet(key);
  if (cached !== undefined) return ctx.ok(cached);

  const url =
    `${WEATHER_URL}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset' +
    '&hourly=temperature_2m,weather_code,precipitation_probability' +
    '&timezone=Asia%2FShanghai&forecast_days=7&forecast_hours=24';
  const result = await fetchUpstreamJson(url, WEATHER_TIMEOUT_MS);
  if (result.error !== undefined) {
    console.warn('weather upstream failed', result.error);
    throw ApiError.badGateway('天气服务暂不可用');
  }
  weatherCacheSet(key, result.value);
  return ctx.ok(result.value);
}

async function handleGeocode(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'weather', 30, 60_000)) {
    throw ApiError.tooMany('查询太频繁');
  }

  const query = ctx.query('q').trim();
  if (query === '' || query.length > 40) throw ApiError.bad('城市名无效');

  const url = `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=8&language=zh&format=json`;
  const result = await fetchUpstreamJson(url, GEOCODE_TIMEOUT_MS);
  if (result.error !== undefined) {
    console.warn('geocode upstream failed', result.error);
    throw ApiError.badGateway('城市查询暂不可用');
  }
  return ctx.ok(result.value);
}

/* --------------------------------- Play --------------------------------- */

const PLAY_PUNS = [
    "使用技能要说技能",
    "听到爆点拿出盘盘",
    "听到报点丢枪",
    "听到报点蹲下",
    "全程只能使用鬼魅",
    "全程禁止使用跳跃",
    "只能用英语交流",
    "全程禁止使用Q技能",
    "全程禁止使用C技能",
    "全程禁止使用E技能",
    "全程禁止使用技能",
    "不许拆包/下包",
    "不能进入爆能器部署区域",
    "只能刀人",
    "只能使用冲锋枪",
    "只能使用手枪",
    "全程必须开镜",
    "无准星",
    "不能用皮肤",
    "只能用一个弹夹",
    "只能瞄地走路",
    "只能打对面战绩垫底的",
    "全程模仿所选角色语音",
    "说话只能用成语",
    "只能用骇灵和标配",
    "只能用技能",
    "不能发枪/要枪",
    "不许起甲",
    "灵敏度最低",
    "灵敏度拉满",
    "灵敏度减半",
    "灵敏度翻倍",
    "只能用鸟狙和标配",
    "只能跑打",
    "每小局报三次自己的位置给对方",
    "当宝宝，对队内实时第一名提供情绪价值",
    "不/只能静步",
    "只能蹲下走路（半场）",
    "限喷子（半场）",
    "开枪键与跳绑一起（半场）",
    "大冒险（不过分即可）",
    "真心话（不过分即可）",
    "开一枪丢一次枪",
    "开一枪喷漆一次",
    "退弹（只能用每个弹夹最后一发）",
    "小姐（每杀一个人说：老板走好。每次被击杀说：mua+对方id）",
    "殉情（队内第一阵亡，需要跟着一起）",
    "只能前往a包点",
    "只能前往b包点",
    "所有人喊乌萨奇都得喊“到！”（开局把这个规则告知对面）",
    "螃蟹（只能AD移动）",
    "定身（只要有人释放技能定身2s）",
    "士兵（不能后退）",
    "泉水指挥官（不能对枪）",
    "走地鸡（只能选择一突且不能脱离地面和不能高速位移）",
    "唱一首歌",
    "all in（每把都花光所有的钱）",
    "队伍里任何人造成击杀喊“Banana！”",
    "只能跳着走路",
    "游戏限制30帧",
    "喵星人（本局只能喵喵喵～不能不出声）",
    "诗仙（场上人数每减一，读一句诗）",
    "纯净对局（以字为单位，每说一个脏字，局内上下蹲十个）",
    "残局高手（只在仅剩一人时可以使用枪械道具）",
    "哑巴甜双（有路人的情况下，选一位路人与其哑巴甜双互动，不打字不说话，只给枪贴图、蹲下、摇头、点头等）",
    "甜双（选一位在场的同性朋友甜双一把，可由对方选择甜双称呼）",
    "夹子音（用夹子音说一整局话）",
    "人皇双（选一个人皇双一把）",
    "不吸二手烟（只能选择烟位且只能给脚下的烟）",
    "咩啊咩啊（这局只能用粤语交流）",
    "鸡同鸭讲（这局只能用方言交流）",
    "面壁思过（杀一个人要面对墙站 2 秒）",
    "画地为牢（杀一个人原地转 2 圈）",
    "胡言乱语（必须回答所有人的问题，但回答内容不能与问题相关）",
    "白痴（别人与你说话不能回应，但不可全程闭麦）",
    "痴呆（每句话结尾都要加上“阿巴阿巴”）",
    "歌手（所有沟通内容必须以歌唱的形式唱出）",
    "妃子（随机选择一人为皇上，你扮演妃子，必须以臣妾自称）",
    "武器盲盒（本局只能使用捡到的枪械）",
    "反向报点（例如：敌人在A你需要报B）",
    "幸运之子（免受惩罚）",
    "Double（再抽两个惩罚）",
    "翻译官（指定一人本局只能喵喵喵，你要翻译他的每句话）",
    "π（本局结束战绩只能是「3/1/4或3/14/n或31/4/n」）",
    "贴贴（本局结束之前与任意一人贴贴5秒以上）",
    "复读机（所有人讲话你都要复述一遍，包括文字）",
    "老鼠（只能偷背身）",
    "快抢（必须第一个锁定英雄，否则再抽两个；开局再抽自认倒霉）",
    "自恋狂（本局必须一直夸自己）",
    "擂主（本局MVP守擂成功，否则Double；队友MVP免下局惩罚，路人MVP全员Double）",
    "无声游戏（关闭游戏声音，保留语音）",
    "赌徒（预测每回合胜负，错误则下回合你的资金由队友支配）",
    "超级赌徒（防守方预测对方打A/B/C，以下包为准，每错一次下局惩罚+1，太多可以分期）",
    "乱赌（预测自己本局ACS，误差超过正负30则Double）",
    "主仆（指定一人与其绑定主仆关系，你为仆人）",
    "鸭王（每句话都得押韵）",
    "行勿语（说话时角色不得有任何操作，包括移动、开枪、技能）",
    "敌我不分（关闭人物高光轮廓以及弹道显示）",
    "错位（技能按键分别改为O、P、K、L）",
    "反向（上半场W与S互换，下半场A与D互换）"
  ];

function publicJson(ctx, status, value) {
  const headers = new Headers();
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-allow-methods', 'GET,POST,OPTIONS');
  headers.set('access-control-allow-headers', 'Content-Type,X-Trash-Token');
  headers.set('access-control-max-age', '86400');
  return new Response(JSON.stringify(value), { status, headers });
}

function playOptions() {
  const headers = new Headers();
  headers.set('content-type', 'text/plain; charset=utf-8');
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-allow-methods', 'GET,POST,OPTIONS');
  headers.set('access-control-allow-headers', 'Content-Type,X-Trash-Token');
  headers.set('access-control-max-age', '86400');
  headers.set('cache-control', 'no-store');
  return new Response(null, { status: 204, headers });
}

function validDeviceId(text) {
  const len = text.length;
  if (len < 12 || len > 40) return false;
  for (const ch of text) {
    if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'))) return false;
  }
  return true;
}

function validGuestName(text) {
  if (text.length > 12) return false;
  if (!text.startsWith('游客·')) return false;
  const rest = text.slice(3);
  if (rest.length < 2 || rest.length > 5) return false;
  for (const ch of rest) {
    const code = ch.codePointAt(0);
    if (code < 0x4e00 || code > 0x9fa5) return false;
  }
  return true;
}

function playKeyOf(me, device) {
  if (me !== null && me !== undefined) return `u:${me}`;
  const guest = (device === null || device === undefined ? '' : device).trim();
  if (validDeviceId(guest)) return `g:${guest}`;
  return null;
}

function copyField(from, name, to) {
  if (isObj(from) && Object.prototype.hasOwnProperty.call(from, name)) {
    to[name] = from[name];
  }
}

function recordKey(record) {
  return isObj(record) && typeof record.key === 'string' ? record.key : null;
}

function playListPayload(doc, key) {
  const now = Date.now();
  const recordsOut = [];
  const mineOut = [];
  const records = objGet(doc, 'records');

  if (Array.isArray(records)) {
    const start = Math.max(0, records.length - 40);
    for (let i = records.length - 1; i >= start; i -= 1) {
      const record = records[i];
      const item = {};
      copyField(record, 't', item);
      copyField(record, 'name', item);
      copyField(record, 'ts', item);
      const you = key !== null && key !== undefined && recordKey(record) === key;
      item.you = you;
      recordsOut.push(item);
    }

    if (key !== null && key !== undefined) {
      const filtered = records.filter((record) => recordKey(record) === key);
      const fstart = Math.max(0, filtered.length - 40);
      for (let i = filtered.length - 1; i >= fstart; i -= 1) {
        const record = filtered[i];
        const item = {};
        copyField(record, 't', item);
        copyField(record, 'name', item);
        copyField(record, 'ts', item);
        mineOut.push(item);
      }
    }
  }

  let cd = 0;
  if (key !== null && key !== undefined) {
    const cooldowns = objGet(doc, 'cooldowns');
    const raw = isObj(cooldowns) && Object.prototype.hasOwnProperty.call(cooldowns, key)
      ? cooldowns[key]
      : undefined;
    const cooldown = raw === undefined ? 0 : jsParseInt(raw);
    cd = Math.max(0, cooldown - now);
  }

  return { ok: true, cd, records: recordsOut, mine: mineOut };
}

function ensurePlayDoc(current) {
  let doc = current;
  if (!isObj(doc)) doc = { records: [], cooldowns: {}, history: {} };
  if (!Array.isArray(doc.records)) doc.records = [];
  if (!isObj(doc.cooldowns)) doc.cooldowns = {};
  if (!isObj(doc.history)) doc.history = {};
  return doc;
}

function playPickText(doc, key, now) {
  const cutoff = now - PLAY_REPEAT_WINDOW_MS;
  const historyRaw = objGet(objGet(doc, 'history'), key);
  const history = [];
  if (Array.isArray(historyRaw)) {
    for (const row of historyRaw) {
      if (!isObj(row)) continue;
      if (typeof row.t !== 'string') continue;
      if (typeof row.ts !== 'number' || !Number.isInteger(row.ts)) continue;
      if (row.ts >= cutoff) history.push([row.t, row.ts]);
    }
  }

  const seen = new Set(history.map((pair) => pair[0]));
  const fresh = PLAY_PUNS.filter((text) => !seen.has(text));

  let text;
  if (fresh.length > 0) {
    text = fresh[Math.floor(Math.random() * fresh.length)];
  } else {
    const lastSeen = new Map();
    for (const [entry, ts] of history) {
      const previous = lastSeen.get(entry);
      if (previous === undefined || ts > previous) lastSeen.set(entry, ts);
    }
    const pool = [...PLAY_PUNS];
    pool.sort((a, b) => {
      const left = lastSeen.has(a) ? lastSeen.get(a) : 0;
      const right = lastSeen.has(b) ? lastSeen.get(b) : 0;
      return left - right;
    });
    text = pool.length > 0 ? pool[0] : '';
  }

  history.push([text, now]);
  if (history.length > PLAY_PUNS.length) {
    history.splice(0, history.length - PLAY_PUNS.length);
  }
  const rows = history.map(([t, ts]) => ({ t, ts }));
  const historyObj = objGet(doc, 'history');
  if (isObj(historyObj)) historyObj[key] = rows;
  return text;
}

function playPruneHistory(doc, now) {
  const history = objGet(doc, 'history');
  if (!isObj(history)) return;
  const cutoff = now - PLAY_REPEAT_WINDOW_MS;
  for (const key of Object.keys(history)) {
    const rows = history[key];
    let keep = false;
    if (Array.isArray(rows)) {
      const kept = rows.filter(
        (row) =>
          isObj(row) &&
          typeof row.t === 'string' &&
          typeof row.ts === 'number' &&
          Number.isInteger(row.ts) &&
          row.ts >= cutoff,
      );
      history[key] = kept;
      keep = kept.length > 0;
    }
    if (!keep) delete history[key];
  }
}

async function handlePlayPuns(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'play-puns', 60, 60_000)) {
    return publicJson(ctx, 429, { err: '查询太频繁' });
  }
  return publicJson(ctx, 200, { ok: true, puns: PLAY_PUNS });
}

async function handlePlayList(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'play', 60, 60_000)) {
    return publicJson(ctx, 429, { err: '查询太频繁' });
  }
  const me = ctx.auth ? ctx.auth.name : null;
  const key = playKeyOf(me, ctx.queryOrNull('deviceId'));
  const doc = await ctx.data.get('play');
  return publicJson(ctx, 200, playListPayload(doc, key));
}

async function handlePlayDraw(ctx) {
  if (await ctx.rate.limited(ctx.ip, 'playdraw', 40, 60_000)) {
    return publicJson(ctx, 429, { err: '操作太频繁' });
  }

  const body = await readJsonOrEmpty(ctx, 16 * 1024);
  const meName = ctx.auth ? ctx.auth.name : null;
  const device = jsText(objGet(body, 'deviceId'));
  const key = playKeyOf(meName, device.trim());
  if (key === null) return publicJson(ctx, 400, { err: '缺少身份标识' });

  const now = Date.now();
  const doc = await ctx.data.get('play');
  const cooldownRaw = objGet(objGet(doc, 'cooldowns'), key);
  const cooldown = cooldownRaw === undefined ? 0 : jsParseInt(cooldownRaw);
  const left = Math.max(0, cooldown - now);
  if (left > 0) {
    const payload = playListPayload(doc, key);
    payload.err = '冷却中，稍后再抽';
    return publicJson(ctx, 429, payload);
  }

  const guest = jsText(objGet(body, 'name'));
  let who;
  if (meName !== null) {
    who = meName;
  } else {
    const candidate = guest.trim();
    who = validGuestName(candidate) ? candidate : '游客';
  }

  let chosen = '';
  const updated = await ctx.data.update('play', (current) => {
    const doc2 = ensurePlayDoc(current);
    const picked = playPickText(doc2, key, now);
    if (Array.isArray(doc2.records)) {
      doc2.records.push({ key, name: who, t: picked, ts: now });
      if (doc2.records.length > PLAY_KEEP) {
        doc2.records.splice(0, doc2.records.length - PLAY_KEEP);
      }
    }
    if (isObj(doc2.cooldowns)) {
      doc2.cooldowns[key] = now + PLAY_CD_MS;
      const cutoff = now - 86_400_000;
      for (const entry of Object.keys(doc2.cooldowns)) {
        if (jsParseInt(doc2.cooldowns[entry]) < cutoff) delete doc2.cooldowns[entry];
      }
    }
    playPruneHistory(doc2, now);
    chosen = picked;
    return doc2;
  });

  const payload = playListPayload(updated, key);
  payload.t = chosen;
  payload.ts = now;
  return publicJson(ctx, 200, payload);
}

/* --------------------------------- Routes -------------------------------- */

export default [
  { method: 'POST', path: '/api/ai', handler: handleAi },
  { method: 'POST', path: '/api/asr', handler: handleAsr },
  { method: 'GET', path: '/api/weather', handler: handleWeather },
  { method: 'GET', path: '/api/weather/geocode', handler: handleGeocode },
  { method: 'GET', path: '/api/play', handler: handlePlayList },
  { method: 'POST', path: '/api/play', handler: handlePlayDraw },
  { method: 'OPTIONS', path: '/api/play', handler: async () => playOptions() },
  { method: 'GET', path: '/api/play/puns', handler: handlePlayPuns },
  { method: 'OPTIONS', path: '/api/play/puns', handler: async () => playOptions() },
];
