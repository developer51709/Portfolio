/**
 * The shared MongoDB connection and the collections that hold Nyxen's data.
 *
 * Everything that outlives a request or a restart lives in one database:
 * feature documents (settings, invoices, mail, git access, Twitch and stream
 * state), login sessions, and the API response cache. The connection string is
 * read from `MONGODB_URI`; `MONGODB_DB` can name the database when the URI does
 * not include one, otherwise its path names it and the default is `nyxen`.
 */
import { MongoClient, type Db } from 'mongodb';

export const DOCUMENTS_COLLECTION = 'documents';
export const CACHE_COLLECTION = 'cache_entries';
export const SESSIONS_COLLECTION = 'sessions';
export const META_COLLECTION = 'migration_meta';

export type StoredDocument<T extends object = Record<string, unknown>> = {
  _id: string;
  value: T;
  updatedAt: Date;
};

export type StoredCacheEntry = {
  _id: string;
  key: string;
  status: number;
  contentType: string;
  /** Base64 so binary responses (SVG cards, images) round-trip unchanged. */
  body: string;
  storedAt: number;
  expiresAt: number;
};

export type StoredSession<T extends { id: string } = { id: string }> = {
  _id: string;
  scope: string;
  sessionId: string;
  user: T;
  /** A Date so MongoDB's TTL index removes expired rows by itself. */
  expiresAt: Date;
};

const DEFAULT_DB_NAME = 'nyxen';

let activeClient: MongoClient | null = null;
let database: Db | null = null;
let ready: Promise<Db> | null = null;

/** The configured connection string, or an empty string when it is missing. */
export function mongoUri(): string {
  return process.env.MONGODB_URI?.trim() ?? '';
}

/** Database name from `MONGODB_DB`, then the URI path, then `nyxen`. */
export function databaseNameFromUri(uri: string): string {
  const explicit = process.env.MONGODB_DB?.trim();
  if (explicit) return explicit;
  try {
    const parsed = new URL(uri);
    const name = decodeURIComponent(
      parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '',
    );
    if (name) return name;
  } catch {
    // Not a URL the browser parser accepts; fall back to the default name.
  }
  return DEFAULT_DB_NAME;
}

/**
 * Connect once and reuse the connection. The first calls from concurrent
 * handlers share the same promise, so only one client is opened.
 */
export function connectMongo(
  uri: string = mongoUri(),
  explicitDatabase?: string,
): Promise<Db> {
  if (ready) return ready;
  if (!uri) {
    return Promise.reject(
      new Error(
        'MONGODB_URI is not set. Add your MongoDB connection string to the .env file.',
      ),
    );
  }
  const target = explicitDatabase?.trim() || databaseNameFromUri(uri);
  ready = (async () => {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 15_000,
    });
    await client.connect();
    activeClient = client;
    const db = client.db(target);
    // Expired sessions are removed by MongoDB itself.
    await db
      .collection(SESSIONS_COLLECTION)
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    database = db;
    return db;
  })().catch((error) => {
    ready = null;
    activeClient = null;
    database = null;
    throw error;
  });
  return ready;
}

/** The connected database, connecting on first use. */
export async function getDb(): Promise<Db> {
  if (database) return database;
  return connectMongo();
}

export async function closeMongo(): Promise<void> {
  const client = activeClient;
  activeClient = null;
  database = null;
  ready = null;
  if (client) await client.close();
}
