import { z } from 'zod';

/** A point of an image: how far from the left and from the top, each from 0 to 1. */
export type FocusPoint = readonly [x: number, y: number];

/** The names of the foci that every image has. `auto` lets the renderer choose the crop. */
export const givenFoci = ['center', 'auto'] as const;

/** The same names as for `foci` of `media` in `olo-rich-text`. */
const namePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Whether a text can be the name of a focus, also of one that every image has. */
export const isFocusName = (text: string): boolean => namePattern.test(text);

const maxFoci = 20;

const coordinate = z
  .number()
  .min(0)
  .max(1)
  .transform((value) => Math.round(value * 1000) / 1000);

const name = z
  .string()
  .regex(namePattern)
  .max(50)
  .refine((text) => !(givenFoci as readonly string[]).includes(text), 'Every image has this focus already');

/**
 * The named foci of an image, such as `{ face: [0.4, 0.3] }`. Points are those of the upright image, and are rounded
 * to three decimals.
 */
export const FociSchema = z
  .record(name, z.tuple([coordinate, coordinate]).readonly())
  .refine((foci) => Object.keys(foci).length <= maxFoci, `An image has at most ${maxFoci} foci`)
  .readonly();

/** The points of the foci of an image, by name. */
export type Foci = Readonly<Record<string, FocusPoint>>;
