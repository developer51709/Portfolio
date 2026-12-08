#!/usr/bin/env node
/**
 * Nyxen host — serves the whole site from the Ubuntu VM.
 *
 *   /            the built SPA in dist/, with a history fallback so `/commissions`
 *                and `/terms` load straight from a cold URL
 *   /api/*       the handlers in api/, bundled into dist-api/ by
 *                scripts/build-api.mjs and run in-process (no Vercel)
 *   /health      liveness plus cache counters
 *
 * GET API responses are cached on the VM's persistent disk, so visitors after
 * the first one are served from the machine instead of waiting on GitHub,
 * Spotify or Twitch. The cache survives restarts and reboots.
 *
 * Configuration comes from the environment; see host/.env.example.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const env = process.env;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const config = {
  host: env.HOST ?? '127.0.0.1',
  port: Number(env.PORT ?? 8787),
  dataDir: env.DATA_DIR ?? '/var/lib/nyxen',
  distDir: env.DIST_DIR ?? path.join(root, 'dist'),
  apiDir: env.API_DIR ?? path.join(root, 'dist-api'),
  allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  defaultTtlMs: Number(env.CACHE_TTL_SECONDS ?? 60) * 1000,
  staleTtlMs: Number(env.STALE_TTL_SECONDS ?? 21600) * 1000,
  maxBodyBytes: Number(env.MAX_UPSTREAM_BYTES ?? 4000000),
};

const cacheDir = path.join(config.dataDir, 'cache');
const stats = {
  cacheHits: 0,
  cacheStale: 0,
  cacheMisses: 0,
  apiErrors: 0,
  staticFiles: 0,
};

/** Per-route time-to-live: how long a cached body is served without a refresh. */
const TTL_RULES = [
  [/^\/api\/github-contributions\b/, 6 * 60 * 60 * 1000],
  [/^\/api\/github-stats\b/, 15 * 60 * 1000],
  [/^\/api\/cards(\/|$)/, 15 * 60 * 1000],
  [/^\/api\/social-profile\b/, 2 * 60 * 1000],
  [/^\/api\/spotify-user\b/, 30 * 60 * 1000],
];

const ttlFor = (pathname) => {
  for (const [pattern, ttl] of TTL_RULES) {
    if (pattern.test(pathname)) return ttl;
  }
  return config.defaultTtlMs;
};

const log = (message, extra) =>
  console.log(
    `${new Date().toISOString()} ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}`,
  );

// --- Disk cache ------------------------------------------------------------

const cacheFile = (key) => {
  const hash = createHash('sha256').update(key).digest('hex');
  return path.join(cacheDir, hash.slice(0, 2), `${hash}.json`);
};

async function readEntry(key) {
  try {
    const raw = await readFile(cacheFile(key), 'utf8');
    const entry = JSON.parse(raw);
    if (entry?.key !== key || typeof entry.body !== 'string') return null;
    return entry;
  } catch {
    return null;
  }
}

async function writeEntry(entry) {
  const file = cacheFile(entry.key);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(entry));
  await rename(tmp, file);
}

// --- Vercel-style request/response shim ------------------------------------

/**
 * Collects a handler's response so it can be cached before it is sent. Mirrors
 * the helpers `@vercel/node` adds: `status()`, `json()`, `send()`, `redirect()`
 * and `writeHead()`.
 */
class CapturedResponse {
  constructor() {
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.finished = false;
  }

  status(code) {
    this.statusCode = code;
    return this;
  }

  setHeader(name, value) {
    this.headers[String(name).toLowerCase()] = value;
    return this;
  }

  getHeader(name) {
    return this.headers[String(name).toLowerCase()];
  }

  removeHeader(name) {
    delete this.headers[String(name).toLowerCase()];
  }

  writeHead(code, headers = {}) {
    this.statusCode = code;
    for (const [name, value] of Object.entries(headers)) {
      this.setHeader(name, value);
    }
    return this;
  }

  write(chunk) {
    if (chunk) this.chunks.push(Buffer.from(chunk));
    return true;
  }

  end(chunk) {
    if (chunk) this.write(chunk);
    this.finished = true;
    return this;
  }

  json(data) {
    if (!this.getHeader('content-type')) {
      this.setHeader('content-type', 'application/json; charset=utf-8');
    }
    this.end(Buffer.from(JSON.stringify(data)));
    return this;
  }

  send(data) {
    if (data && typeof data === 'object' && !Buffer.isBuffer(data)) {
      return this.json(data);
    }
    if (!this.getHeader('content-type')) {
      this.setHeader('content-type', 'text/html; charset=utf-8');
    }
    this.end(Buffer.isBuffer(data) || typeof data === 'string' ? data : '');
    return this;
  }

  redirect(location) {
    this.status(302).setHeader('location', location).end();
    return this;
  }

  body() {
    return Buffer.concat(this.chunks);
  }
}

