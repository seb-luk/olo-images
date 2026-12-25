import { readFile } from 'node:fs/promises';
import { createLogger, memoryOutput } from 'olo-logger';
import { isRejection, MessageError } from 'olo-message';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectImage } from './index.js';
import { blue, createFolder, red, stripes } from './test.shared.js';

const formats = ['jpeg', 'png', 'webp', 'avif'] as const;
let folder: Awaited<ReturnType<typeof createFolder>>;

const statusOf = (work: Promise<unknown>) =>
  work.then(
    () => 200,
    (error) => (error instanceof MessageError ? error.messages[0]?.status : error),
  );

beforeAll(async () => {
  folder = await createFolder();
});
afterAll(() => folder.close());

describe('inspectImage', () => {
  it.each(formats)('knows type and size of %s', async (format) => {
    const path = await folder.write(`plain-${format}`, await stripes([red, blue], 300, 200)[format]().toBuffer());
    expect(await inspectImage(path)).toEqual({ mediaType: `image/${format}`, width: 300, height: 200 });
  });

  it.each(['jpeg', 'png', 'webp'] as const)('returns the size of a turned %s when it is upright', async (format) => {
    const turned = stripes([red, blue], 300, 200).withMetadata({ orientation: 6 });
    const path = await folder.write(`turned-${format}`, await turned[format]().toBuffer());
    expect(await inspectImage(path)).toMatchObject({ width: 200, height: 300 });
  });

  it.each(formats)('refuses a %s that is cut off', async (format) => {
    const noise = sharp({
      create: {
        width: 400,
        height: 300,
        channels: 3,
        background: '#888',
        noise: { type: 'gaussian', mean: 128, sigma: 50 },
      },
    });
    const content = await noise[format]().toBuffer();
    for (const share of [0.02, 0.5, 0.95]) {
      const path = await folder.write(`cut-${format}`, content.subarray(0, Math.floor(content.length * share)));
      expect(await statusOf(inspectImage(path))).toBe(400);
    }
  });

  it.each([
    ['an SVG', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script/></svg>'],
    ['a text', 'hello'],
    ['an empty file', ''],
    ['another file in the same container', '\0\0\0\x18ftypheic\0\0\0\0heicmif1'],
    ['a RIFF file with sound', 'RIFF\x24\0\0\0WAVEfmt '],
  ])('refuses %s', async (_, content) => {
    expect(await statusOf(inspectImage(await folder.write('wrong', content)))).toBe(415);
  });

  it('refuses a GIF and a TIFF, although `sharp` can read them', async () => {
    for (const format of ['gif', 'tiff'] as const) {
      const path = await folder.write(format, await stripes([red], 10, 10)[format]().toBuffer());
      expect(await statusOf(inspectImage(path))).toBe(415);
    }
  });

  it('refuses too many pixels', async () => {
    const path = await folder.write('large', await stripes([red], 100, 101).png().toBuffer());
    expect(await statusOf(inspectImage(path, { maxPixels: 10_000 }))).toBe(413);
    expect(await statusOf(inspectImage(path, { maxPixels: 10_100 }))).toBe(200);
  });

  it('throws other errors as they are', async () => {
    expect(await statusOf(inspectImage('/nowhere'))).toMatchObject({ code: 'ENOENT' });
  });

  it('logs what it found, and a refusal as rejected', async () => {
    const output = memoryOutput();
    const logger = createLogger({ app: 'test', outputs: [output], isRejection });
    const path = await folder.write('logged', await stripes([red], 10, 20).png().toBuffer());
    await inspectImage(path, { logger });
    await inspectImage(await folder.write('wrong', 'x'), { logger }).catch(() => undefined);
    expect(output.records).toMatchObject([
      { operation: 'images.inspect', outcome: 'success', result: { mediaType: 'image/png', width: 10, height: 20 } },
      { operation: 'images.inspect', outcome: 'rejected' },
    ]);
  });

  it('leaves the file as it is', async () => {
    const content = await stripes([red], 10, 10).png().toBuffer();
    const path = await folder.write('same', content);
    await inspectImage(path);
    expect(await readFile(path)).toEqual(content);
  });
});
