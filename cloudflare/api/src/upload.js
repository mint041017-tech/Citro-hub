// Upload parsing and asset serving (R2-backed replacement for upload.rs).

import { newId, plain404 } from './core.js';

const IMMUTABLE = 'public, max-age=31536000, immutable';

export const URL_KIND_DIRS = {
  avatars: 'avatars',
  posts: 'postimgs',
  cook: 'cookimgs',
  voice: 'voices',
};

export function imageName() {
  return `${newId()}.jpg`;
}

export function voiceName(ext) {
  return `${newId()}.${ext}`;
}

// Rust `sniff_image`: requires at least 12 bytes.
export function sniffImage(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function voiceMime(ext) {
  switch (ext) {
    case 'webm':
      return 'audio/webm';
    case 'mp4':
    case 'm4a':
      return 'audio/mp4';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'mpeg':
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    default:
      return null;
  }
}

function decodeBase64Payload(payload) {
  const cleaned = payload.replace(/\s+/g, '');
  try {
    const binary = atob(cleaned);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// Decode `data:image/(jpeg|jpg|png|webp);base64,...`; returns bytes or null.
export function parseImageDataUrl(input) {
  if (typeof input !== 'string' || !input.startsWith('data:image/')) return null;
  const rest = input.slice('data:image/'.length);
  const comma = rest.indexOf(',');
  if (comma < 0) return null;
  const meta = rest.slice(0, comma).toLowerCase();
  const payload = rest.slice(comma + 1);
  if (
    !meta.startsWith('jpeg;base64') &&
    !meta.startsWith('jpg;base64') &&
    !meta.startsWith('png;base64') &&
    !meta.startsWith('webp;base64')
  ) {
    return null;
  }
  const bytes = decodeBase64Payload(payload);
  if (!bytes || bytes.length < 64) return null;
  if (!sniffImage(bytes)) return null;
  return bytes;
}

// Decode `data:audio/...;base64,...`; returns { bytes, ext } or null.
export function parseAudioDataUrl(input) {
  if (typeof input !== 'string' || !input.startsWith('data:audio/')) return null;
  const rest = input.slice('data:audio/'.length);
  const comma = rest.indexOf(',');
  if (comma < 0) return null;
  const meta = rest.slice(0, comma);
  if (!meta.toLowerCase().endsWith(';base64')) return null;
  let subtype = (meta.split(';')[0] || '').trim().toLowerCase();
  if (subtype === 'x-m4a') subtype = 'm4a';
  if (!voiceMime(subtype)) return null;
  const bytes = decodeBase64Payload(rest.slice(comma + 1));
  if (!bytes || bytes.length < 64) return null;
  return { bytes, ext: subtype };
}

export async function putUpload(ctx, dir, name, bytes) {
  await ctx.env.FILES.put(`uploads/${dir}/${name}`, bytes);
}

export async function deleteUpload(ctx, dir, name) {
  try {
    await ctx.env.FILES.delete(`uploads/${dir}/${name}`);
  } catch (err) {
    console.error('upload delete failed', dir, name, err && err.message);
  }
}

// items: [{ dir, name, bytes }]; rolls back already-written objects on failure.
export async function writeUploads(ctx, items) {
  const written = [];
  for (const item of items) {
    try {
      await putUpload(ctx, item.dir, item.name, item.bytes);
      written.push(item);
    } catch (err) {
      console.error('upload write failed', item.dir, item.name, err && err.message);
      for (const done of written) {
        try {
          await ctx.env.FILES.delete(`uploads/${done.dir}/${done.name}`);
        } catch {
          /* best effort */
        }
      }
      return false;
    }
  }
  return true;
}

export function validStem(stem) {
  return (
    typeof stem === 'string' &&
    stem.length > 0 &&
    stem.length <= 96 &&
    /^[A-Za-z0-9_-]+$/.test(stem)
  );
}

export function validImageName(name) {
  return typeof name === 'string' && name.endsWith('.jpg') && validStem(name.slice(0, -4));
}

// `GET /api/img/{kind}/{file}`: long-cached, ETag/304 aware.
export async function serveImage(ctx, dir, file) {
  if (!validImageName(file)) return plain404();
  const key = `uploads/${dir}/${file}`;
  let obj;
  try {
    obj = await ctx.env.FILES.head(key);
  } catch {
    obj = null;
  }
  if (!obj) return plain404();
  const size = Number(obj.size || 0);
  const mtime = obj.uploaded instanceof Date ? obj.uploaded.getTime() : 0;
  const etag = `"${size.toString(16)}-${mtime.toString(16)}"`;
  const headers = new Headers();
  headers.set('content-type', 'image/jpeg'); // overwritten after sniffing below
  headers.set('x-content-type-options', 'nosniff');
  headers.set('cache-control', IMMUTABLE);
  headers.set('access-control-allow-origin', '*');
  headers.set('etag', etag);
  headers.set('last-modified', new Date(mtime).toUTCString());

  let body = null;
  try {
    body = await ctx.env.FILES.get(key);
  } catch {
    body = null;
  }
  if (!body) return plain404();
  const bytes = new Uint8Array(await body.arrayBuffer());
  headers.set('content-type', sniffImage(bytes) || 'image/jpeg');
  if ((ctx.headers.get('if-none-match') || '') === etag) {
    return new Response(null, { status: 304, headers });
  }
  headers.set('content-length', String(bytes.length));
  return new Response(bytes, { status: 200, headers });
}

// Strict `^bytes=(\d*)-(\d*)$`; multi-range requests get the full body (200).
function rangeParts(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('bytes=')) return null;
  const spec = trimmed.slice(6);
  const dash = spec.indexOf('-');
  if (dash < 0) return null;
  const left = spec.slice(0, dash);
  const right = spec.slice(dash + 1);
  if (!/^\d*$/.test(left) || !/^\d*$/.test(right)) return null;
  return [left, right];
}

function parseRange(raw, size) {
  const parts = rangeParts(raw);
  if (!parts) return null;
  const [left, right] = parts;
  if (size === 0) return null;
  if (left === '') {
    if (right === '') return null;
    const n = Number(right);
    if (!Number.isFinite(n)) return null;
    const start = Math.max(0, size - n);
    return [start, size - 1];
  }
  const start = Number(left);
  if (!Number.isFinite(start)) return null;
  let end = size - 1;
  if (right !== '') {
    const parsed = Number(right);
    if (!Number.isFinite(parsed)) return null;
    end = Math.min(parsed, size - 1);
  }
  if (start >= size || end < start) return null;
  return [start, end];
}

// `GET /api/voice/{file}`: supports single Range requests.
export async function serveVoice(ctx, dir, file) {
  if (typeof file !== 'string') return plain404();
  const dot = file.lastIndexOf('.');
  if (dot <= 0) return plain404();
  const stem = file.slice(0, dot);
  const ext = file.slice(dot + 1);
  if (!validStem(stem) || !voiceMime(ext)) return plain404();
  const key = `uploads/${dir}/${file}`;
  let obj;
  try {
    obj = await ctx.env.FILES.get(key);
  } catch {
    obj = null;
  }
  if (!obj) return plain404();
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const size = bytes.length;
  const headers = new Headers();
  headers.set('content-type', voiceMime(ext));
  headers.set('x-content-type-options', 'nosniff');
  headers.set('cache-control', IMMUTABLE);
  headers.set('access-control-allow-origin', '*');
  headers.set('accept-ranges', 'bytes');

  const rangeHeader = ctx.headers.get('range');
  if (rangeHeader) {
    const parts = rangeParts(rangeHeader);
    if (parts && !(parts[0] === '' && parts[1] === '')) {
      const parsed = parseRange(rangeHeader, size);
      if (parsed) {
        const [start, end] = parsed;
        headers.set('content-range', `bytes ${start}-${end}/${size}`);
        headers.set('content-length', String(end - start + 1));
        return new Response(bytes.slice(start, end + 1), { status: 206, headers });
      }
      headers.set('content-range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
  }
  headers.set('content-length', String(size));
  return new Response(bytes, { status: 200, headers });
}
