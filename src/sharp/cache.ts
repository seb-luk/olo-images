import { createHash } from 'node:crypto';
import { type FileHandle, mkdir, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ifExists } from './files.js';

/** A file of the cache that is open. Its stream has to be read to its end, or cancelled. */
export interface CachedFile {
  /** In bytes. */
  readonly size: number;
  readonly stream: ReadableStream<Uint8Array>;
}

const hour = 60 * 60 * 1000;

/** How much is left after files were deleted, so that this doesn't happen again with the next one. */
const share = 0.9;

/** Letters that can't be in a version, so that `0.1` isn't mistaken for the start of `0.10`. */
const separator = '~';

/**
 * Files that can be made again, in a folder with a limit. The least recently used go first.
 *
 * Only the sum of the sizes is in memory. When a file was used is its time on the disk.
 */
export class FileCache {
  readonly #directory: string;
  readonly #maxBytes: number;
  #bytes = 0;
  /** How many changes of files have begun, and how many of them aren't finished. */
  #begun = 0;
  #unfinished = 0;
  #sweeping: Promise<SweepResult> | undefined;

  constructor(directory: string, maxBytes: number) {
    this.#directory = directory;
    this.#maxBytes = maxBytes;
  }

  /** The size of all files. */
  get bytes(): number {
    return this.#bytes;
  }

  /** Whether files have to be deleted. */
  get isFull(): boolean {
    return this.#bytes > this.#maxBytes;
  }

  /** Measures what is there. */
  async setup(): Promise<void> {
    await mkdir(this.#directory, { recursive: true });
    this.#bytes = (await this.#list()).reduce((sum, { size }) => sum + size, 0);
  }

  /** A hash, because some disks ignore case, and because a name on a disk can't be as long as a path. */
  #folderOf(path: string): string {
    return join(this.#directory, createHash('sha256').update(path).digest('hex').slice(0, 32));
  }

  #fileOf(path: string, version: string, name: string): string {
    return join(this.#folderOf(path), `${version}${separator}${name}`);
  }

  /** Opens a file, and notes that it was used. `undefined` if it isn't there. */
  async read(path: string, version: string, name: string): Promise<CachedFile | undefined> {
    const file = await ifExists(open(this.#fileOf(path, version, name)));
    if (!file) return undefined;
    try {
      const { size, mtimeMs } = await file.stat();
      const now = Date.now();
      if (now - mtimeMs > hour) await touch(file, now);
      // It closes the file at the end, and also if it is cancelled.
      return { size, stream: Readable.toWeb(file.createReadStream()) as unknown as ReadableStream<Uint8Array> };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  /** Moves a complete file into the cache. */
  async add(path: string, version: string, name: string, from: string): Promise<number> {
    const { size } = await stat(from);
    await mkdir(this.#folderOf(path), { recursive: true });
    await this.#change(async () => {
      await rename(from, this.#fileOf(path, version, name));
      this.#bytes += size;
    });
    return size;
  }

  /** Deletes the files of a path, or only those of one version. */
  async drop(path: string, version?: string): Promise<void> {
    const folder = this.#folderOf(path);
    for (const name of (await ifExists(readdir(folder))) ?? []) {
      if (version === undefined || name.startsWith(`${version}${separator}`)) await this.#remove(join(folder, name));
    }
    if (version === undefined) await rm(folder, { recursive: true, force: true });
  }

  /** Deletes the files that weren't used for the longest time, until there is some room again. */
  sweep(): Promise<SweepResult> {
    this.#sweeping ??= this.#sweep().finally(() => {
      this.#sweeping = undefined;
    });
    return this.#sweeping;
  }

  async #sweep(): Promise<SweepResult> {
    let deleted = 0;
    // A file that is added meanwhile may be missing in the list. If the cache is still full then, it starts again.
    for (;;) {
      const begun = this.#begun;
      const wasQuiet = this.#unfinished === 0;
      const files = (await this.#list()).sort((a, b) => a.used - b.used);
      // Somebody may have deleted files by hand, so the sum on the disk counts, unless files changed during the list.
      const isExact = wasQuiet && begun === this.#begun;
      if (isExact) this.#bytes = files.reduce((sum, { size }) => sum + size, 0);
      if (!this.isFull) break;
      const before = deleted;
      for (const { file } of files) {
        if (this.#bytes <= this.#maxBytes * share) break;
        if (await this.#remove(file)) deleted += 1;
      }
      if (isExact && deleted === before) break;
    }
    return { deleted, size: this.#bytes };
  }

  /** Runs what adds or deletes a file, so that `#sweep` knows whether its list can be trusted. */
  async #change<T>(work: () => Promise<T>): Promise<T> {
    this.#begun += 1;
    this.#unfinished += 1;
    try {
      return await work();
    } finally {
      this.#unfinished -= 1;
    }
  }

  /** Whether it was there. */
  #remove(file: string): Promise<boolean> {
    return this.#change(async () => {
      const found = await ifExists(stat(file));
      // Somebody else may delete it at the same time, and only one of them may subtract it.
      const isDeleted = found && (await ifExists(unlink(file).then(() => true)));
      if (!isDeleted) return false;
      this.#bytes -= found.size;
      return true;
    });
  }

  async #list(): Promise<{ readonly file: string; readonly size: number; readonly used: number }[]> {
    const files = [];
    // One after the other: a process can open only some hundred files, and nobody waits for this.
    for (const folder of await readdir(this.#directory, { withFileTypes: true })) {
      if (!folder.isDirectory() || folder.name.startsWith('.')) continue;
      for (const name of (await ifExists(readdir(join(this.#directory, folder.name)))) ?? []) {
        const file = join(this.#directory, folder.name, name);
        const found = await ifExists(stat(file));
        if (found) files.push({ file, size: found.size, used: found.mtimeMs });
      }
    }
    return files;
  }
}

/** What `sweep` did. */
export interface SweepResult {
  readonly deleted: number;
  /** What is left. */
  readonly size: number;
}

const touch = async (file: FileHandle, now: number): Promise<void> => {
  await file.utimes(now / 1000, now / 1000);
};
