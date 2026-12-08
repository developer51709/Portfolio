/**
 * The only place that knows about sockets.
 *
 * Node's `IncomingMessage` becomes a standard `Request`, the app answers with a
 * standard `Response`, and this adapts it back: gzip for compressible bodies,
 * correct `content-length`, and no body for HEAD or 204/304.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { gzipSync } from 'node:zlib';
import type { App } from '../app.ts';

const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/svg)/i;

async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(', '));
  }

  const method = (req.method ?? 'GET').toUpperCase();
  const url = new URL(
    req.url ?? '/',
    `http://${req.headers.host ?? 'localhost'}`,
  );

  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    init.body = Buffer.concat(chunks);
  }

  return new Request(url, init);
}

async function send(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });

  const status = response.status;
  const bodyless = status === 204 || status === 304;
  let payload = bodyless
    ? Buffer.alloc(0)
    : Buffer.from(await response.arrayBuffer());

  const accepts = String(req.headers['accept-encoding'] ?? '');
  if (
    payload.length > 1024 &&
    !bodyless &&
    !headers['content-encoding'] &&
    COMPRESSIBLE.test(headers['content-type'] ?? '') &&
    /\bgzip\b/i.test(accepts)
  ) {
    payload = gzipSync(payload);
    headers['content-encoding'] = 'gzip';
    headers.vary = [headers.vary, 'Accept-Encoding'].filter(Boolean).join(', ');
  }

  if (!bodyless) headers['content-length'] = String(payload.length);
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' || bodyless ? undefined : payload);
}

export function createNodeServer(
  app: App,
  log: (message: string) => void,
): Server {
  return createServer((req, res) => {
    void (async () => {
      try {
        await send(req, res, await app.handle(await toRequest(req)));
      } catch (error) {
        log(`request failed: ${(error as Error).message}`);
        if (!res.headersSent) {
          res.writeHead(500, {
            'content-type': 'application/json; charset=utf-8',
          });
          res.end(JSON.stringify({ error: 'Internal error' }));
        } else {
          res.end();
        }
      }
    })();
  });
}
