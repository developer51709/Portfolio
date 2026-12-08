/**
 * A tiny pattern router with no dependencies.
 *
 * Routes are registered with a method, a path pattern and an optional cache
 * lifetime, which is what makes the response cache declarative: a route says how
 * long its answer stays fresh instead of a regex table elsewhere guessing.
 */
import type { RouteHandler } from './response.ts';

export interface RouteMatch {
  handler: RouteHandler;
  params: Record<string, string>;
  /** Milliseconds the response may be served from cache. 0 disables caching. */
  ttlMs: number;
}

export interface RouteOptions {
  ttlSeconds?: number;
}

interface Route {
  method: string;
  pattern: string;
  keys: string[];
  regex: RegExp;
  handler: RouteHandler;
  ttlMs: number;
}

const escape = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `/api/cards/:card` -> matcher capturing `card`. */
function compile(pattern: string): { keys: string[]; regex: RegExp } {
  const keys: string[] = [];
  const segments = pattern.split('/').map((segment) => {
    if (!segment.startsWith(':')) return escape(segment);
    keys.push(segment.slice(1));
    return '([^/]+)';
  });
  return { keys, regex: new RegExp(`^${segments.join('/')}/?$`) };
}

export class Router {
  private readonly routes: Route[] = [];

  constructor(private readonly defaultTtlMs = 0) {}

  get(pattern: string, handler: RouteHandler, options?: RouteOptions): this {
    return this.add('GET', pattern, handler, options);
  }

  post(pattern: string, handler: RouteHandler, options?: RouteOptions): this {
    return this.add('POST', pattern, handler, options);
  }

  put(pattern: string, handler: RouteHandler, options?: RouteOptions): this {
    return this.add('PUT', pattern, handler, options);
  }

  delete(pattern: string, handler: RouteHandler, options?: RouteOptions): this {
    return this.add('DELETE', pattern, handler, options);
  }

  add(
    method: string,
    pattern: string,
    handler: RouteHandler,
    options: RouteOptions = {},
  ): this {
    const { keys, regex } = compile(pattern);
    this.routes.push({
      method,
      pattern,
      keys,
      regex,
      handler,
      ttlMs:
        typeof options.ttlSeconds === 'number'
          ? options.ttlSeconds * 1000
          : this.defaultTtlMs,
    });
    return this;
  }

  /**
   * Match a request. Returns `null` when no path matches and `{ allow }` when
   * the path exists under other methods, so the caller can answer 404 vs 405.
   */
  match(
    method: string,
    pathname: string,
  ): RouteMatch | { allow: string[] } | null {
    const allow = new Set<string>();
    for (const route of this.routes) {
      const found = route.regex.exec(pathname);
      if (!found) continue;
      if (route.method !== method) {
        // HEAD is answered by the GET route; the body is dropped later.
        if (!(method === 'HEAD' && route.method === 'GET')) {
          allow.add(route.method);
          continue;
        }
      }
      const params: Record<string, string> = {};
      route.keys.forEach((key, index) => {
        params[key] = decodeURIComponent(found[index + 1] ?? '');
      });
      return { handler: route.handler, params, ttlMs: route.ttlMs };
    }
    return allow.size > 0 ? { allow: [...allow] } : null;
  }
}
