#!/usr/bin/env node
// Node ↔ Rust 行为对比工具：对同一份数据快照，把同样的请求分别打到两个服务，
// 逐字段比较状态码与 JSON（忽略易变字段：id/createdAt/date/token/exp/...）。
//
// 用法：
//   node devtools/parity/compare.mjs --a http://127.0.0.1:10103 --b http://127.0.0.1:10203
//   node devtools/parity/compare.mjs --a ... --b ... --spec devtools/parity/spec.json --json
//
// 退出码：0 全一致；1 有差异；2 用法/连接错误。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IGNORED_KEYS = new Set([
  'id',
  'createdAt',
  'date',
  'ts',
  'time',
  'token',
  'exp',
  'uptime',
  'now',
  'updatedAt',
  'at',
  'lastAt',
  'savedAt',
]);

function parseArgs(argv) {
  const out = { spec: path.join(HERE, 'spec.json'), json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--a' || key === '--b' || key === '--spec') {
      out[key.slice(2)] = argv[i + 1];
      i += 1;
    } else if (key === '--json') {
      out.json = true;
    }
  }
  return out;
}

function normalize(value, keyHint) {
  if (Array.isArray(value)) return value.map((item) => normalize(item, keyHint));
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (IGNORED_KEYS.has(key)) continue;
      out[key] = normalize(value[key], key);
    }
    return out;
  }
  if (typeof value === 'string') {
    // 绝对 URL 里的端口/主机不同，只比较 path + 文件名。
    const match = value.match(/^https?:\/\/[^/]+(\/.*)$/);
    if (match) return match[1];
    // 错误串里会带各自工作目录（Node 从 .parity/node 起、Rust 从仓库根
    // 起），目录本身不是行为差异，只保留固定前缀。
    if (value.startsWith('没找到 astro.py。已在这些位置查找：')) return '没找到 astro.py。已在这些位置查找：<dirs>';
    // python 解释器候选路径同理，两边仓库根不同。
    if (value.endsWith('astro.py')) return '<astro.py>';
    if (value.includes('zodiac-ai')) return value.slice(value.indexOf('zodiac-ai'));
    if (value.includes('venv')) return value.replace(/^.*[\\/](?=venv[\\/])/, '<root>\\');
  }
  return value;
}

function diffPath(a, b, prefix = '') {
  if (a === b) return null;
  if (typeof a !== typeof b) return `${prefix || '$'} (type ${typeof a} vs ${typeof b})`;
  if (a === null || b === null) return `${prefix || '$'} (${JSON.stringify(a)} vs ${JSON.stringify(b)})`;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return `${prefix || '$'} (array vs non-array)`;
    if (a.length !== b.length) return `${prefix || '$'}.length (${a.length} vs ${b.length})`;
    for (let i = 0; i < a.length; i += 1) {
      const found = diffPath(a[i], b[i], `${prefix}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (typeof a === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of [...keys].sort()) {
      if (IGNORED_KEYS.has(key)) continue;
      const found = diffPath(a[key], b[key], prefix ? `${prefix}.${key}` : key);
      if (found) return found;
    }
    return null;
  }
  return `${prefix || '$'} (${JSON.stringify(a)} vs ${JSON.stringify(b)})`;
}

async function hit(base, testCase) {
  const url = base.replace(/\/$/, '') + testCase.path;
  const response = await fetch(url, {
    method: testCase.method || 'GET',
    headers: { 'content-type': 'application/json', ...(testCase.headers || {}) },
    body: testCase.body === undefined ? undefined : JSON.stringify(testCase.body),
    redirect: 'manual',
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return { status: response.status, text, json: parsed, contentType: response.headers.get('content-type') || '' };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.a || !args.b) {
    console.error('用法: node compare.mjs --a <node-url> --b <rust-url> [--spec spec.json] [--json]');
    process.exit(2);
  }
  const spec = JSON.parse(fs.readFileSync(args.spec, 'utf8'));
  const cases = spec.cases || [];
  const results = [];

  for (const testCase of cases) {
    let left;
    let right;
    try {
      [left, right] = await Promise.all([hit(args.a, testCase), hit(args.b, testCase)]);
    } catch (err) {
      results.push({ name: testCase.name, ok: false, reason: `连接失败: ${err.message}` });
      continue;
    }
    if (left.status !== right.status) {
      results.push({
        name: testCase.name,
        ok: false,
        reason: `status ${left.status} vs ${right.status}`,
        left: left.text.slice(0, 300),
        right: right.text.slice(0, 300),
      });
      continue;
    }
    if (left.json !== null && right.json !== null) {
      const found = diffPath(normalize(left.json), normalize(right.json));
      results.push({ name: testCase.name, ok: !found, reason: found || undefined });
    } else {
      const same = left.text.trim() === right.text.trim();
      results.push({ name: testCase.name, ok: same, reason: same ? undefined : 'text body differs' });
    }
  }

  const failed = results.filter((item) => !item.ok);
  if (args.json) {
    console.log(JSON.stringify({ total: results.length, failed: failed.length, results }, null, 2));
  } else {
    for (const item of results) {
      console.log(`${item.ok ? '✓' : '✗'} ${item.name}${item.reason ? `  — ${item.reason}` : ''}`);
    }
    console.log(`\n${results.length - failed.length}/${results.length} 一致`);
  }
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(2);
});