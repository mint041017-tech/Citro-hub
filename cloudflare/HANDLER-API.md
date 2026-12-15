# Citro Workers API — handler contract

Every file under `cloudflare/api/src/api/<feature>.js` is ported from
`server-rust/src/api/<feature>.rs` and exports a default array of routes:

```js
export default [
  {
    method: 'POST',              // GET | POST | PUT | DELETE | ANY (ANY matches every method)
    path: '/api/example',        // static segments + `:param` segments
    handler: async (ctx) => {
      // must return a Response (usually ctx.ok({...}))
    },
  },
];
```

Module files are registered in `cloudflare/api/src/routes.js` by the lead.
Do not edit `routes.js`, `index.js`, `core.js`, `auth.js`, `upload.js`,
`store.js`, `users.js`, or `wrangler.toml`; if a shared helper is missing,
put a local helper in your module and mention it in your result.

## `ctx` fields and helpers

- `ctx.request` — the Fetch `Request`.
- `ctx.env` — bindings: `env.DB` (D1), `env.FILES` (R2), `env.GLM_API_KEY`,
  `env.SHOWAPI_KEY`, `env.INVITE_CODE`, `env.APNS_*`, etc.
- `ctx.cfg` — parsed config from `config.js`:
  `{ host, port, dataDir, glmApiKey, glmModel, showapiKey, inviteCode,
     apnsTeamId, apnsKeyId, apnsBundleId, apnsPrivateKey, aiEnabled, apnsEnabled }`.
- `ctx.data` — `DocStore`: `await get(name)` → parsed JSON or `null`;
  `await put(name, value)`; `await update(name, fn)` where `fn(current)` may
  mutate in place (return value optional; if returned non-undefined it is stored);
  `await delete(name)`. D1 is not transactional across calls — keep read-modify-write
  logic inside one `update` closure whenever possible.
- `ctx.headers` — request `Headers`.
- `ctx.url` — parsed `URL`; `ctx.method` — uppercase method; `ctx.path` —
  internal path with any `/trashapi` prefix stripped.
- `ctx.params` — decoded `:param` values for the matched route.
- `ctx.ip` — client IP: `cf-connecting-ip` first, then x-real-ip /
  last x-forwarded-for / "unknown".
- `ctx.rate` — `RateLimiter`: `await ctx.rate.limited(ip, scope, max, windowMs)`
  returns `true` when over limit (key is `ip:scope`). Windows are D1-backed
  (`rate_hits` table) and shared across isolates; always `await` it.
- `ctx.auth` — `{ name, token }` when a valid session was sent, else `null`.
  `ctx.requireAuth()` throws 401 "请先登录后再操作" when absent and returns auth.
- `ctx.query(key)` — decoded query value (first-wins) or `''`;
  `ctx.queryOrNull(key)` — same but `null` when missing.
- `await ctx.jsonBody(max, tooLargeMsg, badJsonMsg)` — parse JSON body:
  body > max → 413 `tooLargeMsg`; empty body → `null`; invalid JSON → 400 `badJsonMsg`.
- `await ctx.jsonOrEmpty(max)` — body > max → 413 "内容太大了"; empty/invalid → `{}`.
- `ctx.ok(value)` / `ctx.json(value, status)` — JSON response with
  `content-type: application/json; charset=utf-8` and `cache-control: no-store`.
- `ctx.plain(text, status)` — plain text response.
- `ctx.withCookie(response, token)` — append the session `Set-Cookie` header.
- `ctx.withClearedCookie(response)` — append the cleared session cookie.

Helpers in `core.js`: `ApiError` (`bad/unauthorized/forbidden/notFound/conflict/
tooLarge/tooMany/internal/badGateway` or `new ApiError(status, msg)`; thrown
errors become `{"err": msg}` JSON with that status), `json`, `ok`, `plain`,
`plain404`, `jsString`, `jsTruthy`, `jsInt`, `firstTruthy`, `DAY_MS`,
`dayStr`, `dayStrOf`, `yesterdayStr`, `parseDay`, `validDay`, `nextDayStr`,
`newId`, `randomHex`.

Helpers in `auth.js`: `makeSalt`, `makeToken`, `newId`, `scryptHex`,
`hashPassword(password, salt)`, `verifyPassword(password, userOrNull)`,
`startSession(ctx, name)` → token, `sessionCookie(headers, token)`,
`clearedCookie(headers)`, `requireAuth(ctx)`.

Helpers in `upload.js`: `imageName()`, `voiceName(ext)`, `sniffImage(bytes)`,
`voiceMime(ext)`, `parseImageDataUrl(str)` → `Uint8Array|null`,
`parseAudioDataUrl(str)` → `{ bytes, ext }|null`, `putUpload(ctx, dir, name, bytes)`,
`deleteUpload(ctx, dir, name)`, `writeUploads(ctx, [{dir,name,bytes}])` → bool
(rolls back on failure), `serveImage`, `serveVoice`.
R2 upload directories: `avatars`, `postimgs`, `cookimgs`, `voices`
(keys `uploads/<dir>/<name>`).

Helpers in `users.js` (all D1 functions are `async`, `await` them):
`CICI_NAME`, `COOK_SHOP_MAX`, `COOK_FRIDGE_MAX`, `allUsers(data)`,
`findUser(data, name)`, `findUserByPhone(data, phone)`,
`findUserByEmail(data, email)`, `avatarOf(data, name)` → `/api/img/avatars/...`
or `null`, `bdayOf(user)` → `{month, day}|null`, `checkinStatus(user)` →
`{date,last,checkedInToday,streak}`, `validName`, `validPhone`, `validEmail`,
`cleanText(raw)`, `removeUploaded(ctx, urlKind, url)` (urlKind:
`avatars|posts|cook|voice`), `migrateIdentity(data, oldName, newName)`.

## Porting rules

- Emulate `server-rust/src/api/<feature>.rs` exactly: routes, status codes,
  Chinese error messages, rate-limit scopes/max/windows, body limits, response
  field shapes and truncation/slicing rules. Read the Rust file completely
  before porting; also read `src/auth.rs`, `src/http.rs` (helpers), `src/upload.rs`,
  `src/time.rs`, and `src/api/users.rs` when relevant.
- JSON numbers/fields: keep the same camelCase keys and `null` vs omitted.
- Rust's `js_string(x)` = JS `String(x || '')` with JSON fallback — use
  `jsString` from core.js (or copy module-local helpers from the Rust file).
- Rust `serde_json` object order shouldn't matter; avoid adding extra fields.
- `ctx.rate.limited(ctx.ip, '<scope>', max, windowMs)` corresponds to Rust
  `state.limiter.limited(&ip, "<scope>", max, window_ms)`.
- For routes that stream SSE in Rust (`/api/ai`), use a `ReadableStream` with
  `Content-Type: text/event-stream; charset=utf-8` and header
  `Cache-Control: no-cache, no-transform`; call upstream `fetch` and pipe the
  response body through. Do not buffer the whole upstream response.
- Any external calls (GLM, Open-Meteo, ShowAPI, APNs) must use `fetch` with
  timeouts via `AbortController` and the same error messages as Rust.
- Do not use Node filesystem/child_process/process APIs; `node:crypto` is
  allowed (nodejs_compat). `atob`/`btoa`, `crypto.getRandomValues`,
  `TextEncoder`/`TextDecoder`, `fetch` are available.
- Before returning, run `node --check <your file>` and (once routes.js is wired)
  list any behavior that could not be ported 1:1 (e.g. in-memory QR map,
  subprocess astro.py, file-system checks).
