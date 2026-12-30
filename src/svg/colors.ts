import { colorNames } from './color-names.js';

/** A colour without its transparency, as six digits in lower case, such as `#a7c248`. */
export type Hex = string;

/** A colour as it can be written: for programs that only know sRGB, and exactly. */
export interface PaintedColor {
  /** Such as `#a7c248`. */
  readonly hex: Hex;
  /** Such as `oklch(0.77 0.15 120.8)`. */
  readonly oklch: string;
}

/** A colour of a file. */
export interface FileColor {
  readonly hex: Hex;
  /** From 0 to 1. */
  readonly alpha: number;
}

type Triple = readonly [number, number, number];

const clamp = (value: number, max = 1): number => Math.min(max, Math.max(0, value));

const toHex = (rgb: Triple): Hex =>
  `#${rgb
    .map((value) =>
      Math.round(clamp(value) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

// The matrices of OKLab, from CSS Color 4.
const oklchToRgb = ([l, c, h]: Triple): Triple => {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z),
    fromLinear(-1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z),
    fromLinear(-0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z),
  ];
};

const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/** The same colour as `oklch()`, for drawings in which all colours have to be written alike. */
export function toOklch(hex: Hex): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => toLinear(Number.parseInt(hex.slice(at, at + 2), 16) / 255));
  const x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const l = 0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z;
  const u = 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z;
  const v = 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z;
  const chroma = round(Math.hypot(u, v), 5);
  const hue = chroma === 0 ? 0 : round(((Math.atan2(v, u) * 180) / Math.PI + 360) % 360, 2);
  return `oklch(${round(l, 5)} ${chroma} ${hue})`;
}

const hslToRgb = ([h, s, l]: Triple): Triple => {
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
};

const numberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(%|deg)?$/i;

/** A number, or a percentage of `whole`. */
const readNumber = (text: string | undefined, whole: number): number | undefined => {
  const match = text === undefined ? null : numberPattern.exec(text);
  if (!text || !match) return undefined;
  const value = Number.parseFloat(text);
  return match[1] === '%' ? (value / 100) * whole : value;
};

const readFunction = (name: string, body: string): FileColor | undefined => {
  const [values = '', slash, ...more] = body.split('/');
  const parts = values.trim().split(/\s*,\s*|\s+/);
  if (more.length > 0 || parts.length > (slash === undefined ? 4 : 3)) return undefined;
  const alpha = readNumber((slash ?? parts[3] ?? '1').trim(), 1);
  const read = (...wholes: Triple): Triple | undefined => {
    const [a, b, c] = wholes.map((whole, index) => readNumber(parts[index], whole));
    return a === undefined || b === undefined || c === undefined ? undefined : [a, b, c];
  };
  if (alpha === undefined) return undefined;
  const color = (rgb: Triple): FileColor => ({ hex: toHex(rgb), alpha: clamp(alpha) });

  if (name === 'rgb') {
    const rgb = read(255, 255, 255);
    return rgb && color([rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]);
  }
  if (name === 'hsl') {
    const hsl = read(360, 1, 1);
    return hsl && color(hslToRgb([((hsl[0] % 360) + 360) % 360, clamp(hsl[1]), clamp(hsl[2])]));
  }
  const oklch = read(1, 0.4, 360);
  return oklch && color(oklchToRgb(oklch));
};

/** Reads a hex value, a name, `rgb()`, `hsl()` or `oklch()`. `undefined` if it is none of them. */
export function readColor(text: string): FileColor | undefined {
  const value = text.trim().toLowerCase();
  if (value === 'transparent') return { hex: '#000000', alpha: 0 };
  const named = colorNames.get(value);
  if (named) return { hex: `#${named}`, alpha: 1 };
  const [, digits] = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(value) ?? [];
  if (digits) {
    const long = digits.length < 6 ? digits.replace(/./g, '$&$&') : digits;
    return { hex: `#${long.slice(0, 6)}`, alpha: long.length === 8 ? Number.parseInt(long.slice(6), 16) / 255 : 1 };
  }
  const [, name, body] = /^(rgb|hsl|oklch)a?\(([^()]*)\)$/.exec(value) ?? [];
  return name && body !== undefined ? readFunction(name, body) : undefined;
}
