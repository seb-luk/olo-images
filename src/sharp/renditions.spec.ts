import { mkdir, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger, memoryOutput } from 'olo-logger';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineImages } from '../index.js';
import { createRenditions, type ImageSource, inspectImage, type RenditionsOptions } from './index.js';
import { blue, colorAt, createFolder, green, readAll, red, stripes, toStream } from './test.shared.js';

const Images = defineImages({ ratios: ['1x1', '2x1'], widths: { step: 50, max: 500 } });
const base = { ratio: '1x1', focus: 'center', width: 100, quality: 'medium', format: 'jpg' } as const;

let folder: Awaited<ReturnType<typeof createFolder>>;
let cache: string;

beforeEach(async () => {
  folder = await createFolder();
  cache = join(folder.directory, 'cache');
});
afterEach(() => folder.close());

const create = async (options: Partial<RenditionsOptions<'1x1' | '2x1'>> = {}) => {
  const renditions = createRenditions({ images: Images, directory: cache, maxBytes: 1e9, ...options });
  await renditions.setup();
  return renditions;
};

/** Red, green and blue side by side. */
const createSource = async (
  image = stripes([red, green, blue], 600, 200).png(),
  more: Partial<ImageSource> = {},
): Promise<ImageSource & { readonly open: ReturnType<typeof vi.fn<() => Promise<ReadableStream<Uint8Array>>>> }> => {
  const path = await folder.write('original', await image.toBuffer());
  return { path: 'sam', version: '0.1', ...(await inspectImage(path)), ...more, open: vi.fn(() => toStream(path)) };
};

/** All files of the cache, without the folder names. */
const list = async (): Promise<string[]> =>
  (await readdir(cache, { recursive: true, withFileTypes: true }))
    .filter((one) => one.isFile())
    .map(({ name }) => name)
    .sort();

type Read = Awaited<ReturnType<Awaited<ReturnType<typeof create>>['read']>>;
const contentOf = async (file: Read): Promise<Uint8Array> => readAll((file as NonNullable<Read>).stream);

