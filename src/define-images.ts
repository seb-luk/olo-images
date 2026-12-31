import { cropRegion, cropSize, type RatioPair, type Region, type Size } from './crop.js';
import {
  type DrawingAddress,
  type DrawingInput,
  type DrawingPicture,
  type DrawingQuery,
  type Frame,
  frameOf,
  isModeName,
  parseTheme,
} from './drawings.js';
import { type Foci, type FocusPoint, givenFoci, isFocusName } from './foci.js';

/** The media types that an original can have. */
export const originalTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const;

/** The media type of an original. */
export type OriginalType = (typeof originalTypes)[number];

/** How strongly a rendition is compressed. The server decides what each means for a format. */
export const qualities = ['low', 'medium', 'high'] as const;

/** One of `qualities`. */
export type Quality = (typeof qualities)[number];

/** The formats of renditions, as they end an address. */
export const formats = ['avif', 'webp', 'jpg'] as const;

/** One of `formats`. */
export type Format = (typeof formats)[number];

/** Which renditions there can be. The server and the frontend need the same definition. */
export interface ImageDefinition<Ratio extends string = string> {
  /** The ratios besides `original`, such as `16x9`. */
  readonly ratios: readonly Ratio[];
  /** Widths are multiples of `step`, up to `max`. */
  readonly widths: { readonly step: number; readonly max: number };
}

/** What a rendition looks like. */
export interface Rendition<Ratio extends string = string> {
  /** A ratio of the definition, or `original`, which doesn't crop. */
  readonly ratio: Ratio | 'original';
  /** The name of a focus of the image, `center` or `auto`. */
  readonly focus: string;
  /** In pixels. */
  readonly width: number;
  readonly quality: Quality;
  readonly format: Format;
}

/** A rendition of one version of an image. */
export interface ImageAddress<Ratio extends string = string> extends Rendition<Ratio> {
  /** The name of the image, such as `universe/sam-portrait`. */
  readonly path: string;
  /** The version of the original, such as `0.2`. */
  readonly version: string;
}

/** What has to be known about an image: the size when it is upright, and its foci. */
export interface ImageInfo extends Size {
  readonly foci?: Foci | undefined;
}

/** How to make a rendition. */
export interface RenditionPlan extends Size {
  /** The part of the upright image to use. Without it, the renderer chooses a part with the ratio of the size. */
  readonly region?: Region;
}

/** What `defineImages` returns. */
export interface Images<Ratio extends string = string> {
  readonly definition: ImageDefinition<Ratio>;
  /**
   * Reads an address such as `universe/sam/0.2/16x9/face/850/medium.avif`. `undefined` if a part isn't allowed. The
   * width may be between two steps.
   */
  parse(text: string): ImageAddress<Ratio> | undefined;
  /** The text of an address. Throws a `TypeError` if a part isn't allowed. */
  format(address: ImageAddress<Ratio>): string;
  /** The next larger step for a width, or `undefined` if it is larger than allowed. */
  snap(width: number): number | undefined;
  /**
   * The same rendition with the values that count, so that each has only one address: the smallest step that is
   * enough, and `center` if nothing is cropped. `undefined` if the image doesn't have the focus.
   */
  canonical<T extends Rendition<Ratio>>(image: ImageInfo, rendition: T): T | undefined;
  /** What to crop, and the size of the result. `undefined` if the image doesn't have the focus. */
  plan(image: ImageInfo, rendition: Rendition<Ratio>): RenditionPlan | undefined;
  /**
   * Reads the address of a drawing, such as `universe/calvin-cycle/0.2/16x9.svg` or, in a format of photos,
   * `universe/calvin-cycle/0.2/16x9/850/medium.avif`, and its query. `undefined` if a part isn't allowed. A theme or a mode that can't exist is left out, because such a drawing has its own colours.
   */
  parseDrawing(text: string, query?: DrawingQuery): DrawingAddress<Ratio> | undefined;
  /** The text of the address of a drawing, with its query. Throws a `TypeError` if a part isn't allowed. */
  formatDrawing(address: DrawingInput<Ratio>): string;
  /** The smallest frame of a ratio that holds the whole drawing, and where the drawing begins in it. */
  frame(drawing: Size, ratio: Ratio | 'original'): Frame;
}

/** Whether a text can be the name of an image. */
export const isImagePath = (text: string): boolean =>
  text.length <= 200 && /^[a-z0-9][\w.-]*(?:\/[a-z0-9][\w.-]*)*$/i.test(text);

/** Whether a text can be the version of an image. */
export const isImageVersion = (text: string): boolean => text.length <= 30 && /^\d+(?:\.\d+)*$/.test(text);

const includes = <T extends string>(list: readonly T[], text: string): text is T =>
  (list as readonly string[]).includes(text);

const readRatio = (text: string): RatioPair => {
  const [, x, y] = /^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(text) ?? [];
  if (x === undefined || y === undefined) {
    throw new TypeError(`"${text}" isn't a ratio such as "16x9"`);
  }
  return [Number(x), Number(y)];
};

const isStep = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

/**
 * Defines which renditions there can be, and returns the tools for their addresses. Runs everywhere.
 *
 * Throws a `TypeError` if a ratio can't be read, or if the largest width isn't a multiple of the step.
 *
 * @example
 * const Images = defineImages({ ratios: ['1x1', '16x9'], widths: { step: 50, max: 2000 } });
 * Images.format({ path: 'universe/sam', version: '0.2', ratio: '16x9', focus: 'face', width: 850, quality: 'medium', format: 'avif' });
 * // 'universe/sam/0.2/16x9/face/850/medium.avif'
 */
