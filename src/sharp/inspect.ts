import { open } from 'node:fs/promises';
import { type Logger, silentLogger } from 'olo-logger';
import sharp from 'sharp';
import type { Size } from '../crop.js';
import type { OriginalType } from '../define-images.js';
import { Messages } from './messages.js';

/** The largest number of pixels, unless the app says otherwise. */
export const defaultMaxPixels = 100_000_000;

/** What an original is. */
export interface InspectedImage extends Size {
  readonly mediaType: OriginalType;
}

/** Options of `inspectImage`. */
export interface InspectOptions {
  /** Default: 100 million. */
  readonly maxPixels?: number;
  /** Default: silent. */
  readonly logger?: Logger;
}

/** The media type that the first bytes of a file tell, or `undefined` for one that isn't supported. */
export function detectType(bytes: Uint8Array): OriginalType | undefined {
  const text = String.fromCharCode(...bytes);
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (text.startsWith('RIFF') && text.startsWith('WEBP', 8)) return 'image/webp';
  if (text.startsWith('ftyp', 4)) {
    // A list of brands: the main one, a version, and those that the file is compatible with. HEIC has others.
    const end = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
    const brands = text.slice(8, end).match(/.{4}/gs) ?? [];
    if (brands.some((brand, index) => index !== 1 && (brand === 'avif' || brand === 'avis'))) return 'image/avif';
  }
  return undefined;
}

const readStart = async (path: string): Promise<Uint8Array> => {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(new Uint8Array(256), 0, 256, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
};

/**
 * Checks whether a file is an image that can be used as an original, and returns its type and its size when upright.
 *
 * Rejects with a `MessageError`: 415 if the type isn't supported, 413 if it has too many pixels, and 400 if it is
 * damaged or cut off. The whole image is decoded for this.
 *
 * @example
 * const { mediaType, width, height } = await inspectImage('/data/uploads/3f1c');
 */
export function inspectImage(
  path: string,
  { maxPixels = defaultMaxPixels, logger = silentLogger }: InspectOptions = {},
): Promise<InspectedImage> {
  return logger.run('images.inspect', async (op) => {
    // Before `sharp` sees the file, because it reads many more formats, also SVG.
    const mediaType = detectType(await readStart(path));
    if (!mediaType) throw Messages.error('contentManagement_wrongFiletype');

    const damaged = (cause: unknown) => Messages.error('common_badRequest', { cause });
    // It reads only the header. The limit is checked here, because the error of `sharp` can't be told from others.
    const { width, height, autoOrient, format, compression } = await sharp(path, { limitInputPixels: false })
      .metadata()
      .catch((error: unknown) => {
        throw damaged(error);
      });
    if (format === 'heif' && compression !== 'av1') throw Messages.error('contentManagement_wrongFiletype');
    if (width * height > maxPixels) throw Messages.error('common_toBigPayload');

    // The header doesn't show that a file is cut off.
    await sharp(path, { limitInputPixels: maxPixels, failOn: 'error' })
      .resize(64, 64)
      .raw()
      .toBuffer()
      .catch((error: unknown) => {
        throw damaged(error);
      });
    const image = { mediaType, width: autoOrient.width, height: autoOrient.height };
    op.succeed(image);
    return image;
  });
}
