import sharp from 'sharp';
// Not from its entry point, which needs packages for XML and CSS.
import { DrawingError } from '../svg/error.js';
import type { Photo } from '../svg/index.js';
import { defaultMaxPixels, detectType } from './inspect.js';

/** Options of `rewritePhoto`. */
export interface PhotoOptions {
  /** Default: 100 million. */
  readonly maxPixels?: number;
}

/**
 * Writes a photo inside a drawing anew, without its metadata and everything else that isn't the picture.
 *
 * Rejects with a `DrawingError` if it isn't a PNG, JPEG or WebP, is damaged, or has too many pixels.
 *
 * @example
 * await cleanDrawing(text, { rewritePhoto: (photo) => rewritePhoto(photo, { maxPixels: 50_000_000 }) });
 */
export async function rewritePhoto(
  { data }: Photo,
  { maxPixels = defaultMaxPixels }: PhotoOptions = {},
): Promise<Photo> {
  // What the file says about its type doesn't count, and `sharp` reads many more.
  const mediaType = detectType(data.subarray(0, 256));
  if (!mediaType || mediaType === 'image/avif') throw new DrawingError("A photo isn't a PNG, JPEG or WebP");
  try {
    const image = sharp(data, { limitInputPixels: maxPixels, failOn: 'error' }).autoOrient();
    const encoded = {
      'image/png': () => image.png(),
      'image/jpeg': () => image.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }),
      'image/webp': () => image.webp({ quality: 92 }),
    }[mediaType]();
    return { mediaType, data: new Uint8Array(await encoded.toBuffer()) };
  } catch (cause) {
    throw new DrawingError('A photo is damaged or too large', { cause });
  }
}
