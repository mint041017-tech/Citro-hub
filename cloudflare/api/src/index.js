// Worker entry: HTTP plumbing, CORS, auth resolution and route dispatch.

import {
  ApiError,
  BODY_LIMIT,
  allowedOrigin,
  applyCors,
  clientIp,
  dayStr,
  errorResponse,
  json,
  ok,
  optionsResponse,
  plain,
  withCookie,
  withCors,
} from './core.js';
import { Router, invalidIdPath } from './router.js';
import { DocStore, RateLimiter } from './store.js';
import { getConfig } from './config.js';
import {
  clearedCookie,
  resolveSession,
  sessionCookie,
  tokenFromHeaders,
} from './auth.js';
import { serveImage, serveVoice } from './upload.js';
import routeModules from './routes.js';

const decoder = new TextDecoder('utf-8');

function buildRouter() {
  const router = new Router();
  const routes = typeof routeModules === 'function' ? routeModules() : routeModules;
  for (const route of routes || []) {
    router.add(route.method, route.path, route.handler);
  }
  router.add('GET', '/', statusHandler);
  router.add('GET', '/api/img/:kind/:file', imageHandler);
  router.add('GET', '/api/voice/:file', voiceHandler);
  return router;
}

const router = buildRouter();

async function statusHandler(ctx) {
  const [postsDoc, usersDoc] = await Promise.all([ctx.data.get('posts'), ctx.data.get('users')]);
  const posts = Array.isArray(postsDoc) ? postsDoc.length : 0;
  const users = usersDoc && Array.isArray(usersDoc.users) ? usersDoc.users.length : 0;
  return ok({
    ok: true,
    name: 'chimu-api',
    date: dayStr(),
    posts,
    users,
  });
}

async function imageHandler(ctx) {
  const kind = ctx.params.kind;
  const dir = kind === 'avatars' ? 'avatars' : kind === 'posts' ? 'postimgs' : kind === 'cook' ? 'cookimgs' : null;
  if (!dir) return new Response(new TextEncoder().encode('nope'), { status: 404 });
  return serveImage(ctx, dir, ctx.params.file);
}

async function voiceHandler(ctx) {
  return serveVoice(ctx, 'voices', ctx.params.file);
}

function makeContext(request, env, internalPath) {
  const url = new URL(request.url);
  const headers = request.headers;
  const method = request.method.toUpperCase();
  // One D1 session per request: reads follow the primary write and can be
  // served by a read replica when D1 read replication is enabled. Sequential
  // consistency within the session keeps read-modify-write doc updates safe.
  const db = env.DB && typeof env.DB.withSession === 'function' ? env.DB.withSession() : env.DB;
  const ctx = {
    request,
    env,
    cfg: getConfig(env),
    data: new DocStore(db),
    headers,
    url,
    method,
    path: internalPath,
    ip: clientIp(headers),
    rate: new RateLimiter(env, db),
    auth: null,
    params: {},
    query: (key) => {
      const value = url.searchParams.get(key);
      return value === null ? '' : value;
    },
    queryOrNull: (key) => url.searchParams.get(key),
  };
  let bodyBytesCache = null;
  ctx.bodyBytes = async () => {
    if (bodyBytesCache === null) {
      const buf = await request.arrayBuffer();
      if (buf.byteLength > BODY_LIMIT) throw ApiError.tooLarge('内容太大了');
      bodyBytesCache = new Uint8Array(buf);
    }
    return bodyBytesCache;
  };
  ctx.jsonBody = async (max, tooLarge, badJson) => {
    const bytes = await ctx.bodyBytes();
    if (bytes.length > max) throw ApiError.tooLarge(tooLarge);
    if (bytes.length === 0) return null;
    try {
      return JSON.parse(decoder.decode(bytes));
    } catch {
      throw ApiError.bad(badJson);
    }
  };
  ctx.jsonOrEmpty = async (max) => {
    const bytes = await ctx.bodyBytes();
    if (bytes.length > max) throw ApiError.tooLarge('内容太大了');
    if (bytes.length === 0) return {};
    try {
      return JSON.parse(decoder.decode(bytes));
    } catch {
      return {};
    }
  };
  ctx.ok = ok;
  ctx.json = json;
  ctx.plain = plain;
  ctx.requireAuth = () => {
    if (!ctx.auth) throw ApiError.unauthorized('请先登录后再操作');
    return ctx.auth;
  };
  ctx.withCookie = (response, token) => withCookie(response, sessionCookie(headers, token));
  ctx.withClearedCookie = (response) => withCookie(response, clearedCookie(headers));
  return ctx;
}

