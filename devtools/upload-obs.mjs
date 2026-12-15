#!/usr/bin/env node
// upload-obs.mjs — 把构建产物上传到对象存储（obs.citro.cn，Cloudflare R2）
//
// 线上 obs.citro.cn 由 Worker `citro-obs` 提供：公开 GET/HEAD 读（支持 Range），
// 写/删走 /__admin/object 并需要管理员令牌（Worker secret ADMIN_TOKEN）。
// 令牌读取顺序：
//   1) 环境变量 CITRO_OBS_TOKEN
//   2) 环境变量 CITRO_OBS_TOKEN_FILE 指向的文件
//   3) ~/.citro/obs-upload-token.txt
// 用法：
//   node devtools/upload-obs.mjs <远端目录> <本地文件> [更多文件...]
//   node devtools/upload-obs.mjs --delete <远端目录> <远端文件名> [更多文件名...]
//   node devtools/upload-obs.mjs --base https://other.host <远端目录> <文件...>
//
// 例：
//   node devtools/upload-obs.mjs APK APK/Citro-v2.1.2-release.apk APK/update.json
//   node devtools/upload-obs.mjs exe exe/Citro-v2.1.2-win64-setup.exe exe/update.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import dns from 'node:dns';

const DEFAULT_BASE = 'https://obs.citro.cn';

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function loadToken() {
  if (process.env.CITRO_OBS_TOKEN) return process.env.CITRO_OBS_TOKEN.trim();
  const file =
    process.env.CITRO_OBS_TOKEN_FILE || path.join(os.homedir(), '.citro', 'obs-upload-token.txt');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  console.error(
    `缺少上传令牌：请设置 CITRO_OBS_TOKEN，或写入 ${path.join(os.homedir(), '.citro', 'obs-upload-token.txt')}`,
  );
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { base: DEFAULT_BASE, del: false, dir: '', files: [] };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--delete') opts.del = true;
    else if (a === '--base') opts.base = argv[++i].replace(/\/+$/, '');
    else rest.push(a);
  }
  if (rest.length < 1) {
    console.error('缺少远端目录。用法: node devtools/upload-obs.mjs <远端目录> <文件...>');
    process.exit(2);
  }
  opts.dir = rest[0].replace(/^\/+|\/+$/g, '');
  opts.files = rest.slice(1);
  return opts;
}

function encodeKey(key) {
  return key
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function request(method, url, { body, contentType, token } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = { 'Content-Length': body ? body.length : 0 };
    if (contentType) headers['Content-Type'] = contentType;
    if (token) headers['x-admin-token'] = token;
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        headers,
        family: 4,
        lookup: (host, opts, cb) => dns.lookup(host, { ...opts, family: 4 }, cb),
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(300_000, () => req.destroy(new Error('请求超时')));
    if (body) req.write(body);
    req.end();
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const token = loadToken();
  if (opts.files.length === 0) {
    console.error('没有要上传的文件。');
    process.exit(2);
  }
  let failed = 0;
  for (const name of opts.files) {
    const key = `${opts.dir}/${path.basename(name)}`;
    const adminUrl = `${opts.base}/__admin/object?key=${encodeURIComponent(key)}`;
    const publicUrl = `${opts.base}/${encodeKey(key)}`;
    if (opts.del) {
      const r = await request('DELETE', adminUrl, { token });
      const ok = r.status >= 200 && r.status < 300;
      console.log(`${ok ? '🗑 ' : '❌'} DELETE ${publicUrl} → ${r.status}`);
      if (!ok) failed++;
      continue;
    }
    if (!fs.existsSync(name)) {
      console.error(`❌ 找不到本地文件：${name}`);
      failed++;
      continue;
    }
    const body = fs.readFileSync(name);
    const mime = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const up = await request('PUT', `${adminUrl}&type=${encodeURIComponent(mime)}`, {
      body,
      contentType: mime,
      token,
    });
    const ok = up.status >= 200 && up.status < 300;
    console.log(
      `${ok ? '✅' : '❌'} PUT ${publicUrl}  (${(body.length / 1024 / 1024).toFixed(1)} MB) → ${up.status}`,
    );
    if (!ok) {
      console.error(`   响应：${up.body.slice(0, 300)}`);
      failed++;
      continue;
    }
    const head = await request('HEAD', publicUrl);
    if (head.status !== 200) {
      console.warn(`⚠️  回读 ${publicUrl} → ${head.status}`);
    }
  }
  if (failed > 0) {
    console.error(`\n${failed} 个文件处理失败。`);
    process.exit(1);
  }
  console.log('\n全部完成。');
}

main().catch((e) => {
  console.error('❌', e.message || e);
  process.exit(1);
});
