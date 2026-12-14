/**
 * The small vocabulary every route handler shares.
 *
 * Handlers are plain functions from a request context to a WHATWG `Response`,
 * so they can be unit-tested by calling them directly and never see Node's
 * `req`/`res`, Vercel's helpers or a bundler shim.
 */

export interface RouteContext {
  request: Request;
  /** Parsed request URL, including the query string. */
  url: URL;
  /** Path parameters from the route pattern (`/api/cards/:card`). */
  params: Readonly<Record<string, string>>;
  /** Decoded request body: parsed JSON for JSON requests, text otherwise. */
  body: unknown;
  /**
   * The body exactly as it arrived. Twitch signs the raw bytes of its webhook
   * calls, so the signature check needs them before any parsing.
   */
  raw?: string;
}

export type RouteHandler = (
  context: RouteContext,
) => Response | Promise<Response>;

/** An expected failure that the router turns into a JSON response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Read a required environment value or fail with a clear 503. */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new HttpError(503, `${name} is not configured`);
  }
  return value;
}

export function json(
  data: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...init.headers,
    },
  });
}

/**
 * A `Response` body from a Node `Buffer`.
 *
 * Node's Buffer is a Uint8Array, but its `ArrayBufferLike` flavour does not
 * satisfy the DOM `BodyInit` type, so binary bodies are copied through a plain
 * Uint8Array here rather than casting at every call site.
 */
export function bytes(body: Buffer): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(body.byteLength);
  copy.set(body);
  return copy;
}

export function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/**
 * A redirect that is never cached. OAuth callbacks need their `Set-Cookie`
 * headers kept, so they are appended after the response is built.
 */
export function redirect(location: string, cookies: string[] = []): Response {
  const response = new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store' },
  });
  for (const cookie of cookies) response.headers.append('set-cookie', cookie);
  return response;
}

/**
 * An SVG card. Cards are images, so they carry their own cache lifetime and the
 * disk cache can keep them past that for stale-while-revalidate.
 */
export function svg(
  markup: string,
  options: { status?: number; maxAge?: number } = {},
): Response {
  const headers: Record<string, string> = {
    'content-type': 'image/svg+xml; charset=utf-8',
  };
  if (typeof options.maxAge === 'number') {
    headers['cache-control'] = `public, max-age=${options.maxAge}`;
  }
  return new Response(markup, { status: options.status ?? 200, headers });
}

/** `?page=2` style values, trimmed and defaulted. */
export function queryValue(
  context: RouteContext,
  name: string,
  fallback = '',
): string {
  return (context.url.searchParams.get(name) ?? fallback).trim();
}
