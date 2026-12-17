// D1-backed document store replacing server-rust/src/store.rs's JSON files.

export class RateLimiter {
  constructor(env, db) {
    this.env = env;
    this.db = db || env.DB;
  }

  // Sliding-window limiter keyed by `ip:scope`, matching http.rs's VecDeque
  // semantics. The conditional INSERT is atomic in D1's SQLite primary, so
  // concurrent requests across Worker isolates observe one shared window.
  // Returns true when the caller exceeded `max` requests in `windowMs`.
  async limited(ip, scope, max, windowMs) {
    const now = Date.now();
    const key = `${ip}:${scope}`;
    const cutoff = now - windowMs;
    try {
      const res = await this.db.prepare(
        'INSERT INTO rate_hits (key, at) SELECT ?, ? ' +
          'WHERE (SELECT COUNT(*) FROM rate_hits WHERE key = ? AND at > ?) < ?',
      )
        .bind(key, now, key, cutoff, max)
        .run();
      const changes = res && res.meta && typeof res.meta.changes === 'number' ? res.meta.changes : 0;
      return changes === 0;
    } catch (err) {
      console.error('rate limiter failure', err && err.message);
      return false;
    }
  }
}

export class DocStore {
  constructor(db) {
    this.db = db;
  }

  async get(name) {
    const row = await this.db
      .prepare('SELECT body FROM docs WHERE name = ?')
      .bind(name)
      .first();
    if (!row) return null;
    try {
      return JSON.parse(row.body);
    } catch (err) {
      console.error('bad document json', name, err && err.message);
      return null;
    }
  }

  async put(name, value) {
    const body = JSON.stringify(value === undefined ? null : value);
    await this.db
      .prepare(
        'INSERT INTO docs (name, body, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at',
      )
      .bind(name, body, Date.now())
      .run();
  }

  // Lock-free read-modify-write. `fn(current)` may mutate in place; if it
  // returns a value other than undefined, that value is stored instead.
  async update(name, fn) {
    const row = await this.db
      .prepare('SELECT body FROM docs WHERE name = ?')
      .bind(name)
      .first();
    let current = null;
    if (row) {
      try {
        current = JSON.parse(row.body);
      } catch {
        current = null;
      }
    }
    const result = await fn(current);
    const next = result === undefined ? current : result;
    const body = JSON.stringify(next === undefined ? null : next);
    await this.db
      .prepare(
        'INSERT INTO docs (name, body, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at',
      )
      .bind(name, body, Date.now())
      .run();
    return next;
  }

  async delete(name) {
    await this.db.prepare('DELETE FROM docs WHERE name = ?').bind(name).run();
  }
}
