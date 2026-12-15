// citro-obs: public read-only object domain backed by R2 (`lume-files`), plus
// token-guarded admin endpoints for release uploads and maintenance.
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

function contentTypeFor(key, stored) {
  if (stored && stored !== 'application/octet-stream' && stored !== 'binary/octet-stream') return stored;
  const dot = key.lastIndexOf('.');
  const ext = dot >= 0 ? key.slice(dot).toLowerCase() : '';
  return EXT_TYPES[ext] || stored || 'application/octet-stream';
}

function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,HEAD,OPTIONS',
    'access-control-allow-headers': 'Range,If-None-Match',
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

async function handleAdmin(request, env, url) {
  if (!adminAuthorized(request, env)) return json({ error: 'forbidden' }, 403);
  const action = url.pathname.replace(/^\/__admin\//, '');
  const key = url.searchParams.get('key') || '';
  const p = request.method;

  if (action === 'object' && p === 'PUT') {
    if (!key) return json({ error: 'key required' }, 400);
    const ct = url.searchParams.get('type') || request.headers.get('content-type') || contentTypeFor(key, '');
    const obj = await env.FILES.put(key, request.body, { httpMetadata: { contentType: ct } });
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

async function handlePublic(request, env, url) {
  const p = request.method;
  if (p === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...corsHeaders(), 'access-control-max-age': '86400' } });
  }
  if (p !== 'GET' && p !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD, OPTIONS' } });
  }
  const key = decodeKey(url.pathname);
  if (!key || key.endsWith('/')) return new Response('Not Found', { status: 404, headers: corsHeaders() });
  const head = await env.FILES.head(key);
  if (!head) return new Response('Not Found', { status: 404, headers: { ...corsHeaders(), 'cache-control': 'no-store' } });
  const ct = contentTypeFor(key, head.httpMetadata?.contentType || '');
  const baseHeaders = {
    'content-type': ct,
    etag: head.etag,
    'last-modified': head.uploaded ? head.uploaded.toUTCString() : new Date().toUTCString(),
    'cache-control': 'public, max-age=600',
    'accept-ranges': 'bytes',
    ...corsHeaders(),
  };
  if (p === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...baseHeaders, 'content-length': String(head.size) } });
  }
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch && (ifNoneMatch === head.etag || ifNoneMatch === `"${head.etag}"`)) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const range = parseRange(rangeHeader, head.size);
    if (!range || range.invalid) {
      return new Response(null, { status: 416, headers: { ...baseHeaders, 'content-range': `bytes */${head.size}` } });
    }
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
  return new Response(obj.body, { status: 200, headers: { ...baseHeaders, 'content-length': String(head.size) } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/__admin/')) return handleAdmin(request, env, url);
    return handlePublic(request, env, url);
  },
};
