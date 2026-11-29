#!/usr/bin/env node
// 多 agent 长期记忆 CLI（零依赖）。
//
// 存储：memory/agents/<agent>.jsonl —— 每个 agent 一个分片，append-only。
// 分片设计使 git 合并不冲突：并行 agent 只写自己的文件。
//
// 用法：
//   node devtools/memory/memory.mjs log --agent lead --kind decision --text "..." [--tag t]... [--ref path:line]...
//   node devtools/memory/memory.mjs list [--agent a] [--kind k] [--limit n] [--json]
//   node devtools/memory/memory.mjs search <关键词> [--limit n] [--json]
//   node devtools/memory/memory.mjs digest [--limit n]
//   node devtools/memory/memory.mjs verify

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MEMORY_DIR = path.join(ROOT, 'memory');
const AGENTS_DIR = path.join(MEMORY_DIR, 'agents');

const KINDS = ['decision', 'gotcha', 'progress', 'question', 'review'];
const KIND_ORDER = ['decision', 'gotcha', 'progress', 'question', 'review'];

function usage(message) {
  if (message) console.error(`错误: ${message}\n`);
  console.error(
    [
      '用法:',
      '  memory.mjs log --agent <name> --kind <decision|gotcha|progress|question|review> --text "..." [--tag t]... [--ref path:line]...',
      '  memory.mjs list [--agent a] [--kind k] [--limit n] [--json]',
      '  memory.mjs search <关键词> [--limit n] [--json]',
      '  memory.mjs digest [--limit n]',
      '  memory.mjs verify',
    ].join('\n'),
  );
  process.exit(2);
}

function parseArgs(argv) {
  const flags = Object.create(null);
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      pushFlag(flags, arg.slice(2, eq), arg.slice(eq + 1));
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      pushFlag(flags, name, next);
      i += 1;
    } else {
      pushFlag(flags, name, true);
    }
  }
  return { flags, positionals };
}

function pushFlag(flags, name, value) {
  if (name in flags) {
    flags[name] = [].concat(flags[name], value);
  } else {
    flags[name] = value;
  }
}

function asList(value) {
  if (value === undefined || value === true) return [];
  return [].concat(value).flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);
}

function one(flags, name) {
  const value = flags[name];
  if (Array.isArray(value)) return value[value.length - 1];
  return value;
}

function ensureDirs() {
  fs.mkdirSync(AGENTS_DIR, { recursive: true });
}

function shardFile(agent) {
  const safe = String(agent).replace(/[^A-Za-z0-9._-]/g, '_');
  return path.join(AGENTS_DIR, `${safe}.jsonl`);
}

function appendEntry(entry) {
  ensureDirs();
  const file = shardFile(entry.agent);
  const fd = fs.openSync(file, 'a');
  try {
    fs.writeSync(fd, `${JSON.stringify(entry)}\n`, null, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function readAll() {
  if (!fs.existsSync(AGENTS_DIR)) return [];
  const entries = [];
  for (const name of fs.readdirSync(AGENTS_DIR)) {
    if (!name.endsWith('.jsonl')) continue;
    const file = path.join(AGENTS_DIR, name);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        entry._file = name;
        entry._line = i + 1;
        entries.push(entry);
      } catch {
        console.error(`跳过非法 JSON: memory/agents/${name}:${i + 1}`);
      }
    }
  }
  entries.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  return entries;
}

function format(entry) {
  const tags = (entry.tags || []).map((t) => `#${t}`).join(' ');
  const refs = (entry.refs || []).join(' ');
  const extra = [tags, refs].filter(Boolean).join(' ');
  return `- ${entry.ts} **${entry.agent}** [${entry.kind}] ${entry.text}${extra ? `  \n  \`${extra}\`` : ''}`;
}

function cmdLog({ flags }) {
  const agent = one(flags, 'agent');
  const kind = one(flags, 'kind');
  const text = one(flags, 'text');
  if (!agent) usage('缺少 --agent');
  if (!kind) usage('缺少 --kind');
  if (!KINDS.includes(kind)) usage(`--kind 必须是 ${KINDS.join(' / ')}`);
  if (!text || text === true) usage('缺少 --text');

  const entry = {
    v: 1,
    id: `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
    ts: new Date().toISOString(),
    agent: String(agent),
    kind,
    text: String(text),
    tags: asList(flags.tag),
    refs: asList(flags.ref),
  };
  appendEntry(entry);
  console.log(entry.id);
}

