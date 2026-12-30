import { SaxesParser, type SaxesTagNS } from 'saxes';
import type { Size } from '../crop.js';
import { DrawingError, quote } from './error.js';
import {
  animationProperties,
  attributes,
  cssOnly,
  elements,
  htmlSpace,
  leftOut,
  linkSpace,
  opacityOf,
  presentation,
  svgSpace,
} from './names.js';
import { type Frame, readStyles, type Setting, type Styles, type Target } from './styles.js';
import { readReference, readText, readValue, referencesOf, type Value } from './values.js';

/** A photo inside a drawing. */
export interface Photo {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly data: Uint8Array<ArrayBuffer>;
}

/** An element with everything that it is allowed to have, and nothing else. */
export interface DrawingElement {
  readonly name: string;
  readonly attributes: Map<string, Value>;
  /** Properties that can only be in `style`. */
  readonly style: Map<string, Value>;
  readonly animation: Map<string, string>;
  /** The address of a photo, as data. */
  photo?: string;
  readonly children: DrawingElement[];
}

/** A drawing that was checked completely. */
export interface Drawing extends Size {
  readonly root: DrawingElement;
  readonly keyframes: ReadonlyMap<string, readonly Frame[]>;
}

const limits = { elements: 50_000, depth: 100, expanded: 100_000, filters: 50, blur: 100, photos: 100 } as const;

/** Only so large that a browser isn't slowed down. */
const largest: ReadonlyMap<string, number> = new Map([
  ['stdDeviation', limits.blur],
  ['radius', limits.blur],
  ['order', 7],
  ['numOctaves', 8],
]);

const withReference = new Set(['use', 'pattern', 'linearGradient', 'radialGradient', 'filter']);
const photoAddress = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;

interface RawElement {
  readonly tag: SaxesTagNS;
  readonly children: RawElement[];
}

/** Reads strict XML. Everything that isn't an element or CSS disappears here. */
const readXml = (text: string): { root: RawElement; css: string } => {
  const parser = new SaxesParser({ xmlns: true });
  const open: RawElement[] = [];
  let root: RawElement | undefined;
  let css = '';
  let count = 0;
  const addText = (part: string) => {
    const tag = open.at(-1)?.tag;
    if (tag?.local === 'style' && tag.uri === svgSpace) css += part;
  };
  parser.on('error', (error) => {
    throw new DrawingError(`The XML is wrong: ${quote(error.message)}`);
  });
  parser.on('doctype', (doctype) => {
    if (doctype.includes('[')) throw new DrawingError('A DOCTYPE with entities is not allowed');
  });
  parser.on('opentag', (tag) => {
    count += 1;
    if (count > limits.elements) throw new DrawingError(`There are more than ${limits.elements} elements`);
    if (open.length >= limits.depth) throw new DrawingError(`Elements are nested more than ${limits.depth} deep`);
    const element = { tag, children: [] };
    const parent = open.at(-1);
    if (parent) parent.children.push(element);
    else root = element;
    open.push(element);
  });
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.on('closetag', () => {
    if (open.at(-1)?.tag.local === 'style') css += '\n';
    open.pop();
  });
  parser.write(text.replace(/^\uFEFF/, '')).close();
  if (root?.tag.local !== 'svg' || root.tag.uri !== svgSpace) throw new DrawingError('The file is not an SVG');
  return { root, css };
};

const readNumbers = (text: string): number[] =>
  text
    .trim()
    .split(/[\s,]+/)
    .map(Number);

const readSize = (text: string | undefined): number | undefined => {
  const [, number] = /^\s*(\d+\.?\d*|\.\d+)(?:px)?\s*$/.exec(text ?? '') ?? [];
  return number === undefined ? undefined : Number(number);
};

const checkSize = (name: string, text: string): void => {
  const max = largest.get(name);
  if (max === undefined) return;
  if (!readNumbers(text).every((number) => number >= -max && number <= max)) {
    throw new DrawingError(`${name}="${quote(text)}" is larger than ${max}`);
  }
};

