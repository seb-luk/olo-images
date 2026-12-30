import { type FileColor, readColor } from './colors.js';
import { DrawingError, quote } from './error.js';
import { colorProperties, paints } from './names.js';

/** An element of the same file. */
const reference = /^#([\w.:-]+)$/;

const functions =
  /^(?:url|rgba?|hsla?|oklch|calc|matrix|translate|translateX|translateY|scale|scaleX|scaleY|rotate|skewX|skewY|cubic-bezier|steps|linear)$/i;

/** The value of an attribute or a property. A colour is apart from it, so that it can be replaced. */
export interface Value {
  /** The text without the colour, such as `none` or `url(#gradient)`. */
  readonly text: string;
  readonly color?: FileColor;
}

/** The id in `#id`, or `undefined` if the address leads anywhere else. */
export const readReference = (text: string): string | undefined => reference.exec(text.trim())?.[1];

/** The ids that a value uses with `url(#id)`. */
export const referencesOf = (text: string): string[] =>
  [...text.matchAll(/url\(#([^)]+)\)/g)].flatMap(([, id]) => (id === undefined ? [] : [id]));

/** Checks a text that isn't a colour. It can call only known functions, and lead only to elements of the same file. */
export function readText(name: string, text: string): string {
  const refuse = (): never => {
    throw new DrawingError(`${name}="${quote(text)}" isn't allowed`);
  };
  // A backslash or a comment could hide the name of a function.
  if (/[\\<>{};@!]|\/\*/.test(text)) refuse();
  const value = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/url\(\s*(["']?)([^)"']*)\1\s*\)/gi, (_, __, address: string) => {
      const id = readReference(address);
      return id === undefined ? refuse() : `url(#${id})`;
    });
  if (/["']/.test(value)) refuse();
  for (const [, called = ''] of value.matchAll(/([\w-]*)\s*\(/g)) {
    // Parentheses without a name are part of `calc()`.
    if (called !== '' && !functions.test(called)) refuse();
  }
  if (/url(?!\(#)/i.test(value.replace(/#[\w.:-]+/g, '#'))) refuse();
  return value;
}

const keywords = /^(?:none|currentcolor|inherit)$/i;

/** Reads the value of an attribute or a property. */
export function readValue(name: string, text: string): Value {
  if (!paints.has(name) && !colorProperties.has(name)) {
    const value = readText(name, text);
    // Functions such as `blur()` would go around the limits for filters.
    if (name === 'filter' && !/^(?:none|url\(#[^)]+\))$/.test(value)) {
      throw new DrawingError(`filter="${quote(text)}" isn't allowed, only a <filter> of the file`);
    }
    return { text: value };
  }
  const value = text.trim();
  if (keywords.test(value))
    return { text: value.toLowerCase() === 'currentcolor' ? 'currentColor' : value.toLowerCase() };
  if (paints.has(name) && /^url\(/i.test(value)) {
    const end = value.indexOf(')') + 1;
    const painter = readText(name, value.slice(0, end));
    const rest = value.slice(end).trim();
    if (rest === '') return { text: painter };
    if (rest.toLowerCase() === 'none') return { text: `${painter} none` };
    const color = readColor(rest);
    if (color) return { text: painter, color };
  }
  const color = readColor(value);
  if (!color) throw new DrawingError(`${name}="${quote(text)}" isn't a colour that is known here`);
  return { text: '', color };
}
