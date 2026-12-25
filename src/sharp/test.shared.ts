import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

/** A folder for one spec. */
export async function createFolder() {
  const directory = await mkdtemp(join(tmpdir(), 'olo-images-'));
  return {
    directory,
    async write(name: string, content: Uint8Array | string): Promise<string> {
      const path = join(directory, name);
      await writeFile(path, content);
      return path;
    },
    close: () => rm(directory, { recursive: true, force: true }),
  };
}

type Color = readonly [red: number, green: number, blue: number];

export const red: Color = [255, 0, 0];
export const green: Color = [0, 255, 0];
export const blue: Color = [0, 0, 255];

/** Colours side by side, each as wide as the others. */
export const stripes = (colors: readonly Color[], width: number, height: number) => {
  const pixels = Buffer.alloc(width * height * 3);
  for (let index = 0; index < width * height; index += 1) {
    pixels.set(colors[Math.floor(((index % width) / width) * colors.length)] as Color, index * 3);
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
};

/** The colour of a pixel, as the name of the strongest part, or `white` and `black`. */
export async function colorAt(image: string | Uint8Array, x: number, y: number): Promise<string> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  const [r = 0, g = 0, b = 0] = data.subarray(at, at + 3);
  if (Math.min(r, g, b) > 200) return 'white';
  if (Math.max(r, g, b) < 60) return 'black';
  return r > g && r > b ? 'red' : g > b ? 'green' : 'blue';
}

export const readAll = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

export const toStream = (path: string): Promise<ReadableStream<Uint8Array>> =>
  readFile(path).then((content) => new Blob([content]).stream());
