#!/usr/bin/env node
/**
 * One-time migration from the old local JSON data directory to MongoDB.
 *
 * `nyxen update` runs this after the MongoDB connection string is saved in
 * `.env`. The migration copies:
 *   - every `<name>.json` feature store to `documents/<name>`
 *   - admin, email and git sessions to `sessions`
 *   - every cached response under `cache/` to `cache_entries`
 *
 * It is idempotent: inserts use `$setOnInsert` so existing MongoDB data is
 * never replaced, and a marker in `migration_meta` makes later updates skip
 * the work. The old local files are left untouched as a backup.
 */
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Collection, Db } from 'mongodb';
import {
  CACHE_COLLECTION,
  DOCUMENTS_COLLECTION,
  META_COLLECTION,
  SESSIONS_COLLECTION,
  closeMongo,
  connectMongo,
  mongoUri,
  type StoredCacheEntry,
  type StoredDocument,
  type StoredSession,
} from './mongo.ts';

export const MIGRATION_MARKER = 'local-storage-v1';

const SESSION_FILES: Record<string, string> = {
  'admin-sessions.json': 'admin',
  'email-sessions.json': 'email',
  'git-sessions.json': 'git',
};

export interface MigrationCounts {
  documents: number;
  sessions: number;
  cacheEntries: number;
}

export interface MigrationResult {
  skipped: boolean;
  counts: MigrationCounts;
}

type Logger = (message: string) => void;

const log: Logger = (message) => console.log(`[migrate] ${message}`);

async function readJsonFile(
  file: string,
  write: Logger,
): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (error) {
    write(`skip ${file}: ${(error as Error).message}`);
    return null;
  }
}

async function listJsonFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listJsonFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      files.push(full);
    }
  }
  return files;
}

async function migrateSessions(
  sessions: Collection<StoredSession>,
  scope: string,
  parsed: {
    sessions?: Record<
      string,
      { user?: { id?: unknown }; expiresAt?: unknown } | undefined
    >;
  },
): Promise<number> {
  let migrated = 0;
  for (const [sessionId, entry] of Object.entries(parsed.sessions ?? {})) {
    const user = entry?.user;
    const expiresAt = Number(entry?.expiresAt);
    if (
      !user ||
      typeof user.id !== 'string' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    ) {
      continue;
    }
    const id = `${scope}:${sessionId}`;
    const result = await sessions.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          scope,
          sessionId,
          user: user as { id: string },
          expiresAt: new Date(expiresAt),
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount > 0) migrated += 1;
  }
  return migrated;
}

/**
 * Copy the local data directory into the database once. Exported so a test or
 * another script can call it directly with a connected database.
 */
export async function migrateLocalData(
  db: Db,
  dataDir: string,
  write: Logger = log,
): Promise<MigrationResult> {
  const meta = db.collection<{ _id: string; migratedAt?: Date }>(
    META_COLLECTION,
  );
  const marker = await meta.findOne({ _id: MIGRATION_MARKER });
  if (marker) {
    write('Local data was already migrated to MongoDB; nothing to do.');
    return {
      skipped: true,
      counts: { documents: 0, sessions: 0, cacheEntries: 0 },
    };
  }

  const counts: MigrationCounts = {
    documents: 0,
    sessions: 0,
    cacheEntries: 0,
  };
  const documents = db.collection<StoredDocument>(DOCUMENTS_COLLECTION);
  const sessions = db.collection<StoredSession>(SESSIONS_COLLECTION);

  let entries: Dirent[] = [];
  try {
    entries = await readdir(dataDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const file = path.join(dataDir, entry.name);
    const parsed = await readJsonFile(file, write);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      write(`skip ${entry.name}: not a JSON object`);
      continue;
    }

    const scope = SESSION_FILES[entry.name];
    if (scope) {
      const count = await migrateSessions(
        sessions,
        scope,
        parsed as {
          sessions?: Record<
            string,
            { user?: { id?: unknown }; expiresAt?: unknown } | undefined
          >;
        },
      );
      counts.sessions += count;
      write(`migrated ${entry.name} -> sessions/${scope} (${count} active)`);
      continue;
    }

    const id = entry.name.replace(/\.json$/i, '');
    const result = await documents.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          value: parsed as Record<string, unknown>,
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount > 0) counts.documents += 1;
    write(`migrated ${entry.name} -> documents/${id}`);
  }

  const cacheFiles = await listJsonFiles(path.join(dataDir, 'cache'));
  const cache = db.collection<StoredCacheEntry>(CACHE_COLLECTION);
  for (const file of cacheFiles) {
    const parsed = await readJsonFile(file, write);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      continue;
    const entry = parsed as Partial<StoredCacheEntry>;
    if (typeof entry.key !== 'string' || typeof entry.body !== 'string')
      continue;
    const id = createHash('sha256').update(entry.key).digest('hex');
    const result = await cache.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          key: entry.key,
          status: Number(entry.status ?? 200),
          contentType:
            typeof entry.contentType === 'string'
              ? entry.contentType
              : 'application/octet-stream',
          body: entry.body,
          storedAt: Number(entry.storedAt ?? 0),
          expiresAt: Number(entry.expiresAt ?? 0),
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount > 0) counts.cacheEntries += 1;
  }
  if (cacheFiles.length > 0) {
    write(
      `migrated ${counts.cacheEntries} cache entries from ${cacheFiles.length} files`,
    );
  }

  await meta.updateOne(
    { _id: MIGRATION_MARKER },
    { $set: { migratedAt: new Date(), source: dataDir, counts } },
    { upsert: true },
  );
  write(
    `Done: ${counts.documents} documents, ${counts.sessions} sessions, ${counts.cacheEntries} cache entries.`,
  );
  return { skipped: false, counts };
}

async function main(): Promise<void> {
  const dataDir = path.resolve(
    process.argv[2] ?? process.env.DATA_DIR ?? '/var/lib/nyxen',
  );
  if (!mongoUri()) {
    console.error('[migrate] MONGODB_URI is not set');
    process.exitCode = 1;
    return;
  }
  try {
    const db = await connectMongo();
    await migrateLocalData(db, dataDir);
  } catch (error) {
    console.error(`[migrate] failed: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    await closeMongo().catch(() => undefined);
  }
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  await main();
}
