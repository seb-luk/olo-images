import { readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineImages } from '../index.js';
import { cleanDrawing, paintDrawing } from '../svg/index.js';
import { createRenditions, type DrawingSource } from './index.js';
import { createFolder, readAll } from './test.shared.js';

const Images = defineImages({ ratios: ['1x1', '2x1'], widths: { step: 50, max: 500 } });
const base = { ratio: 'original', width: 100, quality: 'high', format: 'webp' } as const;
const blue = { '#ff0000': { hex: '#0000ff', oklch: 'oklch(0.452 0.3132 264.05)' } } as const;

let folder: Awaited<ReturnType<typeof createFolder>>;
let renditions: ReturnType<typeof createRenditions<'1x1' | '2x1'>>;

beforeEach(async () => {
  folder = await createFolder();
  renditions = createRenditions({ images: Images, directory: folder.directory, maxBytes: 1e9 });
  await renditions.setup();
});
afterEach(() => folder.close());

const createSource = async (
  content: string,
  viewBox = '0 0 10 10',
  colors?: DrawingSource['colors'],
  ratio: '1x1' | '2x1' | 'original' = 'original',
) => {
  const { svg, width, height } = await cleanDrawing(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${content}</svg>`,
  );
  const size = { width, height };
  const draw = vi.fn(() =>
    paintDrawing(svg, { ...(colors && { colors }), ...(ratio !== 'original' && { frame: Images.frame(size, ratio) }) }),
  );
  return { path: 'a', version: '0.1', ...size, ...(colors && { colors }), draw };
};
const square = '<path fill="#f00" d="M0 0h10v10H0z"/>';

const look = async (file: Awaited<ReturnType<typeof renditions.readDrawing>>, x = 0.5, y = 0.5) => {
  if (!file) throw new Error('No file');
  const { data, info } = await sharp(await readAll(file.stream))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 4;
  return { width: info.width, height: info.height, color: [...data.subarray(at, at + 4)] };
};
const near = (color: readonly number[]) => color.map((value) => expect.closeTo(value, -1));

describe('readDrawing', () => {
  it.each([
    ['avif', 'image/avif'],
    ['webp', 'image/webp'],
    ['jpg', 'image/jpeg'],
  ] as const)('makes %s', async (format, mediaType) => {
    const file = await renditions.readDrawing(await createSource(square), { ...base, format });
    expect(file).toMatchObject({ mediaType });
    expect(await look(file)).toEqual({ width: 100, height: 100, color: near([255, 0, 0, 255]) });
  });

  it('draws it in the size that was asked for, and not smaller', async () => {
    const half = '<path fill="#f00" d="M0 0h5v10H0z"/>';
    const file = () => createSource(half).then((source) => renditions.readDrawing(source, { ...base, width: 500 }));
    // An enlarged picture would have a soft edge.
    expect((await look(await file(), 0.494)).color).toEqual(near([255, 0, 0, 255]));
    expect((await look(await file(), 0.506)).color[3]).toBeLessThan(5);
  });

  it('puts it into the frame, which is transparent, or white as JPEG', async () => {
    const source = await createSource(square, undefined, undefined, '2x1');
    const webp = { ...base, ratio: '2x1' } as const;
    expect(await look(await renditions.readDrawing(source, webp))).toMatchObject({ width: 100, height: 50 });
    expect((await look(await renditions.readDrawing(source, webp), 0.1)).color[3]).toBe(0);
    const jpg = await renditions.readDrawing(source, { ...webp, format: 'jpg' });
    expect((await look(jpg, 0.1)).color).toEqual(near([255, 255, 255, 255]));
  });

  it('keeps the exact proportions of a small one', async () => {
    const source = await createSource(square, '0 0 69 28.3258');
    expect(source.height).toBe(28);
    expect(await look(await renditions.readDrawing(source, { ...base, width: 500 }))).toMatchObject({
      width: 500,
      height: 205,
    });
  });

  it('makes a very tall one smaller', async () => {
    const source = await createSource(square, '0 0 10 1000');
    expect(await look(await renditions.readDrawing(source, { ...base, width: 500 }))).toMatchObject({
      width: 40,
      height: 4000,
    });
  });

  it('keeps one file for each step, and for each set of colours', async () => {
    const own = await createSource(square);
    const painted = await createSource(square, undefined, blue);
    for (const width of [60, 90, 100]) await look(await renditions.readDrawing(own, { ...base, width }));
    expect(own.draw).toHaveBeenCalledTimes(1);
    expect((await look(await renditions.readDrawing(painted, base))).color).toEqual(near([0, 0, 255, 255]));
    await look(await renditions.readDrawing(await createSource(square, undefined, { ...blue }), base));
    expect(painted.draw).toHaveBeenCalledTimes(1);
    expect((await look(await renditions.readDrawing(own, base))).color).toEqual(near([255, 0, 0, 255]));

    await renditions.drop('a');
    expect((await readdir(folder.directory)).filter((name) => !name.startsWith('.'))).toEqual([]);
  });

  it('shows an animation as it is without one', async () => {
    const style = '<style>@keyframes a{from{opacity:0}to{opacity:0}}.a{animation:a 1s infinite}</style>';
    const source = await createSource(style + square.replace('<path', '<path class="a"'), undefined, blue);
    expect((await look(await renditions.readDrawing(source, base))).color).toEqual(near([0, 0, 255, 255]));
  });

  it('gives up a drawing that takes too long, and lets photos pass', async () => {
    const images = defineImages({ ratios: ['1x1'], widths: { step: 50, max: 2000 } });
    const large = createRenditions({ images, directory: folder.directory, maxBytes: 1e9 });
    const filter = '<filter id="a"><feMorphology operator="dilate" radius="50"/></filter>';
    const group = '<g filter="url(#a)"><path d="M0 0h100v100H0z"/></g>';
    const slow = await createSource(filter + group.repeat(10), '0 0 100 200');
    const others = [2000, 1950, 1900].map((width) => large.readDrawing(slow, { ...base, width }));
    const photo = { path: 'photo', version: '0.1', mediaType: 'image/png', width: 50, height: 50 } as const;
    const png = await sharp({ create: { width: 50, height: 50, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const start = Date.now();
    const read = await renditions.read(
      { ...photo, open: () => new Blob([new Uint8Array(png)]).stream() },
      {
        ...base,
        focus: 'center',
      },
    );
    await look(read);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(await Promise.all(others)).toEqual([undefined, undefined, undefined]);
    expect(await large.readDrawing(slow, { ...base, width: 100 })).toBeUndefined();
    // Only the first one was tried.
    expect(slow.draw).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('returns nothing for a width that is too large', async () => {
    expect(await renditions.readDrawing(await createSource(square), { ...base, width: 501 })).toBeUndefined();
  });
});