async function handle(request, env, executionCtx) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const rawPath = url.pathname;
  let internalPath = rawPath;
  if (rawPath === '/trashapi' || rawPath.startsWith('/trashapi/')) {
    internalPath = rawPath.slice('/trashapi'.length) || '/';
  }
  const origin = request.headers.get('origin');
  const reflected = allowedOrigin(origin);
  const assetRequest =
    (method === 'GET' || method === 'HEAD') &&
    (internalPath.startsWith('/api/img/') || internalPath.startsWith('/api/voice/'));

  if (method === 'OPTIONS') {
    return optionsResponse(reflected);
  }
  if (!assetRequest && invalidIdPath(internalPath)) {
    return withCors(plain('Not Found', 404), reflected);
  }

  const ctx = makeContext(request, env, internalPath);
  if (executionCtx && typeof executionCtx.waitUntil === 'function') {
    ctx.waitUntil = (promise) => executionCtx.waitUntil(promise);
  } else {
    ctx.waitUntil = () => {};
  }
  try {
    const token = tokenFromHeaders(request.headers);
    if (token) {
      const session = await resolveSession(ctx, token);
      if (session) ctx.auth = session;
    }
    const matched = router.match(method, internalPath);
    if (!matched) {
      return assetRequest
        ? new Response(new TextEncoder().encode('nope'), { status: 404 })
        : withCors(plain('Not Found', 404), reflected);
    }
    ctx.params = matched.params;
    let response = await matched.handler(ctx);
    if (method === 'HEAD') {
      response = new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    if (!assetRequest) response = withCors(response, reflected);
    return response;
  } catch (err) {
    let response = errorResponse(err);
    if (!assetRequest) response = withCors(response, reflected);
    return response;
  }
}

export default {
  async fetch(request, env, executionCtx) {
    return handle(request, env, executionCtx);
  },

  async scheduled(event, env, ctx) {
    void event;
    const data = new DocStore(env.DB);
    const now = Date.now();
    ctx.waitUntil((async () => {
      // prune_sessions: drop expired tokens.
      try {
        await data.update('sessions', (doc) => {
          if (doc && typeof doc === 'object' && doc.tokens && typeof doc.tokens === 'object') {
            for (const key of Object.keys(doc.tokens)) {
              const session = doc.tokens[key];
              const exp = session && typeof session === 'object' ? Number(session.exp || 0) : 0;
              if (!(exp >= now)) delete doc.tokens[key];
            }
          }
          return doc;
        });
      } catch (err) {
        console.warn('session prune failed', err && err.message ? err.message : err);
      }
      // prune_cook_images: delete orphaned cook images older than 7 days.
      try {
        const cook = await data.get('cook');
        const referenced = new Set();
        const fileName = (value) => {
          if (typeof value !== 'string') return null;
          const name = value.split('/').pop();
          return name && !name.includes('..') ? name : null;
        };
        if (cook && Array.isArray(cook.recipes)) {
          for (const recipe of cook.recipes) {
            if (!recipe || typeof recipe !== 'object') continue;
            const cover = fileName(recipe.cover);
            if (cover) referenced.add(cover);
            if (Array.isArray(recipe.steps)) {
              for (const step of recipe.steps) {
                const img = fileName(step && step.img);
                if (img) referenced.add(img);
              }
            }
          }
        }
        const cutoff = now - 7 * 86400000;
        let cursor;
        do {
          const list = await env.FILES.list({ prefix: 'uploads/cookimgs/', cursor, limit: 1000 });
          for (const obj of list.objects || []) {
            const name = obj.key.split('/').pop();
            if (referenced.has(name)) continue;
            const uploaded = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
            if (uploaded > 0 && uploaded < cutoff) await env.FILES.delete(obj.key);
          }
          cursor = list.truncated ? list.cursor : undefined;
        } while (cursor);
      } catch (err) {
        console.warn('cook image prune failed', err && err.message ? err.message : err);
      }
      // Bound the D1 sliding-window limiter table.
      try {
        await env.DB.prepare('DELETE FROM rate_hits WHERE at <= ?').bind(now - 3600000).run();
      } catch (err) {
        console.warn('rate hits prune failed', err && err.message ? err.message : err);
      }
    })());
  },
};