/**
 * Node request plus Vercel's `req.query` and `req.body`, which the handlers use.
 */
async function shimRequest(req, url) {
  const query = {};
  for (const [key, value] of url.searchParams) query[key] = value;
  req.query = query;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > config.maxBodyBytes) break;
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    const type = String(req.headers['content-type'] ?? '');
    if (type.includes('application/json')) {
      try {
        req.body = raw ? JSON.parse(raw) : {};
      } catch {
        req.body = raw;
      }
    } else {
      req.body = raw;
    }
  }

  return req;
}

// --- API handlers ----------------------------------------------------------

const handlers = new Map();

async function loadHandler(name) {
  if (handlers.has(name)) return handlers.get(name);
  const file = path.join(config.apiDir, `${name}.mjs`);
  const module = await import(pathToFileURL(file).href);
  const handler = module.default;
  if (typeof handler !== 'function') {
    throw new Error(`${file} has no default handler`);
  }
  handlers.set(name, handler);
  return handler;
}

/** Maps /api/<route> to its handler and query, mirroring the Vercel rewrites. */
function resolveApiRoute(pathname, url) {
  const match = /^\/api\/cards\/([^/]+)\/?$/.exec(pathname);
  if (match) {
    url.searchParams.set('card', match[1]);
    return { name: 'cards' };
  }
  const single = /^\/api\/([a-z0-9-]+)\/?$/i.exec(pathname);
  return single ? { name: single[1] } : null;
}

async function runApi(req, res, url, route) {
  const handler = await loadHandler(route.name);
  const captured = new CapturedResponse();
  const shim = await shimRequest(req, url);

  await handler(shim, captured);

  const body = captured.body();
  if (captured.statusCode >= 500) stats.apiErrors += 1;

  return {
    status: captured.statusCode,
    headers: captured.headers,
    body,
    cacheable:
      (req.method === 'GET' || req.method === 'HEAD') &&
      captured.statusCode === 200 &&
      body.length > 0 &&
      body.length <= config.maxBodyBytes,
  };
}

const inflight = new Map();

async function fetchApiCached(req, res, url, route, key) {
  if (inflight.has(key)) {
    const result = await inflight.get(key);
    return result;
  }

  const task = runApi(req, res, url, route).catch((error) => {
    stats.apiErrors += 1;
    log('api handler failed', { route: route.name, error: error.message });
    return null;
  });

  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

// --- Responses -------------------------------------------------------------

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  if (config.allowedOrigins.length === 0) {
    return { 'access-control-allow-origin': origin, vary: 'Origin' };
  }
  return config.allowedOrigins.includes(origin)
    ? { 'access-control-allow-origin': origin, vary: 'Origin' }
    : {};
}

function sendBuffer(req, res, { status, headers, body, maxAge }) {
  const finalHeaders = { ...headers, ...corsHeaders(req) };
  let payload = body;
  const accepts = String(req.headers['accept-encoding'] ?? '');
  const compressible =
    /^(text\/|application\/(json|xml|javascript)|image\/svg)/i.test(
      String(finalHeaders['content-type'] ?? ''),
    );

  if (
    payload.length > 1024 &&
    compressible &&
    /\bgzip\b/i.test(accepts) &&
    !finalHeaders['content-encoding']
  ) {
    payload = gzipSync(payload);
    finalHeaders['content-encoding'] = 'gzip';
    finalHeaders.vary = 'Accept-Encoding';
  }

  if (typeof maxAge === 'number') {
    finalHeaders['cache-control'] =
      `public, max-age=${Math.max(0, Math.floor(maxAge))}, stale-while-revalidate=${Math.floor(config.staleTtlMs / 1000)}`;
  }
  finalHeaders['content-length'] = payload.length;

  res.writeHead(status, finalHeaders);
  res.end(req.method === 'HEAD' ? undefined : payload);
}

function sendJson(req, res, status, payload) {
  sendBuffer(req, res, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: Buffer.from(JSON.stringify(payload)),
    maxAge: 0,
  });
}

// --- Static site -----------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml',
};

const gzipCache = new Map();

async function readStatic(file) {
  const info = await stat(file);
  const cached = gzipCache.get(file);
  if (cached && cached.mtimeMs === info.mtimeMs) return cached;

  const raw = await readFile(file);
  const record = {
    mtimeMs: info.mtimeMs,
    raw,
    gzipped: gzipSync(raw),
  };
  gzipCache.set(file, record);
  return record;
}

