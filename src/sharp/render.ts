import sharp, { type Sharp } from 'sharp';
import type { Format, OriginalType, Quality, RenditionPlan } from '../define-images.js';

/** The numbers behind the names of the qualities, from 1 to 100. Each format needs its own for the same impression. */
export type QualityNumbers = Readonly<Record<Format, Readonly<Record<Quality, number>>>>;

export const defaultQualities: QualityNumbers = {
  avif: { low: 45, medium: 55, high: 70 },
  webp: { low: 60, medium: 75, high: 85 },
  jpg: { low: 60, medium: 75, high: 85 },
};

/** The media type of each format. */
export const mediaTypes = { avif: 'image/avif', webp: 'image/webp', jpg: 'image/jpeg' } as const;

/** More effort makes files a little smaller, but takes a multiple of the time. */
const avifEffort = 2;

/** Settings that count for every image. */
export interface RenderSettings {
  readonly maxPixels: number;
  readonly background: string;
}

const load = (path: string, { maxPixels }: RenderSettings): Sharp =>
  // Without metadata and in sRGB, as `sharp` does by default, but turned as the camera says.
  sharp(path, { limitInputPixels: maxPixels, failOn: 'error' }).autoOrient();

/** Makes a rendition of a file, and writes it to another one. */
export async function renderImage(
  from: string,
  to: string,
  { region, width, height }: RenditionPlan,
  { format, quality }: { readonly format: Format; readonly quality: number },
  settings: RenderSettings,
): Promise<void> {
  const image = load(from, settings);
  const sized = region
    ? image.extract({ ...region }).resize({ width, height, fit: 'fill' })
    : image.resize({ width, height, fit: 'cover', position: sharp.strategy.entropy });
  const encoded = {
    avif: () => sized.avif({ quality, effort: avifEffort }),
    webp: () => sized.webp({ quality }),
    jpg: () => sized.flatten({ background: settings.background }).jpeg({ quality, mozjpeg: true }),
  }[format]();
  await encoded.toFile(to);
}

/** Writes an original again in its own type and size, with its colours, but without everything else that it contains. */
export async function rewriteImage(
  from: string,
  to: string,
  mediaType: OriginalType,
  settings: RenderSettings,
): Promise<void> {
  const image = load(from, settings).keepIccProfile();
  const encoded = {
    'image/jpeg': () => image.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }),
    'image/png': () => image.png(),
    'image/webp': () => image.webp({ quality: 92 }),
    'image/avif': () => image.avif({ quality: 80, effort: avifEffort }),
  }[mediaType]();
  await encoded.toFile(to);
}
