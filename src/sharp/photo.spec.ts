import sharp, { type Sharp } from 'sharp';
import { describe, expect, it } from 'vitest';
import { rewritePhoto } from './photo.js';

const image = sharp({ create: { width: 20, height: 10, channels: 3, background: 'red' } });
const toPhoto = async (work: Sharp) => ({
  mediaType: 'image/png' as const,
  data: new Uint8Array(await work.toBuffer()),
});

describe('rewritePhoto', () => {
  it('keeps the picture and its real type, but no metadata', async () => {
    const photo = await toPhoto(
      image
        .clone()
        .jpeg()
        .withExif({ IFD0: { Copyright: 'secret-place' } })
        .withMetadata({ orientation: 6 }),
    );
    expect((await sharp(photo.data).metadata()).exif).toBeDefined();
    const { mediaType, data } = await rewritePhoto(photo);
    expect(mediaType).toBe('image/jpeg');
    const { width, height, exif } = await sharp(data).metadata();
    expect({ width, height, exif }).toEqual({ width: 10, height: 20, exif: undefined });
  });

  it('refuses other types, damaged files and too many pixels', async () => {
    const png = await toPhoto(image.clone().png());
    await expect(rewritePhoto(png, { maxPixels: 199 })).rejects.toThrow('too large');
    await expect(rewritePhoto({ ...png, data: png.data.slice(0, 60) })).rejects.toThrow('damaged');
    await expect(rewritePhoto(await toPhoto(image.clone().avif()))).rejects.toThrow("isn't a PNG");
    await expect(rewritePhoto({ ...png, data: new TextEncoder().encode('<svg/>') })).rejects.toThrow("isn't a PNG");
  });
});
