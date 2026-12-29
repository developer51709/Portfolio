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
  private queue: Promise<void> = Promise.resolve();

  constructor(
    file: string,
    private readonly defaults: T,
  ) {
    this.id = path.basename(file).replace(/\.json$/i, '');
  }

  /**
   * Read the document and throw when MongoDB cannot be reached. Write paths
   * must use this so a failed read is never mistaken for an empty document.
   */
  async readStrict(): Promise<T> {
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
  }

  async read(): Promise<T> {
    try {
      return await this.readStrict();
    } catch (error) {
      console.error(
        `Could not read MongoDB document ${this.id}, using defaults:`,
        (error as Error).message,
      );
      return { ...this.defaults };
    }
  }

  /** Run writes for this store one at a time, so updates cannot overwrite each other. */
  private enqueue<R>(task: () => Promise<R>): Promise<R> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async writeNow(value: T): Promise<void> {
    const db = await getDb();
    await db
      .collection<StoredDocument<T>>(DOCUMENTS_COLLECTION)
      .updateOne(
        { _id: this.id },
        { $set: { value, updatedAt: new Date() } },
        { upsert: true },
      );
  }

  async write(value: T): Promise<void> {
    return this.enqueue(() => this.writeNow(value));
  }

  /**
   * Read, change and write in one step. A failed read throws before anything
   * is written, and concurrent updates queue instead of clobbering each other.
   */
  async update(change: (current: T) => T): Promise<T> {
    return this.enqueue(async () => {
      const next = change(await this.readStrict());
      await this.writeNow(next);
      return next;
    });
  }
}