/** Moves the transparency of colours into properties of their own, so that a colour can be replaced as a whole. */
const separateOpacity = (values: Map<string, Value>): void => {
  for (const [name, { text, color }] of [...values]) {
    if (!color || color.alpha === 1) continue;
    const opacity = opacityOf.get(name);
    if (!opacity) throw new DrawingError(`${name} can't have a transparent colour`);
    const own = values.get(opacity)?.text;
    const factor = own === undefined ? 1 : Number.parseFloat(own) / (own.endsWith('%') ? 100 : 1);
    values.set(name, { text, color: { ...color, alpha: 1 } });
    values.set(opacity, { text: String(Number((color.alpha * (Number.isFinite(factor) ? factor : 1)).toFixed(4))) });
  }
};

const applySettings = (element: DrawingElement, settings: readonly Setting[]): void => {
  for (const { name, value } of settings) {
    if (animationProperties.has(name)) {
      // The short form sets all the others anew.
      if (name === 'animation') element.animation.clear();
      element.animation.delete(name);
      element.animation.set(name, value.text);
    } else if (cssOnly.has(name)) element.style.set(name, value);
    else element.attributes.set(name, value);
  }
};

const readElement = (raw: RawElement, parents: readonly Target[], styles: Styles): DrawingElement | undefined => {
  const { local: name, uri } = raw.tag;
  // Programs keep data of their own in the file. HTML isn't data, because a browser runs it.
  if (uri !== svgSpace && uri !== htmlSpace) return undefined;
  if (uri === svgSpace && leftOut.has(name)) return undefined;
  if (uri === htmlSpace || !elements.has(name)) throw new DrawingError(`<${quote(raw.tag.name)}> isn't allowed`);

  const element: DrawingElement = { name, attributes: new Map(), style: new Map(), animation: new Map(), children: [] };
  let own: string | undefined;
  let classes: string[] = [];
  let id: string | undefined;
  for (const { local, uri: space, prefix, value } of Object.values(raw.tag.attributes)) {
    if (/^on/i.test(local)) throw new DrawingError(`${quote(local)} isn't allowed`);
    if (local === 'href' && (space === '' || space === linkSpace)) {
      if (name === 'image') {
        if (!photoAddress.test(value))
          throw new DrawingError('An <image> can only contain a PNG, JPEG or WebP as data');
        element.photo = value.replace(/\s+/g, '');
      } else if (withReference.has(name)) {
        const target = readReference(value);
        if (target === undefined) throw new DrawingError(`href="${quote(value)}" leads out of the file`);
        element.attributes.set('href', { text: `#${target}` });
      }
    } else if (prefix !== '') {
      // Such as xml:space, or data of a drawing program.
    } else if (local === 'style') own = value;
    else if (local === 'class') classes = value.trim().split(/\s+/);
    else if (local === 'id') {
      id = value;
      if (readReference(`#${value}`) !== undefined) element.attributes.set('id', { text: value });
    } else if (presentation.has(local)) element.attributes.set(local, readValue(local, value));
    else if (attributes.has(local)) {
      checkSize(local, value);
      element.attributes.set(local, { text: readText(local, value) });
    }
  }
  if (name === 'image' && element.photo === undefined) return undefined;

  const target = { name, id, classes };
  applySettings(element, styles.settingsFor(target, parents, own));
  separateOpacity(element.attributes);
  const nested = [...parents, target];
  for (const child of raw.children) {
    const read = readElement(child, nested, styles);
    if (read) element.children.push(read);
  }
  return element;
};

/** All elements, from the outside to the inside. */
export function* walk(element: DrawingElement): Generator<DrawingElement> {
  yield element;
  for (const child of element.children) yield* walk(child);
}

const referencesIn = (element: DrawingElement): string[] => [
  ...[...element.attributes.values()].flatMap(({ text }) =>
    text.startsWith('#') ? [text.slice(1)] : referencesOf(text),
  ),
];

