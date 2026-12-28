import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// Not part of the entry point. Through `createRenditions`, nobody can say when a file arrives during a sweep.
import { FileCache } from './cache.js';
import { createFolder } from './test.shared.js';

let folder: Awaited<ReturnType<typeof createFolder>>;
let directory: string;

beforeEach(async () => {
  folder = await createFolder();
  directory = join(folder.directory, 'cache');
});
afterEach(() => folder.close());

/** The sizes of all files on the disk. */
const sizeOnDisk = async (): Promise<number> => {
  const files = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((one) => one.isFile());
  const sizes = await Promise.all(files.map(async (one) => (await stat(join(one.parentPath, one.name))).size));
  return sizes.reduce((sum, size) => sum + size, 0);
};

/** A cache with 200 files of 10 bytes, so that a sweep takes a while. */
const createFull = async (maxBytes: number): Promise<FileCache> => {
  await mkdir(join(directory, 'old'), { recursive: true });
  await Promise.all(
    Array.from({ length: 200 }, (_, at) => writeFile(join(directory, 'old', `0.1~${at}`), '0123456789')),
  );
  const cache = new FileCache(directory, maxBytes);
  await cache.setup();
  return cache;
};

describe('a file that arrives during a sweep', () => {
  it('is deleted as well if the cache is still full', async () => {
    const cache = await createFull(1);
    const from = await folder.write('new', Buffer.alloc(1000));
    // The sweep has listed the folders before the new one exists.
    const sweep = cache.sweep();
    await cache.add('sam', '0.1', 'new', from);
    await sweep;
    expect(await sizeOnDisk()).toBe(0);
    expect(cache.bytes).toBe(0);
  });

  it('is counted if there is room for it', async () => {
    const cache = await createFull(10_000);
    const from = await folder.write('new', Buffer.alloc(1000));
    const sweep = cache.sweep();
    await cache.add('sam', '0.1', 'new', from);
    await sweep;
    expect(await sizeOnDisk()).toBe(3000);
    expect(cache.bytes).toBe(3000);
  });

  it('is not counted any more if it was dropped', async () => {
    const cache = await createFull(10_000);
    await cache.add('sam', '0.1', 'new', await folder.write('new', Buffer.alloc(1000)));
    const sweep = cache.sweep();
    await cache.drop('sam');
    await sweep;
    expect(await sizeOnDisk()).toBe(2000);
    expect(cache.bytes).toBe(2000);
  });
});
