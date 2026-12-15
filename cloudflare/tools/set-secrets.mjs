// Push production secrets into the citro-api Worker from the migrated server data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cloudflareDir = path.resolve(here, '..');
const repo = path.resolve(cloudflareDir, '..');
const migrationDir = path.resolve(repo, '..', 'citro-cf-migration');
const envPath = path.join(migrationDir, 'server-data', 'etc', 'citro-api.env');
const p8Path = path.join(migrationDir, 'server-data', 'etc', 'citro-api', 'apns.p8');
const obsTokenPath = path.join(os.homedir(), '.citro', 'obs-upload-token.txt');
const wrangler = 'C:\\webflu\\Lume\\server\\node_modules\\wrangler\\bin\\wrangler.js';

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    out[m[1]] = m[2];
  }
  return out;
}

const env = parseEnv(fs.readFileSync(envPath, 'utf8'));
const secrets = {
  GLM_API_KEY: env.GLM_API_KEY,
  SHOWAPI_KEY: env.SHOWAPI_KEY,
  APNS_PRIVATE_KEY: fs.readFileSync(p8Path, 'utf8'),
};
for (const [name, value] of Object.entries(secrets)) {
  if (!value) throw new Error(`missing secret ${name}`);
  const r = spawnSync(
    process.execPath,
    [wrangler, 'secret', 'put', name, '--config', 'api/wrangler.toml'],
    { cwd: cloudflareDir, input: value, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    throw new Error(`secret ${name} failed with ${r.status}`);
  }
  console.log(`secret ${name} set (${value.length} bytes)`);
}

if (fs.existsSync(obsTokenPath)) {
  const value = fs.readFileSync(obsTokenPath, 'utf8').trim();
  const r = spawnSync(
    process.execPath,
    [wrangler, 'secret', 'put', 'ADMIN_TOKEN', '--config', 'obs/wrangler.toml'],
    { cwd: cloudflareDir, input: value, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    throw new Error(`citro-obs ADMIN_TOKEN failed with ${r.status}`);
  }
  console.log(`citro-obs ADMIN_TOKEN set (${value.length} bytes)`);
}
