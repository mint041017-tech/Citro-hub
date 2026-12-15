// Tiny method+path router with `:param` segments and Rust-compatible ID rules.

export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, path, handler) {
    this.routes.push({
      method: String(method || 'GET').toUpperCase(),
      path,
      segments: path === '/' ? [''] : path.split('/').slice(1),
      handler,
    });
  }

  match(method, path) {
    const m = String(method || 'GET').toUpperCase();
    const lookup = m === 'HEAD' ? 'GET' : m;
    const segments = path === '/' ? [''] : path.split('/').slice(1);
    for (const route of this.routes) {
      if (route.method !== 'ANY' && route.method !== lookup) continue;
      if (route.segments.length !== segments.length) continue;
      let matched = true;
      const params = {};
      for (let i = 0; i < route.segments.length; i += 1) {
        const pattern = route.segments[i];
        const actual = segments[i];
        if (pattern.startsWith(':') && pattern.length > 1) {
          let decoded = actual;
          try {
            decoded = decodeURIComponent(actual);
          } catch {
            decoded = actual;
          }
          params[pattern.slice(1)] = decoded;
        } else if (pattern !== actual) {
          matched = false;
          break;
        }
      }
      if (matched) return { handler: route.handler, params };
    }
    return null;
  }
}

function isId(segment) {
  return typeof segment === 'string' && segment.length > 0 && /^[A-Za-z0-9]+$/.test(segment);
}

// `/api/posts/{id}[…]` and `/api/notes/{id}` only accept `[A-Za-z0-9]+`.
export function invalidIdPath(path) {
  const segments = path.replace(/^\/+|\/+$/g, '').split('/');
  const [first, family] = segments;
  if (first !== 'api') return false;
  const rest = segments.slice(2);
  if (family === 'posts' && rest.length > 0) {
    return !isId(rest[0]) || (rest.length > 2 && !isId(rest[2]));
  }
  if (family === 'notes' && rest.length > 0) {
    return !isId(rest[0]);
  }
  return false;
}
