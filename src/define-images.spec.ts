import { describe, expect, expectTypeOf, it } from 'vitest';
import { defineImages, oloteoImages } from './index.js';

const Images = defineImages(oloteoImages);
const text = 'universe/sam/0.2/16x9/face/850/medium.avif';
const address = {
  path: 'universe/sam',
  version: '0.2',
  ratio: '16x9',
  focus: 'face',
  width: 850,
  quality: 'medium',
  format: 'avif',
} as const;
const photo = { width: 6000, height: 4000, foci: { face: [0.4, 0.3], corner: [1, 1] } } as const;

describe('defineImages', () => {
  it.each(['16:9', '0x1', '1x0', '01x1', '1.5x1', '16x9x1', '', 'original', '-1x1'])(
    'refuses the ratio "%s"',
    (ratio) => {
      expect(() => defineImages({ ratios: [ratio], widths: { step: 50, max: 100 } })).toThrow(TypeError);
    },
  );

  it.each([
    [50, 120],
    [0, 100],
    [50, 0],
    [1.5, 3],
    [-50, 100],
    [Number.NaN, 100],
  ])('refuses steps of %d up to %d', (step, max) => {
    expect(() => defineImages({ ratios: [], widths: { step, max } })).toThrow(TypeError);
  });

  it('knows the ratios as types', () => {
    expectTypeOf(Images.parse(text)?.ratio).toEqualTypeOf<'original' | '1x1' | '2x1' | '4x7' | '16x9' | undefined>();
  });
});

describe('addresses', () => {
  it('are read and written', () => {
    expect(Images.parse(text)).toEqual(address);
    expect(Images.format(address)).toBe(text);
  });

  it.each([
    'sam/1/original/auto/1/low.jpg',
    'Universe/Sam_2/a.b/c-d/0.10/1x1/left-eye/2000/high.webp',
    'a/0.1/1x1/center/50/low.jpg/0.2/4x7/center/50/low.jpg',
  ])('stay the same after reading and writing: %s', (one) => {
    const parsed = Images.parse(one);
    expect(parsed && Images.format(parsed)).toBe(one);
  });

  it('may have a width between two steps', () => {
    expect(Images.parse(text.replace('850', '831'))?.width).toBe(831);
  });

  it.each([
    ['no path', '0.2/16x9/face/850/medium.avif'],
    ['an empty path', '/0.2/16x9/face/850/medium.avif'],
    ['a slash in front', `/${text}`],
    ['an empty part', text.replace('/sam', '//sam')],
    ['a way up', text.replace('universe', '..')],
    ['a hidden file', text.replace('universe', '.temporary')],
    ['a space', text.replace('sam', 'sam wise')],
    ['a backslash', text.replace('/sam', '\\sam')],
    ['a line break', text.replace('sam', 'sam\n')],
    ['a long path', text.replace('sam', 's'.repeat(200))],
    ['no version', text.replace('0.2', '')],
    ['a version with letters', text.replace('0.2', 'v2')],
    ['a version with an empty part', text.replace('0.2', '0..2')],
    ['another ratio', text.replace('16x9', '3x2')],
    ['a focus as a point', text.replace('face', '0d5x0d5')],
    ['a focus in capitals', text.replace('face', 'Face')],
    ['a width of 0', text.replace('850', '0')],
    ['a width with zeros in front', text.replace('850', '0850')],
    ['a negative width', text.replace('850', '-850')],
    ['a width with decimals', text.replace('850', '850.5')],
    ['a width with an exponent', text.replace('850', '1e3')],
    ['a width that is too large', text.replace('850', '2001')],
    ['a huge width', text.replace('850', '9'.repeat(400))],
    ['another quality', text.replace('medium', '80')],
    ['another format', text.replace('avif', 'png')],
    ['the other ending of JPEG', text.replace('avif', 'jpeg')],
    ['no format', text.replace('.avif', '')],
    ['two formats', `${text}.avif`],
    ['something behind it', `${text}/`],
    ['nothing', ''],
  ])('are refused with %s', (_, wrong) => {
    expect(Images.parse(wrong)).toBeUndefined();
  });

  it('are not written if they would be refused', () => {
    expect(() => Images.format({ ...address, width: 850.5 })).toThrow(TypeError);
    expect(() => Images.format({ ...address, width: 5000 })).toThrow(TypeError);
    expect(() => Images.format({ ...address, path: '../sam' })).toThrow(TypeError);
  });
});

