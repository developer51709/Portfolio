/**
 * The response cache: one JSON file per route+query under DATA_DIR/cache.
 *
 * It survives restarts and reboots, so the VM answers from disk instead of
 * waiting on GitHub, Spotify, Twitch or the social scrapers — and it keeps
 * working when those upstreams are slow or down.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface CacheEntry {
  key: string;
  status: number;
  contentType: string;
  /** Base64 so binary responses (SVG cards, images) round-trip unchanged. */
  body: string;
  storedAt: number;
  expiresAt: number;
}

export interface CachedResponse {
  status: number;
  contentType: string;
  body: Buffer;
  storedAt: number;
  expiresAt: number;
}

export class ResponseCache {
  constructor(private readonly directory: string) {}

  private file(key: string): string {
    const hash = createHash('sha256').update(key).digest('hex');
    return path.join(this.directory, hash.slice(0, 2), `${hash}.json`);
  }

  async read(key: string): Promise<CachedResponse | null> {
    try {
      const raw = await readFile(this.file(key), 'utf8');
      const entry = JSON.parse(raw) as Partial<CacheEntry>;
      if (entry.key !== key || typeof entry.body !== 'string') return null;
      return {
        status: Number(entry.status ?? 200),
        contentType: entry.contentType ?? 'application/octet-stream',
        body: Buffer.from(entry.body, 'base64'),
        storedAt: Number(entry.storedAt ?? 0),
        expiresAt: Number(entry.expiresAt ?? 0),
      };
    } catch {
      return null;
    }
  }

  /** Drop one key, so an edit that changes its output shows on the next fetch. */
  async remove(key: string): Promise<void> {
    try {
      await unlink(this.file(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(
          `Could not remove cache entry ${key}:`,
          (error as Error).message,
        );
      }
    }
  }

  async write(
    key: string,
    response: { status: number; contentType: string; body: Buffer },
    ttlMs: number,
  ): Promise<void> {
    const file = this.file(key);
    await mkdir(path.dirname(file), { recursive: true });
    const storedAt = Date.now();
    const entry: CacheEntry = {
      key,
      status: response.status,
      contentType: response.contentType,
      body: response.body.toString('base64'),
      storedAt,
      expiresAt: storedAt + ttlMs,
    };
    // Write then rename so a crashed write never leaves a half-read entry.
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(entry));
    await rename(temporary, file);
  }
}
