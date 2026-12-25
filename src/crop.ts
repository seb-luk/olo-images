import type { FocusPoint } from './foci.js';

/** A size in pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A part of an image in pixels. */
export interface Region extends Size {
  readonly left: number;
  readonly top: number;
}

/** Width and height in relation to each other. */
export type RatioPair = readonly [width: number, height: number];

/** The size of the largest part of an image that has a ratio. */
export function cropSize({ width, height }: Size, [x, y]: RatioPair): Size {
  return width * y >= height * x
    ? { width: Math.max(1, Math.floor((height * x) / y)), height }
    : { width, height: Math.max(1, Math.floor((width * y) / x)) };
}

/** Where a part starts, so that the focus is in its middle, or as near as the edges allow. */
const startOf = (whole: number, part: number, focus: number): number =>
  Math.min(Math.max(Math.round(whole * focus - part / 2), 0), whole - part);

/** The largest part of an image that has a ratio, around a focus. It never goes beyond the edge. */
export function cropRegion(image: Size, ratio: RatioPair, [x, y]: FocusPoint): Region {
  const { width, height } = cropSize(image, ratio);
  return { left: startOf(image.width, width, x), top: startOf(image.height, height, y), width, height };
}
