#!/usr/bin/env node
// 通过 GitHub REST Git Data API 推送一个分支。
//
// 背景：本机到 github.com:443 的 git smart-HTTP 被重置（git push / ls-remote 均失败），
// 但 api.github.com 可用且 gh CLI 已登录。因此用 REST 构造 commit 并更新 ref。
//
// 用法（先由 PowerShell 包装脚本生成 manifest）：
//   $env:GITHUB_TOKEN = gh auth token
//   node devtools/push-via-api.mjs --manifest .push-manifest.json
//
// manifest 结构：
//   {
//     "owner": "mint041017-tech",
//     "repo": "Citro-hub",
//     "branch": "feat/rust-backend",
//     "base": "<sha of main>",
//     "message": "feat: ...",
//     "files": ["src/main.rs", ...],
//     "deletes": ["old/path.rs"]
//   }

import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.github.com';

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { manifest: '.push-manifest.json' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--manifest' && argv[i + 1]) {
      out.manifest = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

async function api(token, method, endpoint, body) {
  const url = endpoint.startsWith('http') ? endpoint : `${API}${endpoint}`;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'citro-push-via-api',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (attempt === 4) fail(`${method} ${endpoint} 网络失败: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      continue;
    }
    const text = await response.text();
    if (response.ok) {
      return text ? JSON.parse(text) : {};
    }
    if (response.status === 404 && method === 'GET') {
      return { __status: 404 };
    }
    if (response.status >= 500 || response.status === 429) {
      if (attempt === 4) fail(`${method} ${endpoint} -> ${response.status}: ${text.slice(0, 400)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      continue;
    }
    fail(`${method} ${endpoint} -> ${response.status}: ${text.slice(0, 600)}`);
  }
  return {};
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN;
  if (!token) fail('缺少 GITHUB_TOKEN（用 `$env:GITHUB_TOKEN = gh auth token` 注入）');

  const manifestPath = path.resolve(process.cwd(), args.manifest);
  if (!fs.existsSync(manifestPath)) fail(`manifest 不存在: ${manifestPath}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const { owner, repo, branch, base, message } = manifest;
  if (!owner || !repo || !branch || !base || !message) {
    fail('manifest 缺少 owner/repo/branch/base/message');
  }
  const files = manifest.files || [];
  const deletes = manifest.deletes || [];
  if (files.length === 0 && deletes.length === 0) fail('manifest 没有任何文件变更');

  const repoPath = `/repos/${owner}/${repo}`;
  console.log(`→ ${owner}/${repo}  ${branch}  (base ${base.slice(0, 8)}, ${files.length} 个文件, ${deletes.length} 个删除)`);

  // 1. blobs
  const tree = [];
  for (const relative of files) {
    const absolute = path.resolve(process.cwd(), relative);
    if (!fs.existsSync(absolute)) fail(`文件不存在: ${relative}`);
    const bytes = fs.readFileSync(absolute);
    if (bytes.length > 90 * 1024 * 1024) fail(`文件超过 90MB，GitHub blob API 拒绝: ${relative}`);
    const blob = await api(token, 'POST', `${repoPath}/git/blobs`, {
      content: bytes.toString('base64'),
      encoding: 'base64',
    });
    tree.push({ path: relative.replaceAll('\\', '/'), mode: '100644', type: 'blob', sha: blob.sha });
    console.log(`  blob ${blob.sha.slice(0, 8)}  ${relative}  (${bytes.length}B)`);
  }
  for (const relative of deletes) {
    tree.push({
      path: relative.replaceAll('\\', '/'),
      mode: '100644',
      type: 'blob',
      sha: null,
    });
  }

  // 2. tree (based on the base commit tree so unrelated files survive)
  const baseCommit = await api(token, 'GET', `${repoPath}/git/commits/${base}`);
  if (!baseCommit.tree) fail(`找不到 base commit ${base}（先 git fetch 或确认 sha）`);
  const newTree = await api(token, 'POST', `${repoPath}/git/trees`, {
    base_tree: baseCommit.tree.sha,
    tree,
  });
  console.log(`  tree ${newTree.sha.slice(0, 8)}`);

  // 3. commit
  const commit = await api(token, 'POST', `${repoPath}/git/commits`, {
    message,
    tree: newTree.sha,
    parents: [base],
  });
  console.log(`  commit ${commit.sha.slice(0, 8)}`);

  // 4. ref: update existing branch, or create it
  const refPath = `${repoPath}/git/refs/heads/${branch}`;
  const existing = await api(token, 'GET', refPath);
  if (existing.__status === 404) {
    await api(token, 'POST', `${repoPath}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: commit.sha,
    });
    console.log(`✓ 新建分支 ${branch}`);
  } else {
    const current = existing.object?.sha;
    if (current === commit.sha) {
      console.log('✓ 分支已指向该 commit（无变化）');
    } else {
      await api(token, 'PATCH', refPath, { sha: commit.sha, force: false });
      console.log(`✓ 更新分支 ${branch}: ${String(current).slice(0, 8)} → ${commit.sha.slice(0, 8)}`);
    }
  }

  console.log(`https://github.com/${owner}/${repo}/tree/${branch}`);
}

main().catch((err) => fail(err.stack || err.message));