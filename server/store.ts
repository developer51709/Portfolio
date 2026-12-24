/**
 * A small document store backed by MongoDB.
 *
 * Each store keeps one document in the `documents` collection, keyed by its
 * logical name (the old JSON file name without `.json`). `read` merges the
 * stored value over the defaults, so a document written before a new field
 * existed still loads with that field filled in. `update` reads, changes and
 * writes in one step, matching the old file store's read-modify-write model.
 */
import path from 'node:path';
import { DOCUMENTS_COLLECTION, getDb, type StoredDocument } from './mongo.ts';

export class JsonStore<T extends object> {
  private readonly id: string;

  constructor(
    file: string,
    private readonly defaults: T,
  ) {
    this.id = path.basename(file).replace(/\.json$/i, '');
  }

  async read(): Promise<T> {
    try {
      const db = await getDb();
      const document = await db
        .collection<StoredDocument<T>>(DOCUMENTS_COLLECTION)
        .findOne({ _id: this.id });
      if (
        !document ||
        !document.value ||
        typeof document.value !== 'object' ||
        Array.isArray(document.value)
      ) {
        return { ...this.defaults };
      }
      return { ...this.defaults, ...document.value };
    } catch (error) {
      console.error(
        `Could not read MongoDB document ${this.id}, using defaults:`,
        (error as Error).message,
      );
      return { ...this.defaults };
    }
  }

  async write(value: T): Promise<void> {
    const db = await getDb();
    await db
      .collection<StoredDocument<T>>(DOCUMENTS_COLLECTION)
      .updateOne(
        { _id: this.id },
        { $set: { value, updatedAt: new Date() } },
        { upsert: true },
      );
  }

  /** Read, change and write in one step. */
  async update(change: (current: T) => T): Promise<T> {
    const next = change(await this.read());
    await this.write(next);
    return next;
  }
}
