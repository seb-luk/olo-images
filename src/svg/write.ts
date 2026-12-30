import type { Frame } from '../drawings.js';
import { type FileColor, type Hex, type PaintedColor, toOklch } from './colors.js';
import { svgSpace } from './names.js';
import { type Drawing, type DrawingElement, walk } from './read.js';
import type { Setting } from './styles.js';
import type { Value } from './values.js';

export interface WriteOptions {
  /** What to write instead of a colour of the file. All others stay. */
  readonly colors?: Readonly<Record<Hex, PaintedColor>> | undefined;
  readonly frame?: Frame | undefined;
}

const escapes: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeText = (text: string): string => text.replace(/[&<>"]/g, (character) => escapes[character] ?? '');

const join = (...parts: readonly string[]): string => parts.filter((part) => part !== '').join(' ');

const number = (value: number): string => String(Number(value.toFixed(3)));

const attribute = (name: string, value: string): string => ` ${name}="${escapeText(value)}"`;

const allColors = function* ({ root, keyframes }: Drawing): Generator<FileColor> {
  for (const { attributes } of walk(root)) for (const { color } of attributes.values()) if (color) yield color;
  for (const frames of keyframes.values()) {
    for (const { settings } of frames) for (const { value } of settings) if (value.color) yield value.color;
  }
};

/** The colours of a drawing, in the order in which they appear. */
export const colorsOf = (drawing: Drawing): Hex[] => [...new Set([...allColors(drawing)].map(({ hex }) => hex))];

/** Writes a drawing that was read. */
export function writeDrawing(drawing: Drawing, { colors = {}, frame }: WriteOptions = {}): string {
  const { root, keyframes } = drawing;
  const isPainted = colorsOf(drawing).some((hex) => Object.hasOwn(colors, hex));
  // Chrome shows black between a hex value and `oklch()`, so an animated drawing has only one of them.
  const isExact = isPainted && keyframes.size > 0;

  const find = (hex: Hex): PaintedColor | undefined => {
    if (Object.hasOwn(colors, hex)) return colors[hex];
    return isExact ? { hex, oklch: toOklch(hex) } : undefined;
  };

  /** A colour for an animation, which has no second value for older programs. */
  const formatFrameValue = ({ text, color }: Value): string => {
    if (!color) return text;
    const { hex, alpha } = color;
    const oklch = find(hex)?.oklch;
    const transparency = Math.round(alpha * 255);
    if (oklch) return join(text, transparency === 255 ? oklch : oklch.replace(')', ` / ${number(alpha)})`));
    return join(text, transparency === 255 ? hex : `${hex}${transparency.toString(16).padStart(2, '0')}`);
  };
  const formatSetting = ({ name, value }: Setting): string => `${name}:${formatFrameValue(value)}`;

  const classes = new Map<string, string>();
  const classOf = ({ animation }: DrawingElement): string | undefined => {
    if (animation.size === 0) return undefined;
    const text = [...animation].map(([name, value]) => `${name}:${value}`).join(';');
    const name = classes.get(text) ?? `a${classes.size + 1}`;
    classes.set(text, name);
    return name;
  };

  const writeElement = (element: DrawingElement, extra = ''): string => {
    const { name, attributes, style, photo, children } = element;
    let text = '';
    const declarations: string[] = [];
    for (const [key, value] of attributes) {
      const painted = value.color && find(value.color.hex);
      text += attribute(key, value.color ? join(value.text, painted?.hex ?? value.color.hex) : value.text);
      if (painted) declarations.push(`${key}:${join(value.text, painted.oklch)}`);
    }
    for (const [key, value] of style) declarations.push(`${key}:${value.text}`);
    if (photo !== undefined) text += attribute('href', photo);
    const animation = classOf(element);
    if (animation !== undefined) text += attribute('class', animation);
    if (declarations.length > 0) text += attribute('style', declarations.join(';'));
    const content = children.map((child) => writeElement(child)).join('');
    const inside = element === root ? writeStyle() + content : content;
    return inside === '' ? `<${name}${extra}${text}/>` : `<${name}${extra}${text}>${inside}</${name}>`;
  };

  /** The elements are written first, because they give the classes their names. */
  const writeStyle = (): string => {
    if (classes.size === 0) return '';
    const rules = [...classes].map(([text, name]) => `.${name}{${text}}`).join('');
    const steps = [...keyframes].map(
      ([name, frames]) =>
        `@keyframes ${name}{${frames.map(({ at, settings }) => `${at}{${settings.map(formatSetting).join(';')}}`).join('')}}`,
    );
    return `<style>${escapeText(`@media (prefers-reduced-motion:no-preference){${rules}}${steps.join('')}`)}</style>`;
  };

  const space = attribute('xmlns', svgSpace);
  // A shape without a colour is black, and an animation begins with it.
  const isBlack = isExact && !root.attributes.has('fill');
  if (isBlack) root.attributes.set('fill', { text: '', color: { hex: '#000000', alpha: 1 } });
  if (!frame) return writeElement(root, space);

  // Its size in whole numbers, for which the frame was calculated. Otherwise the frame could cut off an edge.
  root.attributes.set('width', { text: String(drawing.width) });
  root.attributes.set('height', { text: String(drawing.height) });
  const { width, height, left, top } = frame;
  const box = `0 0 ${number(width)} ${number(height)}`;
  const outer =
    space + attribute('viewBox', box) + attribute('width', number(width)) + attribute('height', number(height));
  const place = attribute('x', number(left)) + attribute('y', number(top));
  return `<svg${outer}>${writeElement(root, place)}</svg>`;
}