/** Counts what a browser has to draw. A small file could repeat itself without end. */
const checkExpanded = (root: DrawingElement): void => {
  const byId = new Map<string, DrawingElement>();
  for (const element of walk(root)) {
    const id = element.attributes.get('id')?.text;
    if (id !== undefined && !byId.has(id)) byId.set(id, element);
  }
  const known = new Map<DrawingElement, { elements: number; filters: number }>();
  const open = new Set<DrawingElement>();
  const count = (element: DrawingElement) => {
    const found = known.get(element);
    if (found) return found;
    if (open.has(element)) throw new DrawingError('An element uses itself');
    open.add(element);
    const total = { elements: 1, filters: element.attributes.get('filter')?.text.startsWith('url') ? 1 : 0 };
    const used = referencesIn(element).flatMap((id) => byId.get(id) ?? []);
    for (const part of [...element.children, ...used]) {
      const { elements: more, filters } = count(part);
      total.elements += more;
      total.filters += filters;
      if (total.elements > limits.expanded) throw new DrawingError('The drawing repeats too many elements');
      if (total.filters > limits.filters) throw new DrawingError(`There are more than ${limits.filters} filters`);
    }
    open.delete(element);
    known.set(element, total);
    return total;
  };
  count(root);
};

/** Ids that nothing uses are often names from the drawing program. */
const removeUnusedIds = (root: DrawingElement, keyframes: Drawing['keyframes']): void => {
  const used = new Set<string>();
  for (const element of walk(root)) for (const id of referencesIn(element)) used.add(id);
  for (const frames of keyframes.values()) {
    for (const { settings } of frames)
      for (const { value } of settings) for (const id of referencesOf(value.text)) used.add(id);
  }
  for (const { attributes: own } of walk(root)) if (!used.has(own.get('id')?.text ?? '')) own.delete('id');
};

const hasAnimation = ({ animation }: DrawingElement): boolean =>
  animation.size > 0 &&
  animation.get('animation-name') !== 'none' &&
  (animation.get('animation') !== 'none' || animation.has('animation-name'));

/** Gives the root the size of its `viewBox`, so that a browser and `sharp` know how large the drawing is. */
const readFrame = ({ attributes: own }: DrawingElement): Size => {
  const box = own.get('viewBox')?.text;
  const [left = 0, top = 0, width = 0, height = 0, ...more] =
    box === undefined
      ? [0, 0, readSize(own.get('width')?.text) ?? 0, readSize(own.get('height')?.text) ?? 0]
      : readNumbers(box);
  if (more.length > 0 || ![left, top].every(Number.isFinite) || !(width > 0 && height > 0 && width + height < 1e6)) {
    throw new DrawingError('The <svg> needs a viewBox with a width and a height');
  }
  const size = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  for (const name of ['x', 'y', 'preserveAspectRatio', 'overflow', 'width', 'height']) own.delete(name);
  own.set('viewBox', { text: [left, top, width, height].join(' ') });
  // Exact, because rounding would stretch a small drawing or leave a gap.
  own.set('width', { text: String(width) });
  own.set('height', { text: String(height) });
  return size;
};

/** Reads a file, and keeps only what is known. Throws a `DrawingError` for what isn't allowed. */
export function readDrawing(text: string): Drawing {
  const { root: raw, css } = readXml(text);
  const styles = readStyles(css);
  const root = readElement(raw, [], styles);
  if (!root) throw new DrawingError('The file is not an SVG');
  const size = readFrame(root);
  checkExpanded(root);

  let animations = 0;
  let photos = 0;
  for (const element of walk(root)) {
    if (hasAnimation(element)) animations += 1;
    else element.animation.clear();
    if (element.photo !== undefined) photos += 1;
  }
  if (photos > limits.photos) throw new DrawingError(`There are more than ${limits.photos} photos`);
  const keyframes = animations > 0 ? styles.keyframes : new Map<string, readonly Frame[]>();
  removeUnusedIds(root, keyframes);
  return { ...size, root, keyframes };
}
