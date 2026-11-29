#!/usr/bin/env node
// End-to-end flow comparison: run the same stateful request sequence against the
// Node and Rust servers, compare every step's status and body (ignoring
// token/id/createdAt and the per-side user name suffix).
//
// Usage: node devtools/parity/flows.mjs --a http://127.0.0.1:10103 --b http://127.0.0.1:10203
// Exit code: 0 all equal; 1 differences; 2 usage/connection error.

const IGNORED = new Set(['id', 'createdAt', 'token', 'exp', 'date', 'ts', 'time']);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--a' || argv[i] === '--b') {
      out[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

// Both sides register `parityA` / `parityB` so nicknames and phones never clash;
// collapse the suffix before comparing.
function scrub(text) {
  return String(text)
    .replace(/parity[AB]/g, 'parity')
    .replace(/139\d{8}/g, '<phone>');
}

function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (IGNORED.has(key)) continue;
      out[key] = normalize(value[key]);
    }
    return out;
  }
  return typeof value === 'string' ? scrub(value) : value;
}

function diff(a, b, at = '') {
  if (a === b) return null;
  if (typeof a !== typeof b) return `${at || 'body'}: type ${typeof a} vs ${typeof b}`;
  if (a === null || b === null) return `${at || 'body'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return `${at}: array vs object`;
    if (a.length !== b.length) return `${at}.length: ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i += 1) {
      const found = diff(a[i], b[i], `${at}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (typeof a === 'object') {
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      if (IGNORED.has(key)) continue;
      const found = diff(a[key], b[key], at ? `${at}.${key}` : key);
      if (found) return found;
    }
    return null;
  }
  return `${at || 'body'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

class Client {
  constructor(base) {
    this.base = base.replace(/\/$/, '');
    this.cookie = '';
  }

  async call(method, path, body) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(this.base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      if (pair.startsWith('trash_token=')) {
        const value = pair.slice('trash_token='.length);
        this.cookie = value ? `trash_token=${value}` : '';
      }
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, json, text, setCookie };
  }
}

async function runFlow(base, suffix) {
  const cli = new Client(base);
  const steps = [];
  const record = (name, result) =>
    steps.push({ name, status: result.status, json: normalize(result.json) });

  const user = `parity${suffix}`;
  const phone = suffix === 'A' ? '13900000001' : '13900000002';
  const password = 'secret123';

  record('register', await cli.call('POST', '/api/auth/register', { name: user, phone, password }));
  record('me after register', await cli.call('GET', '/api/auth/me'));
  record('login wrong password', await cli.call('POST', '/api/auth/login', { account: user, password: 'nope-nope' }));
  record('login by name', await cli.call('POST', '/api/auth/login', { account: user, password }));
  record('register duplicate name', await cli.call('POST', '/api/auth/register', { name: user, phone: '13900000009', password }));
  record('rename invalid', await cli.call('POST', '/api/auth/name', { name: 'x' }));
  record('rename valid', await cli.call('POST', '/api/auth/name', { name: `${user}r` }));
  record('profile bday invalid', await cli.call('POST', '/api/auth/profile', { bday: { month: 2, day: 30 } }));
  record('profile bday ok', await cli.call('POST', '/api/auth/profile', { bday: { month: 2, day: 28 } }));
  record('avatar bad data', await cli.call('POST', '/api/auth/avatar', { image: 'data:image/png;base64,AAAA' }));
  record('logout', await cli.call('POST', '/api/auth/logout', {}));
  record('me after logout', await cli.call('GET', '/api/auth/me'));
  record('login after logout', await cli.call('POST', '/api/auth/login', { account: `${user}r`, password }));
  record('delete account wrong password', await cli.call('POST', '/api/auth/delete', { password: 'wrong-one' }));
  record('delete account', await cli.call('POST', '/api/auth/delete', { password }));

  return steps;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.a || !args.b) {
    console.error('usage: node flows.mjs --a <node-url> --b <rust-url>');
    process.exit(2);
  }
  let left;
  let right;
  try {
    [left, right] = await Promise.all([runFlow(args.a, 'A'), runFlow(args.b, 'B')]);
  } catch (err) {
    console.error(`connection failed: ${err.message}`);
    process.exit(2);
  }
  let failed = 0;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    let reason = null;
    if (a.status !== b.status) reason = `status ${a.status} vs ${b.status}`;
    else reason = diff(a.json, b.json);
    if (reason) {
      failed += 1;
      console.log(`FAIL ${a.name} - ${reason}`);
      console.log(`  node: ${a.status} ${JSON.stringify(a.json)}`);
      console.log(`  rust: ${b.status} ${JSON.stringify(b.json)}`);
    } else {
      console.log(`ok   ${a.name}`);
    }
  }
  console.log(`\n${left.length - failed}/${left.length} equal`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(2);
});