function cmdList({ flags }) {
  const agent = one(flags, 'agent');
  const kind = one(flags, 'kind');
  const limit = Number(one(flags, 'limit') || 20);
  const json = Boolean(one(flags, 'json'));
  let entries = readAll();
  if (agent) entries = entries.filter((e) => e.agent === agent);
  if (kind) entries = entries.filter((e) => e.kind === kind);
  entries = entries.slice(-limit);
  if (json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (entries.length === 0) {
    console.log('（无记录）');
    return;
  }
  for (const entry of entries) console.log(format(entry));
}

function cmdSearch({ flags, positionals }) {
  const query = positionals.join(' ').trim();
  if (!query) usage('缺少搜索关键词');
  const limit = Number(one(flags, 'limit') || 20);
  const json = Boolean(one(flags, 'json'));
  const needle = query.toLowerCase();
  let entries = readAll().filter((entry) => {
    const haystack = [entry.text, entry.agent, entry.kind, ...(entry.tags || []), ...(entry.refs || [])]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
  entries = entries.slice(-limit);
  if (json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (entries.length === 0) {
    console.log(`没有匹配 “${query}” 的记录`);
    return;
  }
  for (const entry of entries) console.log(format(entry));
}

function cmdDigest({ flags }) {
  const limit = Number(one(flags, 'limit') || 3);
  const entries = readAll();
  const lines = ['# 项目记忆摘要 (digest)', ''];
  lines.push(`共 ${entries.length} 条记录，按类别取最近 ${limit} 条。完整内容见 memory/agents/*.jsonl。`, '');
  for (const kind of KIND_ORDER) {
    const bucket = entries.filter((e) => e.kind === kind).slice(-limit);
    if (bucket.length === 0) continue;
    lines.push(`## ${kind}`, '');
    for (const entry of bucket) lines.push(format(entry));
    lines.push('');
  }
  console.log(lines.join('\n').trimEnd());
}

function cmdVerify() {
  let bad = 0;
  let total = 0;
  if (!fs.existsSync(AGENTS_DIR)) {
    console.log('memory/agents 尚未创建（无记录）');
    return;
  }
  for (const name of fs.readdirSync(AGENTS_DIR)) {
    if (!name.endsWith('.jsonl')) continue;
    const lines = fs.readFileSync(path.join(AGENTS_DIR, name), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!lines[i].trim()) continue;
      total += 1;
      try {
        const entry = JSON.parse(lines[i]);
        if (!entry.id || !entry.ts || !entry.agent || !entry.kind || !entry.text) {
          bad += 1;
          console.error(`字段缺失: memory/agents/${name}:${i + 1}`);
        } else if (!KINDS.includes(entry.kind)) {
          bad += 1;
          console.error(`未知 kind: memory/agents/${name}:${i + 1}`);
        }
      } catch {
        bad += 1;
        console.error(`非法 JSON: memory/agents/${name}:${i + 1}`);
      }
    }
  }
  if (bad > 0) {
    console.error(`校验失败：${bad} 条异常 / 共 ${total} 条`);
    process.exit(1);
  }
  console.log(`校验通过：${total} 条记录`);
}

const [command, ...rest] = process.argv.slice(2);
const parsed = parseArgs(rest);
switch (command) {
  case 'log':
    cmdLog(parsed);
    break;
  case 'list':
    cmdList(parsed);
    break;
  case 'search':
    cmdSearch(parsed);
    break;
  case 'digest':
    cmdDigest(parsed);
    break;
  case 'verify':
    cmdVerify();
    break;
  default:
    usage(command ? `未知命令 ${command}` : null);
}