/**
 * The response cache, stored in the `cache_entries` collection in MongoDB.
 *
 * It survives restarts, so the VM answers from the database instead of waiting
 * on GitHub, Spotify, Twitch or the social scrapers — and it keeps working when
 * those upstreams are slow or down. Entries are keyed by the SHA-256 hash of
 * the route+query, the same key the old JSON files used.
 */
import { createHash } from 'node:crypto';
import { CACHE_COLLECTION, getDb, type StoredCacheEntry } from '../mongo.ts';

export interface CachedResponse {
  status: number;
  contentType: string;
  body: Buffer;
  storedAt: number;
  expiresAt: number;
}

export class ResponseCache {
  private id(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }

  async read(key: string): Promise<CachedResponse | null> {
    try {
      const db = await getDb();
      const entry = await db
        .collection<StoredCacheEntry>(CACHE_COLLECTION)
        .findOne({ _id: this.id(key) });
      if (!entry || entry.key !== key || typeof entry.body !== 'string') {
        return null;
      }
      return {
        status: Number(entry.status ?? 200),
        contentType: entry.contentType ?? 'application/octet-stream',
        body: Buffer.from(entry.body, 'base64'),
        storedAt: Number(entry.storedAt ?? 0),
        expiresAt: Number(entry.expiresAt ?? 0),
      };
    } catch (error) {
      console.error(
        `Could not read cache entry ${key}:`,
        (error as Error).message,
      );
      return null;
    }
  }

  /** Drop one key, so an edit that changes its output shows on the next fetch. */
  async remove(key: string): Promise<void> {
    try {
      const db = await getDb();
      await db
        .collection<StoredCacheEntry>(CACHE_COLLECTION)
        .deleteOne({ _id: this.id(key) });
    } catch (error) {
      console.error(
        `Could not remove cache entry ${key}:`,
        (error as Error).message,
      );
    }
  }

  async write(
    key: string,
    response: { status: number; contentType: string; body: Buffer },
    ttlMs: number,
  ): Promise<void> {
    const storedAt = Date.now();
    const id = this.id(key);
    const entry: StoredCacheEntry = {
      _id: id,
      key,
      status: response.status,
      contentType: response.contentType,
      body: response.body.toString('base64'),
      storedAt,
      expiresAt: storedAt + ttlMs,
    };
    const db = await getDb();
    await db
      .collection<StoredCacheEntry>(CACHE_COLLECTION)
      .replaceOne({ _id: id }, entry, { upsert: true });
  }
}
