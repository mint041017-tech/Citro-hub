// citro-obs: public read-only object domain backed by R2 (`lume-files`), plus
// token-guarded admin endpoints for release uploads and maintenance.
// Public reads use the Workers Cache API for small objects (full body cached,
// range slices served from the cached body) and stream large objects from R2.
const EXT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
  '.ipa': 'application/octet-stream',
  '.exe': 'application/octet-stream',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

// Immutable-ish static assets get a long browser/edge lifetime. Everything
// that can change under a fixed name (manifests, APKs, EXEs) gets a short one.
const IMMUTABLE_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.wav', '.ogg', '.m4a', '.wasm', '.frag', '.shadersbundle', '.iplr', '.css',
]);
const BINARY_EXT = new Set([
  '.apk', '.ipa', '.exe', '.msi', '.dmg', '.zip', '.rar', '.7z', '.pdf', '.mp4', '.webm',
]);
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
// Range requests for larger objects stream just the requested bytes instead of
// pulling (and caching) the whole object first.
const RANGE_CACHE_FILL_LIMIT = 16 * 1024 * 1024;
const CACHE_ORIGIN = 'https://obs.citro.cn';

function contentTypeFor(key, stored) {
  if (stored && stored !== 'application/octet-stream' && stored !== 'binary/octet-stream') return stored;
  const dot = key.lastIndexOf('.');
  const ext = dot >= 0 ? key.slice(dot).toLowerCase() : '';
  return EXT_TYPES[ext] || stored || 'application/octet-stream';
}

function cacheControlFor(key) {
  const lower = String(key).toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  if (ext === '.json') return 'public, max-age=60';
  if (lower.startsWith('uploads/')) return 'public, max-age=604800';
  if (IMMUTABLE_EXT.has(ext)) return 'public, max-age=2592000, immutable';
  if (BINARY_EXT.has(ext)) return 'public, max-age=604800';
  return 'public, max-age=3600';
}

function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,HEAD,OPTIONS',
    'access-control-allow-headers': 'Range,If-None-Match,If-Modified-Since',
    'access-control-expose-headers': 'Content-Length,Content-Range,Accept-Ranges,ETag,Last-Modified',
    'access-control-max-age': '86400',
  };
}

