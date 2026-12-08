/**
 * A tiny atomic JSON store on the VM's persistent disk.
 *
 * Settings are written from the admin page while the site is serving, so writes
 * go to a temporary file and are renamed into place: a reader never sees a
 * half-written document. Files are created owner-only (0600) because the secrets
 * store lives next to the settings.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class JsonStore<T extends object> {
  constructor(
    private readonly file: string,
    private readonly defaults: T,
  ) {}

  async read(): Promise<T> {
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<T>;
      return { ...this.defaults, ...parsed };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(
          `Could not read ${this.file}, using defaults:`,
          (error as Error).message,
        );
      }
      return { ...this.defaults };
    }
  }

  async write(value: T): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporary, this.file);
  }

  /** Read, change and write in one step. */
  async update(change: (current: T) => T): Promise<T> {
    const next = change(await this.read());
    await this.write(next);
    return next;
  }
}
