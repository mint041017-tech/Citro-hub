// Builds the static asset directories for the Cloudflare web workers from the
// repository release outputs: flutter/build/web (main site) and
// download-site/dist (download site).
// - drops server-only files (.user.ini, .htaccess, precompressed *.gz, temp uploads, acme challenges)
// - rewrites direct Huawei OBS URLs to https://obs.citro.cn
// - leaves every other byte untouched
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const sites = [
  {
    key: 'citro.cn',
    src: path.join(repo, 'flutter', 'build', 'web'),
    out: path.join(repo, 'cloudflare', 'web', 'public'),
  },
  {
    key: 'dl.citro.cn',
    src: path.join(repo, 'download-site', 'dist'),
    out: path.join(repo, 'cloudflare', 'dl', 'public'),
  },
];

const TEXT_EXT = new Set(['.html', '.htm', '.js', '.mjs', '.json', '.css', '.txt', '.xml', '.webmanifest', '.map', '.svg', '.md']);
// flutter_bootstrap.js only loads the dart2js/canvaskit build (main.dart.js);
// the leftover wasm entrypoints are not referenced and still embed old domains.
const EXCLUDE_NAMES = new Set([
  '.user.ini',
  '.htaccess',
  '.last_build_id',
  'main.dart.wasm',
  'main.dart.mjs',
]);
const EXCLUDE_EXT = new Set(['.gz']);
const EXCLUDE_DIRS = new Set(['.well-known']);

function shouldExclude(rel, name) {
  if (EXCLUDE_NAMES.has(name)) return true;
  if (EXCLUDE_EXT.has(path.extname(name).toLowerCase())) return true;
  if (/\.(upload\.tmp|tmp)$/i.test(name)) return true;
  const parts = rel.split(path.sep);
  if (parts.some((p) => EXCLUDE_DIRS.has(p))) return true;
  return false;
}

function rewriteText(text) {
  return text
    .replaceAll('https://citro.obs.cn-south-1.myhuaweicloud.com', 'https://obs.citro.cn')
    .replaceAll('http://citro.obs.cn-south-1.myhuaweicloud.com', 'https://obs.citro.cn')
    .replaceAll('citro.obs.cn-south-1.myhuaweicloud.com', 'obs.citro.cn')
    .replaceAll('chimu-claw.xyz', 'citro.cn');
}

for (const site of sites) {
  const src = site.src;
  if (!fs.existsSync(src)) {
    console.error('missing source', src);
    process.exitCode = 1;
    continue;
  }
  fs.rmSync(site.out, { recursive: true, force: true });
  fs.mkdirSync(site.out, { recursive: true });
  let files = 0;
  let bytes = 0;
  let rewritten = 0;

  function walk(dir, relBase) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.join(relBase, entry.name);
      if (shouldExclude(rel, entry.name)) continue;
      const full = path.join(dir, entry.name);
      const dest = path.join(site.out, rel);
      if (entry.isDirectory()) {
        fs.mkdirSync(dest, { recursive: true });
        walk(full, rel);
        continue;
      }
      const buf = fs.readFileSync(full);
      let outBuf = buf;
      if (TEXT_EXT.has(path.extname(entry.name).toLowerCase())) {
        const text = buf.toString('utf8');
        const next = rewriteText(text);
        if (next !== text) rewritten += 1;
        outBuf = Buffer.from(next, 'utf8');
      }
      fs.writeFileSync(dest, outBuf);
      files += 1;
      bytes += outBuf.length;
    }
  }

  walk(src, '');
  console.log(`${site.key}: ${files} files, ${(bytes / 1048576).toFixed(1)} MiB, ${rewritten} text files rewritten -> ${site.out}`);
}
