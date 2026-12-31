import { describe, expect, it } from 'vitest';
import { defineImages } from './define-images.js';
import { isThemeName } from './drawings.js';

const Images = defineImages({ ratios: ['1x1', '16x9'], widths: { step: 50, max: 2000 } });
const place = { path: 'universe/calvin-cycle', version: '0.2', ratio: '16x9' } as const;

describe('the address of a drawing', () => {
  it.each([
    [{}, ''],
    [{ theme: 'luksic' }, '?theme=luksic'],
    [{ theme: 'luksic-0.2', mode: 'high-contrast' }, '?theme=luksic-0.2&mode=high-contrast'],
    [{ mode: 'dark' }, '?mode=dark'],
  ])('is written with %o', (query, text) => {
    expect(Images.formatDrawing({ ...place, ...query })).toBe(`universe/calvin-cycle/0.2/16x9.svg${text}`);
  });

  it('is read', () => {
    const text = 'universe/calvin-cycle/0.2/16x9.svg';
    expect(Images.parseDrawing(text)).toEqual(place);
    expect(Images.parseDrawing(text, { theme: 'luksic', mode: 'dark' })).toEqual({
      ...place,
      theme: { name: 'luksic' },
      mode: 'dark',
    });
    expect(Images.parseDrawing(text, { theme: 'old-2-0.12' })?.theme).toEqual({ name: 'old-2', version: '0.12' });
    expect(Images.parseDrawing(text, { theme: 'luksic-2' })?.theme).toEqual({ name: 'luksic-2' });
  });

  it('leaves out a theme and a mode that can not exist', () => {
    for (const name of ['', 'Luksic', 'a/b', 'luksic-0.2.x', '-0.2', '../a', 'a'.repeat(51)]) {
      expect(Images.parseDrawing('sam/0.1/original.svg', { theme: name, mode: name })).toEqual({
        path: 'sam',
        version: '0.1',
        ratio: 'original',
      });
      expect(() => Images.formatDrawing({ ...place, theme: name })).toThrow(TypeError);
      expect(isThemeName(name)).toBe(false);
    }
  });

  it.each(['sam/0.1/3x2.svg', 'sam/0.1/16x9.png', 'sam/0.1/16x9', '0.1/16x9.svg', 'sam/x/16x9.svg', '.svg', ''])(
    'is not "%s"',
    (text) => {
      expect(Images.parseDrawing(text)).toBeUndefined();
    },
  );

  it('is none of a photo, and the other way round', () => {
    expect(Images.parse('sam/0.1/16x9/center/100/low.svg')).toBeUndefined();
    expect(Images.parseDrawing('sam/0.1/16x9/center/100/low.avif')).toBeUndefined();
  });
});

describe('frame', () => {
  it('holds the whole drawing, in its middle', () => {
    expect(Images.frame({ width: 2025, height: 800 }, '1x1')).toEqual({
      width: 2025,
      height: 2025,
      left: 0,
      top: 612.5,
    });
    expect(Images.frame({ width: 900, height: 900 }, '16x9')).toEqual({ width: 1600, height: 900, left: 350, top: 0 });
    expect(Images.frame({ width: 2025, height: 800 }, 'original')).toEqual({
      width: 2025,
      height: 800,
      left: 0,
      top: 0,
    });
  });
});

describe('the address of a drawing in a format of photos', () => {
  const images = defineImages({ ratios: ['1x1', '16x9'], widths: { step: 50, max: 2000 } });
  const address = {
    path: 'a/1',
    version: '0.2',
    ratio: '16x9',
    width: 850,
    quality: 'medium',
    format: 'avif',
  } as const;
  const text = 'a/1/0.2/16x9/850/medium.avif';

  it('is the one of a photo without the focus', () => {
    expect(images.formatDrawing(address)).toBe(text);
    expect(images.formatDrawing({ ...address, theme: 'luksic', mode: 'dark' })).toBe(`${text}?theme=luksic&mode=dark`);
    expect(images.parseDrawing(text)).toEqual(address);
    expect(images.parseDrawing(text, { theme: 'luksic-0.2' })).toEqual({
      ...address,
      theme: { name: 'luksic', version: '0.2' },
    });
  });

  it('is never the one of a photo', () => {
    expect(images.parse(text)).toBeUndefined();
    expect(images.parseDrawing('a/1/0.2/16x9/center/850/medium.avif')).toBeUndefined();
  });

  it.each([
    'a/1/0.2/16x9/2001/medium.avif',
    'a/1/0.2/16x9/0/medium.avif',
    'a/1/0.2/16x9/850/best.avif',
    'a/1/0.2/16x9/850/medium.png',
    'a/1/0.2/16x9/850/medium.svg',
    'a/1/0.2/3x2/850/medium.avif',
    '0.2/16x9/850/medium.avif',
  ])('refuses %s', (wrong) => {
    expect(images.parseDrawing(wrong)).toBeUndefined();
  });
});
