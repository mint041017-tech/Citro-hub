// Imports the exported JSON data docs into the local D1 SQLite database using
// bound parameters (avoids D1's per-statement SQL length cap).
// Usage: node cloudflare/tools/import-d1.mjs [--data <dir>] [--db <sqlite file>]
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const dataDir = arg('--data', 'C:/webflu/citro-cf-migration/server-data/www/wwwroot/trash/data');
let dbFile = arg('--db', '');
if (!dbFile) {
  const dir = path.join(repo, 'cloudflare', 'api', '.wrangler', 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const candidates = fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  if (!candidates.length) throw new Error('no local D1 sqlite file found in ' + dir);
  dbFile = path.join(dir, candidates[0]);
}
const db = new DatabaseSync(dbFile);
db.exec('CREATE TABLE IF NOT EXISTS docs(name TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);');
db.exec('CREATE TABLE IF NOT EXISTS rate_hits(key TEXT NOT NULL, at INTEGER NOT NULL);');

const now = Date.now();
const stmt = db.prepare('INSERT OR REPLACE INTO docs(name, body, updated_at) VALUES (?, ?, ?)');
let count = 0;
let bytes = 0;
db.exec('BEGIN');
try {
  for (const name of fs.readdirSync(dataDir).sort()) {
    if (!name.endsWith('.json')) continue;
    const docName = name.slice(0, -'.json'.length);
    const raw = fs.readFileSync(path.join(dataDir, name), 'utf8');
    const body = JSON.stringify(JSON.parse(raw));
    stmt.run(docName, body, now);
    count += 1;
    bytes += body.length;
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}
db.close();
console.log(`imported ${count} docs (${(bytes / 1024).toFixed(1)} KiB) into ${dbFile}`);