export function defineImages<const Ratio extends string>(definition: ImageDefinition<Ratio>): Images<Ratio> {
  const { step, max } = definition.widths;
  if (!isStep(step) || !isStep(max) || max % step !== 0) {
    throw new TypeError(`The largest width has to be a multiple of the step, but they are ${max} and ${step}`);
  }
  const ratios = new Map<string, RatioPair>(definition.ratios.map((ratio) => [ratio, readRatio(ratio)]));

  const isRatio = (text: string): text is Ratio | 'original' => text === 'original' || ratios.has(text);

  const snap = (width: number): number | undefined =>
    width > 0 && width <= max ? Math.ceil(width / step) * step : undefined;

  /** `auto`, a point, or `undefined` if the image doesn't have the focus. */
  const findFocus = ({ foci = {} }: ImageInfo, name: string): FocusPoint | 'auto' | undefined => {
    if (name === 'auto') return 'auto';
    if (name === 'center') return [0.5, 0.5];
    return Object.hasOwn(foci, name) ? foci[name] : undefined;
  };

  const sizeOf = (image: ImageInfo, ratio: string): Size => {
    const pair = ratios.get(ratio);
    return pair ? cropSize(image, pair) : { width: image.width, height: image.height };
  };

  /** Reads the end of an address, such as `850` and `medium.avif`. */
  const parsePicture = (width: string, file: string): DrawingPicture | undefined => {
    const [quality = '', format = '', ...rest] = file.split('.');
    const isAllowed = /^[1-9]\d{0,8}$/.test(width) && Number(width) <= max && rest.length === 0;
    if (!isAllowed || !includes(qualities, quality) || !includes(formats, format)) return undefined;
    return { width: Number(width), quality, format };
  };

  const parse = (text: string): ImageAddress<Ratio> | undefined => {
    const parts = text.split('/');
    // From the end, because a path has any number of parts.
    const [version = '', ratio = '', focus = '', width = '', file = ''] = parts.splice(-5);
    const path = parts.join('/');
    const picture = parsePicture(width, file);
    if (!isImagePath(path) || !isImageVersion(version) || !isRatio(ratio) || !isFocusName(focus) || !picture) {
      return undefined;
    }
    return { path, version, ratio, focus, ...picture };
  };

  const parseDrawing = (text: string, { theme, mode }: DrawingQuery = {}): DrawingAddress<Ratio> | undefined => {
    const parts = text.split('/');
    const isSvg = text.endsWith('.svg');
    const [version = '', name = '', width = '', file = ''] = parts.splice(isSvg ? -2 : -4);
    const path = parts.join('/');
    const ratio = isSvg ? name.slice(0, -'.svg'.length) : name;
    const picture = isSvg ? {} : parsePicture(width, file);
    if (!isImagePath(path) || !isImageVersion(version) || !isRatio(ratio) || !picture) return undefined;
    const reference = theme === undefined ? undefined : parseTheme(theme);
    return {
      path,
      version,
      ratio,
      ...picture,
      ...(reference && { theme: reference }),
      ...(mode !== undefined && isModeName(mode) && { mode }),
    };
  };

  return Object.freeze({
    definition,
    parse,
    parseDrawing,
    snap,

    format({ path, version, ratio, focus, width, quality, format }) {
      const text = `${path}/${version}/${ratio}/${focus}/${width}/${quality}.${format}`;
      if (!parse(text)) {
        throw new TypeError(`"${text}" isn't an address of a rendition`);
      }
      return text;
    },

    canonical(image, rendition) {
      if (!findFocus(image, rendition.focus)) return undefined;
      const width = snap(Math.min(rendition.width, sizeOf(image, rendition.ratio).width));
      if (width === undefined) return undefined;
      return { ...rendition, width, focus: rendition.ratio === 'original' ? givenFoci[0] : rendition.focus };
    },

    plan(image, rendition) {
      const focus = findFocus(image, rendition.focus);
      if (!focus) return undefined;
      const part = sizeOf(image, rendition.ratio);
      const width = Math.min(rendition.width, part.width);
      const size = { width, height: Math.max(1, Math.round((width * part.height) / part.width)) };
      const ratio = ratios.get(rendition.ratio);
      if (!ratio) return { ...size, region: { left: 0, top: 0, ...part } };
      return focus === 'auto' ? size : { ...size, region: cropRegion(image, ratio, focus) };
    },

    formatDrawing({ path, version, ratio, theme, mode, width, quality, format }) {
      const place = `${path}/${version}/${ratio}`;
      const text = format === undefined ? `${place}.svg` : `${place}/${width}/${quality}.${format}`;
      const parsed = parseDrawing(text, { theme, mode });
      if (!parsed || (theme !== undefined && !parsed.theme) || (mode !== undefined && parsed.mode === undefined)) {
        throw new TypeError(`"${text}" with the theme "${theme}" and the mode "${mode}" isn't an address of a drawing`);
      }
      // Their names need no encoding.
      const query = [
        ...(theme === undefined ? [] : [`theme=${theme}`]),
        ...(mode === undefined ? [] : [`mode=${mode}`]),
      ];
      return query.length > 0 ? `${text}?${query.join('&')}` : text;
    },

    frame({ width, height }, ratio) {
      return frameOf({ width, height }, ratios.get(ratio) ?? [width, height]);
    },
  } satisfies Images<Ratio>);
}
