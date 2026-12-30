/** Drawings: cleaning an SVG, writing colours into it, and putting it into a frame. Runs everywhere. */

import type { Size } from '../crop.js';
import type { Hex } from './colors.js';
import { DrawingError } from './error.js';
import { type Photo, readDrawing, walk } from './read.js';
import { colorsOf, type WriteOptions, writeDrawing } from './write.js';

export type { Frame } from '../drawings.js';
export type { Hex, PaintedColor } from './colors.js';
export { DrawingError } from './error.js';
export type { Photo } from './read.js';

/** Options of `cleanDrawing`. */
export interface CleanOptions {
  /**
   * Writes a photo inside the drawing anew, so that nothing of the uploaded file is left. It should throw a
   * `DrawingError` if it can't be read. Without it, photos are refused.
   */
  readonly rewritePhoto?: (photo: Photo) => Promise<Photo>;
}

/** A drawing that can be stored and sent. */
export interface CleanDrawing extends Size {
  readonly svg: string;
  /** All colours of the file. */
  readonly colors: readonly Hex[];
}

/** Options of `paintDrawing`. */
export type PaintOptions = WriteOptions;

const readPhoto = (address: string): Photo => {
  const [head = '', data = ''] = address.split(',');
  try {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return { mediaType: head.slice('data:'.length, head.indexOf(';')) as Photo['mediaType'], data: bytes };
  } catch (cause) {
    throw new DrawingError('The data of a photo is wrong', { cause });
  }
};

const writePhoto = ({ mediaType, data }: Photo): string => {
  let text = '';
  // In parts, because a call can't have any number of arguments.
  for (let at = 0; at < data.length; at += 8192) text += String.fromCharCode(...data.subarray(at, at + 8192));
  return `data:${mediaType};base64,${btoa(text)}`;
};

/**
 * Reads an SVG and writes a new one from known elements and attributes only.
 *
 * Rejects with a `DrawingError` that names what isn't allowed, such as scripts, text, and everything that leads out of
 * the file.
 *
 * @example
 * const { svg, width, height, colors } = await cleanDrawing(text);
 */
export async function cleanDrawing(text: string, { rewritePhoto }: CleanOptions = {}): Promise<CleanDrawing> {
  const drawing = readDrawing(text);
  for (const element of walk(drawing.root)) {
    if (element.photo === undefined) continue;
    if (!rewritePhoto) throw new DrawingError("Photos aren't allowed");
    // One after the other, because each needs memory.
    element.photo = writePhoto(await rewritePhoto(readPhoto(element.photo)));
  }
  const { width, height } = drawing;
  return { svg: writeDrawing(drawing), width, height, colors: colorsOf(drawing) };
}

/**
 * Writes other colours into a drawing, and puts it into a frame. The drawing is checked again, so nothing gets out that
 * `cleanDrawing` wouldn't accept.
 *
 * @example
 * paintDrawing(svg, { colors: { '#a7c248': { hex: '#73c8a5', oklch: 'oklch(0.77 0.0988 165.46)' } } });
 */
export function paintDrawing(svg: string, options: PaintOptions = {}): string {
  return writeDrawing(readDrawing(svg), options);
}
