import type { RatioPair, Size } from './crop.js';
import type { Format, Quality } from './define-images.js';

/** The media type of an original that is a drawing. */
export const drawingType = 'image/svg+xml';

/** Which theme gives a drawing its colours. Without a version, the current one counts. */
export interface ThemeReference {
  readonly name: string;
  readonly version?: string;
}

/** What the query of the address of a drawing can say. */
export interface DrawingQuery {
  /** The name of a theme, such as `luksic`, or with a version, such as `luksic-0.2`. */
  readonly theme?: string | undefined;
  /** Such as `dark`. */
  readonly mode?: string | undefined;
}

/** One version of a drawing in a frame. */
export interface DrawingPlace<Ratio extends string = string> {
  /** The name of the drawing, such as `universe/calvin-cycle`. */
  readonly path: string;
  /** The version of the original, such as `0.2`. */
  readonly version: string;
  /** A ratio of the definition, or `original`, which is the frame of the drawing itself. */
  readonly ratio: Ratio | 'original';
}

/** How a drawing looks in a format of photos. */
export interface DrawingPicture {
  /** In pixels. */
  readonly width: number;
  readonly quality: Quality;
  readonly format: Format;
}

/** An SVG has none of them. */
type PictureOrSvg = DrawingPicture | { readonly [Key in keyof DrawingPicture]?: undefined };

/** What `formatDrawing` needs. Without `width`, `quality` and `format`, it is the address of an SVG. */
export type DrawingInput<Ratio extends string = string> = DrawingPlace<Ratio> & DrawingQuery & PictureOrSvg;

/** What `parseDrawing` returns. Without `format`, it is an SVG. */
export type DrawingAddress<Ratio extends string = string> = DrawingPlace<Ratio> & {
  readonly theme?: ThemeReference;
  readonly mode?: string;
} & PictureOrSvg;

/** A frame, and where the drawing begins in it. */
export interface Frame extends Size {
  readonly left: number;
  readonly top: number;
}

/** Whether a text can be the name of a theme. */
export const isThemeName = (text: string): boolean => text.length <= 50 && /^[a-z][a-z0-9-]*$/.test(text);

/** Whether a text can be the name of a mode. The rules are those for a theme. */
export const isModeName = isThemeName;

/** Reads `luksic` or `luksic-0.2`. A name has no dot, so a number with one is always a version. */
export function parseTheme(text: string): ThemeReference | undefined {
  const [, start = text, version] = /^(.*)-(\d+(?:\.\d+)+)$/.exec(text) ?? [];
  if (!isThemeName(start) || (version !== undefined && version.length > 30)) return undefined;
  return { name: start, ...(version !== undefined && { version }) };
}

/** The smallest frame with a ratio that holds the whole drawing, which is in its middle. */
export function frameOf({ width, height }: Size, [x, y]: RatioPair): Frame {
  const size = width * y >= height * x ? { width, height: (width * y) / x } : { width: (height * x) / y, height };
  return { ...size, left: (size.width - width) / 2, top: (size.height - height) / 2 };
}