describe('read', () => {
  it.each([
    ['avif', 'image/avif', 'heif'],
    ['webp', 'image/webp', 'webp'],
    ['jpg', 'image/jpeg', 'jpeg'],
  ] as const)('makes %s', async (format, mediaType, name) => {
    const renditions = await create();
    const file = await renditions.read(await createSource(), { ...base, format });
    expect(file).toMatchObject({ mediaType });
    const content = await contentOf(file);
    expect(content.length).toBe(file?.size);
    expect(await sharp(content).metadata()).toMatchObject({ format: name, width: 100, height: 100 });
  });

  it('keeps the focus in view', async () => {
    const renditions = await create();
    const source = await createSource(undefined, { foci: { left: [0, 0.5], right: [0.9, 0.5] } });
    const colorOf = async (focus: string) =>
      colorAt(await contentOf(await renditions.read(source, { ...base, focus })), 50, 50);
    expect(await colorOf('left')).toBe('red');
    expect(await colorOf('center')).toBe('green');
    expect(await colorOf('right')).toBe('blue');
    expect(await renditions.read(source, { ...base, focus: 'other' })).toBeUndefined();
  });

  it('chooses the crop with the most detail with `auto`', async () => {
    const noise = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: '#888',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .png()
      .toBuffer();
    const image = stripes([red], 600, 200)
      .composite([{ input: noise, left: 400, top: 0 }])
      .png();
    const renditions = await create();
    const content = await contentOf(await renditions.read(await createSource(image), { ...base, focus: 'auto' }));
    const { channels } = await sharp(content).stats();
    expect(await sharp(content).metadata()).toMatchObject({ width: 100, height: 100 });
    // Plain red would have no green at all.
    expect(channels[1]?.mean).toBeGreaterThan(90);
  });

  it('turns a photo upright before it crops', async () => {
    const renditions = await create();
    // Turned clockwise, the left side is at the top.
    const source = await createSource(stripes([red, green, blue], 600, 200).withMetadata({ orientation: 6 }).jpeg(), {
      foci: { top: [0.5, 0] },
    });
    expect(source).toMatchObject({ width: 200, height: 600 });
    const whole = await contentOf(await renditions.read(source, { ...base, ratio: 'original' }));
    expect(await sharp(whole).metadata()).toMatchObject({ width: 100, height: 300 });
    expect(await colorAt(whole, 50, 20)).toBe('red');
    expect(await colorAt(await contentOf(await renditions.read(source, { ...base, focus: 'top' })), 50, 50)).toBe(
      'red',
    );
  });

  it('never enlarges, and makes such a rendition once', async () => {
    const renditions = await create();
    const source = await createSource(stripes([red], 120, 80).png());
    for (const width of [150, 200, 500]) {
      const content = await contentOf(await renditions.read(source, { ...base, ratio: 'original', width }));
      expect(await sharp(content).metadata()).toMatchObject({ width: 120, height: 80 });
    }
    expect(source.open).toHaveBeenCalledTimes(1);
  });

  it('puts white behind a transparent image in JPEG, and keeps it transparent in the other formats', async () => {
    const renditions = await create();
    const empty = sharp({ create: { width: 100, height: 100, channels: 4, background: '#0000' } }).png();
    const source = await createSource(empty);
    expect(await colorAt(await contentOf(await renditions.read(source, base)), 50, 50)).toBe('white');
    for (const format of ['webp', 'avif'] as const) {
      const content = await contentOf(await renditions.read(source, { ...base, format }));
      expect((await sharp(content).metadata()).hasAlpha).toBe(true);
    }
  });

  it('leaves out all metadata', async () => {
    const renditions = await create();
    const photo = stripes([red], 100, 100)
      .withExif({ IFD0: { Copyright: 'sam' } })
      .withIccProfile('p3')
      .jpeg();
    const source = await createSource(photo);
    const metadata = await sharp(await contentOf(await renditions.read(source, base))).metadata();
    expect([metadata.exif, metadata.icc, metadata.xmp, metadata.iptc]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('uses better numbers for a better quality', async () => {
    const renditions = await create();
    const noise = sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: '#888',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    }).png();
    const source = await createSource(noise);
    for (const format of ['avif', 'webp', 'jpg'] as const) {
      const sizes = [];
      for (const quality of ['low', 'medium', 'high'] as const) {
        const file = await renditions.read(source, { ...base, format, quality });
        await file?.stream.cancel();
        sizes.push(file?.size ?? 0);
      }
      expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
      expect(new Set(sizes).size).toBe(3);
    }
  });
});

describe('readOriginal', () => {
  it.each(['jpeg', 'png', 'webp', 'avif'] as const)(
    'keeps type, size and colours of %s, but nothing else',
    async (format) => {
      const renditions = await create();
      const image = stripes([red, green], 60, 40)
        .withExif({ IFD0: { Copyright: 'sam' }, IFD3: { GPSLatitude: '47/1 0/1 0/1' } })
        .withIccProfile('p3');
      const source = await createSource(image[format]());
      const file = await renditions.readOriginal(source);
      expect(file?.mediaType).toBe(`image/${format}`);
      const metadata = await sharp(await contentOf(file)).metadata();
      expect(metadata).toMatchObject({ width: 60, height: 40, icc: expect.anything() });
      expect([metadata.exif, metadata.xmp]).toEqual([undefined, undefined]);
    },
  );

  it('is upright', async () => {
    const renditions = await create();
    const source = await createSource(stripes([red, blue], 60, 40).withMetadata({ orientation: 6 }).jpeg());
    const content = await contentOf(await renditions.readOriginal(source));
    expect(await sharp(content).metadata()).toMatchObject({ width: 40, height: 60 });
    expect(await colorAt(content, 20, 10)).toBe('red');
  });
});

describe('the cache', () => {
  it('makes a rendition once, also if many ask for it at the same time', async () => {
    const renditions = await create();
    const source = await createSource();
    const files = await Promise.all(Array.from({ length: 10 }, () => renditions.read(source, base)));
    const contents = await Promise.all(files.map(contentOf));
    expect(new Set(contents.map((content) => content.length)).size).toBe(1);
    await contentOf(await renditions.read(source, base));
    expect(source.open).toHaveBeenCalledTimes(1);
  });

  it('is still there after a restart, and unfinished files are not', async () => {
    const source = await createSource();
    await contentOf(await (await create()).read(source, base));
    await writeFile(join(cache, '.temporary', 'left'), 'x');
    await contentOf(await (await create()).read(source, base));
    expect(source.open).toHaveBeenCalledTimes(1);
    expect(await list()).toEqual(['0.1~1x1~center~100~medium.jpg']);
  });

  it('keeps versions and paths apart', async () => {
    const renditions = await create();
    const source = await createSource();
    for (const more of [{}, { version: '0.10' }, { path: 'Sam' }, { path: 'sam/0.1' }]) {
      await contentOf(await renditions.read({ ...source, ...more }, base));
    }
    expect(source.open).toHaveBeenCalledTimes(4);
  });

  it('tries again after a failure', async () => {
    const renditions = await create();
    const source = await createSource();
    source.open.mockRejectedValueOnce(new Error('broken'));
    await expect(renditions.read(source, base)).rejects.toThrow('broken');
    expect(await contentOf(await renditions.read(source, base))).toBeDefined();
    expect(await readdir(join(cache, '.temporary'))).toEqual([]);
  });

  it('renders only some at the same time', async () => {
    const renditions = await create({ parallel: 2 });
    const source = await createSource();
    let running = 0;
    let most = 0;
    const open = source.open.getMockImplementation() as () => Promise<ReadableStream<Uint8Array>>;
    source.open.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return open();
    });
    await Promise.all(
      [50, 100, 150, 200].map(async (width) => contentOf(await renditions.read(source, { ...base, width }))),
    );
    expect(source.open).toHaveBeenCalledTimes(4);
    expect(most).toBe(2);
  });

  it('drops the least recently used first when it is full', async () => {
    const source = await createSource();
    const output = memoryOutput();
    const logger = createLogger({ app: 'test', outputs: [output] });
    const first = await create();
    const files = [];
    for (const width of [50, 100, 150]) {
      const file = await first.read(source, { ...base, width });
      await file?.stream.cancel();
      files.push(file?.size ?? 0);
    }
    const [folderName = ''] = (await readdir(cache)).filter((name) => !name.startsWith('.'));
    const day = 24 * 60 * 60;
    for (const [index, width] of [50, 100, 150].entries()) {
      const time = Date.now() / 1000 - (3 - index) * day;
      await utimes(join(cache, folderName, `0.1~1x1~center~${width}~medium.jpg`), time, time);
    }
    const [a = 0, b = 0, c = 0] = files;
    const second = await create({ maxBytes: a + b + c, logger });
    // The oldest is used again, so the next one goes.
    await contentOf(await second.read(source, { ...base, width: 50 }));
    await contentOf(await second.read(source, { ...base, width: 200 }));
    await vi.waitFor(() => expect(output.records.some(({ operation }) => operation === 'images.sweep')).toBe(true));
    const left = await list();
    expect(left).toContain('0.1~1x1~center~50~medium.jpg');
    expect(left).toContain('0.1~1x1~center~200~medium.jpg');
    expect(left).not.toContain('0.1~1x1~center~100~medium.jpg');
    const sizes = await Promise.all(left.map(async (name) => (await stat(join(cache, folderName, name))).size));
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual((a + b + c) * 0.9);
  });

  it('sends an image also if the cache is too small for it', async () => {
    const renditions = await create({ maxBytes: 1 });
    const source = await createSource();
    const contents = await Promise.all(
      [50, 100, 50, 100].map(async (width) => contentOf(await renditions.read(source, { ...base, width }))),
    );
    expect(contents.every((content) => content.length > 100)).toBe(true);
    await vi.waitFor(async () => expect(await list()).toEqual([]));
  });

  it('ignores what else is in its folder', async () => {
    await mkdir(cache);
    await writeFile(join(cache, 'note.txt'), 'x'.repeat(1000));
    await create({ maxBytes: 1 });
    expect(await list()).toEqual(['note.txt']);
  });
});