async function serveFile(req, res, pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  const candidate = path.resolve(config.distDir, relative);
  const inside =
    candidate === config.distDir ||
    candidate.startsWith(`${config.distDir}${path.sep}`);
  if (!inside) return false;

  let file = candidate;
  let info = null;
  try {
    info = await stat(file);
    if (info.isDirectory()) {
      file = path.join(file, 'index.html');
      info = await stat(file);
    }
  } catch {
    return false;
  }

  const record = await readStatic(file);
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] ?? 'application/octet-stream';
  const immutable =
    relative.startsWith('assets/') && /\.[a-z0-9]+$/i.test(relative);
  const accepts = String(req.headers['accept-encoding'] ?? '');
  const useGzip = record.raw.length > 1024 && /\bgzip\b/i.test(accepts);
  const body = useGzip ? record.gzipped : record.raw;

  const headers = {
    'content-type': type,
    'content-length': body.length,
    'cache-control': immutable
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate',
  };
  if (useGzip) {
    headers['content-encoding'] = 'gzip';
    headers.vary = 'Accept-Encoding';
  }

  stats.staticFiles += 1;
  res.writeHead(200, headers);
  // Send the bytes the headers describe: `body` is the gzipped copy when
  // content-encoding says so, so streaming the file instead would corrupt it.
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

// --- Request handling ------------------------------------------------------

async function handle(req, res) {
  const url = new URL(
    req.url ?? '/',
    `http://${req.headers.host ?? 'localhost'}`,
  );

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...corsHeaders(req),
      'access-control-allow-methods': 'GET, HEAD, OPTIONS, POST',
      'access-control-allow-headers': 'Accept, Content-Type',
      'access-control-max-age': '86400',
    });
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    sendJson(req, res, 200, {
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      cache: stats,
      routes: { static: config.distDir, api: config.apiDir },
    });
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    const route = resolveApiRoute(url.pathname, url);
    if (!route) {
      sendJson(req, res, 404, { error: 'Unknown API route' });
      return;
    }

    const cacheableMethod = req.method === 'GET' || req.method === 'HEAD';
    const key = `${url.pathname}${url.search}`;
    const now = Date.now();

    if (cacheableMethod) {
      const entry = await readEntry(key);
      if (entry) {
        const fresh = now < entry.expiresAt;
        if (fresh) stats.cacheHits += 1;
        else {
          stats.cacheStale += 1;
          if (now - entry.storedAt < config.staleTtlMs) {
            // Serve the stale copy and refresh behind the response.
            void fetchApiCached(req, res, url, route, key).then(
              async (result) => {
                if (!result?.cacheable) return;
                await writeEntry({
                  key,
                  status: result.status,
                  contentType:
                    String(result.headers['content-type'] ?? '') ||
                    'application/octet-stream',
                  body: result.body.toString('base64'),
                  storedAt: Date.now(),
                  expiresAt: Date.now() + ttlFor(url.pathname),
                });
              },
            );
          }
        }
        sendBuffer(req, res, {
          status: entry.status,
          headers: {
            'content-type': entry.contentType,
            'x-cache': fresh ? 'HIT' : 'STALE',
          },
          body: Buffer.from(entry.body, 'base64'),
          maxAge: Math.max(0, Math.floor((entry.expiresAt - now) / 1000)),
        });
        return;
      }

      stats.cacheMisses += 1;
    }

    const result = await fetchApiCached(req, res, url, route, key);
    if (!result) {
      sendJson(req, res, 502, { error: 'API handler failed' });
      return;
    }

    if (result.cacheable) {
      const createdAt = Date.now();
      await writeEntry({
        key,
        status: result.status,
        contentType:
          String(result.headers['content-type'] ?? '') ||
          'application/octet-stream',
        body: result.body.toString('base64'),
        storedAt: createdAt,
        expiresAt: createdAt + ttlFor(url.pathname),
      });
    }

    sendBuffer(req, res, {
      status: result.status,
      headers: {
        ...result.headers,
        'x-cache': cacheableMethod ? 'MISS' : 'BYPASS',
      },
      body: result.body,
      maxAge: result.cacheable
        ? Math.floor(ttlFor(url.pathname) / 1000)
        : undefined,
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(req, res, 405, { error: 'Method not allowed' });
    return;
  }

  if (await serveFile(req, res, url.pathname)) return;

  // History fallback: extensionless paths are SPA routes (`/commissions`,
  // `/terms`), so answer with the app shell instead of a 404.
  if (!path.extname(url.pathname)) {
    const index = path.join(config.distDir, 'index.html');
    try {
      const record = await readStatic(index);
      res.writeHead(200, {
        'content-type': MIME['.html'],
        'cache-control': 'no-cache',
        'content-length': record.raw.length,
      });
      res.end(req.method === 'HEAD' ? undefined : record.raw);
      return;
    } catch {
      /* fall through to the 404 */
    }
  }

  sendJson(req, res, 404, { error: 'Not found' });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    log('request failed', { url: req.url, error: error.message });
    if (!res.headersSent) sendJson(req, res, 500, { error: 'Internal error' });
    else res.end();
  });
});

server.listen(config.port, config.host, () => {
  log('nyxen host listening', {
    host: config.host,
    port: config.port,
    dist: config.distDir,
    api: config.apiDir,
    dataDir: config.dataDir,
  });
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    log('shutting down', { signal });
    server.close(() => process.exit(0));
  });
}
