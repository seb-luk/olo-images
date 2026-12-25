import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

/** The result, or `undefined` if a file or folder doesn't exist. */
export const ifExists = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ENOENT') return undefined;
    throw error;
  }
};

/** A folder for files that are needed only for a moment, or that aren't complete yet. */
export class TemporaryFolder {
  readonly #folder: string;

  constructor(directory: string) {
    this.#folder = join(directory, '.temporary');
  }

  /** Creates the folder, and deletes what a crash has left. */
  async setup(): Promise<void> {
    await rm(this.#folder, { recursive: true, force: true });
    await mkdir(this.#folder, { recursive: true });
  }

  /** Calls a function with the path of a new file, and deletes the file afterwards if it is still there. */
  async use<T>(work: (path: string) => Promise<T>): Promise<T> {
    const path = join(this.#folder, randomUUID());
    try {
      return await work(path);
    } finally {
      await rm(path, { force: true });
    }
  }
}

/** Writes a stream to a new file without keeping it in memory. */
export const writeStream = (path: string, stream: ReadableStream<Uint8Array>): Promise<void> =>
  pipeline(Readable.fromWeb(stream as NodeReadableStream), createWriteStream(path, { flags: 'wx' }));
