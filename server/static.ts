/**
 * Static hosting for the built site in `dist/`.
 *
 * Hashed asset filenames are immutable; the app shell is revalidated on every
 * visit. Extensionless paths fall back to `index.html` so SPA routes such as
 * `/commissions` work from a cold URL.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { bytes } from './http/response.ts';

const MIME: Record<string, string> = {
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
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml',
};

interface FileRecord {
  mtimeMs: number;
  body: Buffer;
}

export class StaticFiles {
  private readonly records = new Map<string, FileRecord>();

  constructor(private readonly directory: string) {}

  private async read(file: string): Promise<FileRecord> {
    const info = await stat(file);
    const cached = this.records.get(file);
    if (cached && cached.mtimeMs === info.mtimeMs) return cached;
    const record = { mtimeMs: info.mtimeMs, body: await readFile(file) };
    this.records.set(file, record);
    return record;
  }

  /** Serve a file from `dist/`, or `null` when the path is not one. */
  async serve(pathname: string): Promise<Response | null> {
    const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
    const candidate = path.resolve(this.directory, relative);
    // Reject anything that resolves outside dist/ (encoded `../` included).
    if (
      candidate !== this.directory &&
      !candidate.startsWith(`${this.directory}${path.sep}`)
    ) {
      return null;
    }

    let file = candidate;
    try {
      let info = await stat(file);
      if (info.isDirectory()) {
        file = path.join(file, 'index.html');
        info = await stat(file);
      }
      const record = await this.read(file);
      const immutable =
        relative.startsWith('assets/') && /\.[a-z0-9]+$/i.test(relative);
      return new Response(bytes(record.body), {
        headers: {
          'content-type':
            MIME[path.extname(file).toLowerCase()] ??
            'application/octet-stream',
          'cache-control': immutable
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=0, must-revalidate',
        },
      });
    } catch {
      return null;
    }
  }

  /** The SPA shell, used by the history fallback. */
  async shell(): Promise<Response | null> {
    try {
      const record = await this.read(path.join(this.directory, 'index.html'));
      return new Response(bytes(record.body), {
        headers: {
          'content-type': MIME['.html'] ?? 'text/html; charset=utf-8',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return null;
    }
  }
}