describe('drop', () => {
  it('deletes a whole image, or one version', async () => {
    const renditions = await create();
    const source = await createSource();
    for (const version of ['0.1', '0.10']) await contentOf(await renditions.read({ ...source, version }, base));
    await contentOf(await renditions.read({ ...source, path: 'frodo' }, base));
    await renditions.drop('sam', '0.1');
    expect(await list()).toEqual(['0.10~1x1~center~100~medium.jpg', '0.1~1x1~center~100~medium.jpg']);
    await renditions.drop('sam');
    expect(await list()).toEqual(['0.1~1x1~center~100~medium.jpg']);
    await renditions.drop('nobody');
  });

  it('wins over an image that is being made', async () => {
    const renditions = await create();
    const source = await createSource();
    const open = source.open.getMockImplementation() as () => Promise<ReadableStream<Uint8Array>>;
    let release = () => {};
    const isDropped = new Promise<void>((resolve) => {
      release = resolve;
    });
    source.open.mockImplementation(() => isDropped.then(open));
    const reading = renditions.read(source, base);
    await vi.waitFor(() => expect(source.open).toHaveBeenCalled());
    const dropping = renditions.drop('sam');
    release();
    await dropping;
    expect(await reading).toBeUndefined();
    expect(await list()).toEqual([]);
  });

  it('lets a file be sent to its end', async () => {
    const renditions = await create();
    const file = await renditions.read(await createSource(), base);
    await renditions.drop('sam');
    expect((await contentOf(file)).length).toBe(file?.size);
  });
});

it('logs each rendition that it makes', async () => {
  const output = memoryOutput();
  const renditions = await create({ logger: createLogger({ app: 'test', outputs: [output] }) });
  const source = await createSource();
  await contentOf(await renditions.read(source, base));
  await contentOf(await renditions.read(source, base));
  expect(output.records).toMatchObject([
    {
      operation: 'images.render',
      outcome: 'success',
      attributes: { path: 'sam', version: '0.1', rendition: '1x1~center~100~medium.jpg' },
      result: { size: expect.any(Number) },
    },
  ]);
});