function decodeKey(pathname) {
  const raw = pathname.startsWith('/') ? pathname.slice(1) : pathname;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function encodeKey(key) {
  return key
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function cacheKeyFor(key) {
  return new Request(`${CACHE_ORIGIN}/${encodeKey(key)}`, { method: 'GET' });
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeEtag(value) {
  return String(value || '').trim().replace(/^W\//, '').replace(/^"|"$/g, '');
}

function etagMatches(header, etag) {
  if (!header) return false;
  const raw = header.trim();
  if (raw === '*') return true;
  const want = normalizeEtag(etag);
  return raw.split(',').some((part) => normalizeEtag(part) === want);
}

function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return { invalid: true };
  const [, a, b] = m;
  if (a === '' && b === '') return { invalid: true };
  if (a === '') {
    const suffix = Number(b);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }
  const start = Number(a);
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return { invalid: true };
  return { start, end };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function adminAuthorized(request, env) {
  const token = request.headers.get('x-admin-token') || '';
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const want = env.ADMIN_TOKEN || '';
  if (!want) return false;
  const got = token || bearer;
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i += 1) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

async function purgeCached(key) {
  try {
    await caches.default.delete(cacheKeyFor(key));
  } catch {
    /* cache purge is best effort */
  }
}

async function handleAdmin(request, env, url) {
  if (!adminAuthorized(request, env)) return json({ error: 'forbidden' }, 403);
  const action = url.pathname.replace(/^\/__admin\//, '');
  const key = url.searchParams.get('key') || '';
  const p = request.method;

  if (action === 'object' && p === 'PUT') {
    if (!key) return json({ error: 'key required' }, 400);
    const ct = url.searchParams.get('type') || request.headers.get('content-type') || contentTypeFor(key, '');
    const obj = await env.FILES.put(key, request.body, { httpMetadata: { contentType: ct } });
    await purgeCached(key);
    return json({ ok: true, key, size: obj.size, etag: obj.etag });
  }
  if (action === 'object' && p === 'HEAD') {
    if (!key) return json({ error: 'key required' }, 400);
    const obj = await env.FILES.head(key);
    if (!obj) return new Response(null, { status: 404 });
    return new Response(null, {
      status: 200,
      headers: {
        'content-length': String(obj.size),
        'x-object-size': String(obj.size),
        etag: obj.etag,
        'content-type': contentTypeFor(key, obj.httpMetadata?.contentType || ''),
      },
    });
  }
  if (action === 'object' && p === 'DELETE') {
    if (!key) return json({ error: 'key required' }, 400);
    await env.FILES.delete(key);
    await purgeCached(key);
    return json({ ok: true });
  }
  if (action === 'list' && p === 'GET') {
    const prefix = url.searchParams.get('prefix') || '';
    const cursor = url.searchParams.get('cursor') || undefined;
    const listed = await env.FILES.list({ prefix, cursor, limit: 1000 });
    return json({
      keys: listed.objects.map((o) => ({ key: o.key, size: o.size, etag: o.etag })),
      truncated: listed.truncated,
      cursor: listed.truncated ? listed.cursor : null,
    });
  }
  if (action === 'multipart/create' && p === 'POST') {
    if (!key) return json({ error: 'key required' }, 400);
    const ct = url.searchParams.get('type') || contentTypeFor(key, '');
    const mpu = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: ct } });
    return json({ key, uploadId: mpu.uploadId });
  }
  if (action === 'multipart/part' && p === 'PUT') {
    const uploadId = url.searchParams.get('uploadId') || '';
    const partNumber = Number(url.searchParams.get('partNumber'));
    if (!key || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      return json({ error: 'bad params' }, 400);
    }
    const mpu = env.FILES.resumeMultipartUpload(key, uploadId);
    const part = await mpu.uploadPart(partNumber, request.body);
    return json({ partNumber: part.partNumber, etag: part.etag });
  }
  if (action === 'multipart/complete' && p === 'POST') {
    const uploadId = url.searchParams.get('uploadId') || '';
    if (!key || !uploadId) return json({ error: 'bad params' }, 400);
    let parts;
    try {
      parts = await request.json();
    } catch {
      return json({ error: 'bad json' }, 400);
    }
    if (!Array.isArray(parts)) return json({ error: 'parts required' }, 400);
    const mpu = env.FILES.resumeMultipartUpload(key, uploadId);
    const obj = await mpu.complete(parts.map((x) => ({ partNumber: x.partNumber, etag: x.etag })));
    await purgeCached(key);
    return json({ ok: true, key, size: obj.size, etag: obj.etag });
  }
  if (action === 'multipart/abort' && p === 'DELETE') {
    const uploadId = url.searchParams.get('uploadId') || '';
    if (!key || !uploadId) return json({ error: 'bad params' }, 400);
    const mpu = env.FILES.resumeMultipartUpload(key, uploadId);
    await mpu.abort();
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

// S3 ListBucketResult XML for the legacy updaters that enumerate releases via
// `?prefix=APK/` when update.json cannot be read.
async function handleListing(env, url) {
  const prefix = url.searchParams.get('prefix') || '';
  const maxKeys = Math.min(Math.max(Number(url.searchParams.get('max-keys')) || 1000, 1), 1000);
  const listed = await env.FILES.list({ prefix, limit: 1000 });
  const objects = (listed.objects || []).slice(0, maxKeys);
  const truncated = Boolean(listed.truncated) || objects.length < (listed.objects || []).length;
  const body = objects
    .map((o) => {
      const uploaded = o.uploaded instanceof Date ? o.uploaded : new Date(o.uploaded || 0);
      return `<Contents><Key>${escapeXml(o.key)}</Key><LastModified>${uploaded.toISOString()}</LastModified><ETag>&quot;${escapeXml(o.etag || '')}&quot;</ETag><Size>${Number(o.size) || 0}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
    })
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>citro</Name><Prefix>${escapeXml(prefix)}</Prefix><MaxKeys>${maxKeys}</MaxKeys><IsTruncated>${truncated ? 'true' : 'false'}</IsTruncated>${body}</ListBucketResult>`;
  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store', ...corsHeaders() },
  });
}

async function handlePublic(request, env, url, ctx) {
  const p = request.method;
  if (p === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...corsHeaders(), 'access-control-max-age': '86400' } });
  }
  if (p !== 'GET' && p !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD, OPTIONS', ...corsHeaders() } });
  }
  // Root listing (with any query) serves S3-style XML for legacy update fallback.
  if (url.pathname === '/' || url.pathname === '') {
    if (p === 'HEAD') return new Response(null, { status: 200, headers: corsHeaders() });
    return handleListing(env, url);
  }
  const key = decodeKey(url.pathname);
  if (!key || key.endsWith('/')) return new Response('Not Found', { status: 404, headers: corsHeaders() });
  const head = await env.FILES.head(key);
  if (!head) return new Response('Not Found', { status: 404, headers: { ...corsHeaders(), 'cache-control': 'no-store' } });

  const etag = head.httpEtag || `"${head.etag}"`;
  const baseHeaders = {
    'content-type': contentTypeFor(key, head.httpMetadata?.contentType || ''),
    etag,
    'last-modified': head.uploaded ? new Date(head.uploaded).toUTCString() : new Date().toUTCString(),
    'cache-control': cacheControlFor(key),
    'accept-ranges': 'bytes',
    ...corsHeaders(),
  };
  if (p === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...baseHeaders, 'content-length': String(head.size) } });
  }
  if (etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  let range = null;
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    range = parseRange(rangeHeader, head.size);
    if (!range || range.invalid) {
      return new Response(null, { status: 416, headers: { ...baseHeaders, 'content-range': `bytes */${head.size}` } });
    }
  }

  const cache = caches.default;
  const cacheKey = cacheKeyFor(key);
  let full = null;

  try {
    const cached = await cache.match(cacheKey);
    if (cached) full = await cached.arrayBuffer();
  } catch (err) {
    console.warn('cache match failed', err && err.message ? err.message : err);
  }
  if (!full && head.size <= MAX_CACHE_BYTES && (!range || head.size <= RANGE_CACHE_FILL_LIMIT)) {
    const obj = await env.FILES.get(key);
    if (!obj) return new Response('Not Found', { status: 404, headers: { ...corsHeaders(), 'cache-control': 'no-store' } });
    full = await obj.arrayBuffer();
    const fullHeaders = {
      ...baseHeaders,
      'content-length': String(full.byteLength),
    };
    try {
      const toCache = new Response(full, { status: 200, headers: fullHeaders });
      const putting = cache.put(cacheKey, toCache);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(putting);
      else await putting;
    } catch (err) {
      console.warn('cache put failed', err && err.message ? err.message : err);
    }
  }

  if (full) {
    if (range) {
      const slice = full.slice(range.start, range.end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          ...baseHeaders,
          'content-length': String(slice.byteLength),
          'content-range': `bytes ${range.start}-${range.end}/${head.size}`,
        },
      });
    }
    return new Response(full, {
      status: 200,
      headers: { ...baseHeaders, 'content-length': String(full.byteLength) },
    });
  }

  // Large object (> MAX_CACHE_BYTES): stream from R2, honouring Range.
  if (range) {
    const length = range.end - range.start + 1;
    const obj = await env.FILES.get(key, { range: { offset: range.start, length } });
    if (!obj) return new Response('Not Found', { status: 404, headers: corsHeaders() });
    return new Response(obj.body, {
      status: 206,
      headers: {
        ...baseHeaders,
        'content-length': String(length),
        'content-range': `bytes ${range.start}-${range.end}/${head.size}`,
      },
    });
  }
  const obj = await env.FILES.get(key);
  if (!obj) return new Response('Not Found', { status: 404, headers: corsHeaders() });
  return new Response(obj.body, {
    status: 200,
    headers: { ...baseHeaders, 'content-length': String(head.size) },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/__admin/')) return handleAdmin(request, env, url);
    return handlePublic(request, env, url, ctx);
  },
};