describe('snap', () => {
  it.each([
    [1, 50],
    [50, 50],
    [51, 100],
    [830.2, 850],
    [2000, 2000],
    [2001, undefined],
    [0, undefined],
    [-1, undefined],
    [Number.NaN, undefined],
  ])('turns %d into %s', (width, step) => {
    expect(Images.snap(width)).toBe(step);
  });
});

describe('canonical', () => {
  it('keeps an address that counts', () => {
    expect(Images.canonical(photo, address)).toEqual(address);
  });

  it('uses the next step for a width between two', () => {
    expect(Images.canonical(photo, { ...address, width: 801 })?.width).toBe(850);
  });

  it('uses the smallest step that is enough for a small image', () => {
    const small = { width: 620, height: 1000 };
    const widthOf = (ratio: 'original' | '1x1' | '4x7', width: number) =>
      Images.canonical(small, { ...address, focus: 'center', ratio, width })?.width;
    expect(widthOf('original', 2000)).toBe(650);
    expect(widthOf('original', 650)).toBe(650);
    expect(widthOf('original', 600)).toBe(600);
    // The crop is only 571 wide.
    expect(widthOf('4x7', 2000)).toBe(600);
  });

  it('ignores the focus if nothing is cropped', () => {
    expect(Images.canonical(photo, { ...address, ratio: 'original' })?.focus).toBe('center');
    expect(Images.canonical(photo, { ...address, ratio: 'original', focus: 'auto' })?.focus).toBe('center');
  });

  it('knows only the foci of the image', () => {
    for (const focus of ['logo', 'constructor']) {
      expect(Images.canonical(photo, { ...address, focus })).toBeUndefined();
      expect(Images.canonical(photo, { ...address, ratio: 'original', focus })).toBeUndefined();
      expect(Images.plan(photo, { ...address, focus })).toBeUndefined();
    }
    expect(Images.canonical({ width: 100, height: 100 }, address)).toBeUndefined();
  });

  it('gives an address that stays as it is', () => {
    for (const width of [1, 49, 50, 777, 2000]) {
      const once = Images.canonical({ ...photo, width: 777 }, { ...address, width });
      expect(once && Images.canonical({ ...photo, width: 777 }, once)).toEqual(once);
    }
  });
});

describe('plan', () => {
  it('crops around the focus and keeps the ratio', () => {
    expect(Images.plan(photo, address)).toEqual({
      region: { left: 0, top: 0, width: 6000, height: 3375 },
      width: 850,
      height: 478,
    });
  });

  it('leaves the choice to the renderer with `auto`', () => {
    expect(Images.plan(photo, { ...address, focus: 'auto' })).toEqual({ width: 850, height: 478 });
  });

  it('uses the whole image with the ratio `original`', () => {
    expect(Images.plan(photo, { ...address, ratio: 'original', focus: 'auto' })).toEqual({
      region: { left: 0, top: 0, width: 6000, height: 4000 },
      width: 850,
      height: 567,
    });
  });

  it('never enlarges', () => {
    expect(Images.plan({ width: 300, height: 200 }, { ...address, focus: 'center' })).toEqual({
      region: { left: 0, top: 16, width: 300, height: 168 },
      width: 300,
      height: 168,
    });
  });

  it('gives at least one pixel', () => {
    expect(
      Images.plan({ width: 5000, height: 1 }, { ...address, ratio: 'original', width: 50, focus: 'center' }),
    ).toEqual({ region: { left: 0, top: 0, width: 5000, height: 1 }, width: 50, height: 1 });
  });
});
