import { describe, expect, it } from 'vitest';
import { cropRegion } from './index.js';

const landscape = { width: 1000, height: 500 };
const portrait = { width: 500, height: 1000 };

describe('cropRegion', () => {
  it.each([
    ['in the middle', landscape, [0.5, 0.5], { left: 250, top: 0, width: 500, height: 500 }],
    ['near the middle', landscape, [0.4, 0.9], { left: 150, top: 0, width: 500, height: 500 }],
    ['at the left edge', landscape, [0.1, 0.5], { left: 0, top: 0, width: 500, height: 500 }],
    ['at the right edge', landscape, [1, 0.5], { left: 500, top: 0, width: 500, height: 500 }],
    ['at the upper edge', portrait, [0.5, 0], { left: 0, top: 0, width: 500, height: 500 }],
    ['at the lower edge', portrait, [0.5, 0.95], { left: 0, top: 500, width: 500, height: 500 }],
  ] as const)('makes a square around a focus %s', (_, image, focus, region) => {
    expect(cropRegion(image, [1, 1], focus)).toEqual(region);
  });

  it('uses the whole image if it has the ratio already', () => {
    expect(cropRegion({ width: 1600, height: 900 }, [16, 9], [0, 1])).toEqual({
      left: 0,
      top: 0,
      width: 1600,
      height: 900,
    });
  });

  it('stays within the image, contains the focus and is as large as possible for all sizes', () => {
    for (const width of [1, 2, 3, 7, 333, 1001]) {
      for (const height of [1, 2, 5, 77, 999]) {
        for (const ratio of [
          [1, 1],
          [2, 1],
          [4, 7],
          [16, 9],
        ] as const) {
          for (const x of [0, 0.25, 0.333, 1]) {
            const { left, top, ...size } = cropRegion({ width, height }, ratio, [x, 1 - x]);
            expect(left).toBeGreaterThanOrEqual(0);
            expect(top).toBeGreaterThanOrEqual(0);
            expect(left + size.width).toBeLessThanOrEqual(width);
            expect(top + size.height).toBeLessThanOrEqual(height);
            expect(size.width === width || size.height === height).toBe(true);
            expect(Number.isInteger(left) && Number.isInteger(top)).toBe(true);
            expect(left).toBeLessThanOrEqual(width * x);
            expect(left + size.width).toBeGreaterThanOrEqual(Math.floor(width * x));
          }
        }
      }
    }
  });
});
