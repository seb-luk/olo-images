/// <reference path="./css-tree.d.ts" />
import type { Atrule, CssNode, Declaration, Rule, Selector } from 'css-tree';
import parse from 'css-tree/parser';
import { DrawingError, quote } from './error.js';
import { animated, animationProperties, cssOnly, presentation } from './names.js';
import { readText, readValue, type Value } from './values.js';

/** A property that a rule or an element sets. */
export interface Setting {
  readonly name: string;
  readonly value: Value;
}

/** What an element is for a selector. */
export interface Target {
  readonly name: string;
  readonly id: string | undefined;
  readonly classes: readonly string[];
}

/** One step of an animation. */
export interface Frame {
  /** Such as `0%,50%`. */
  readonly at: string;
  readonly settings: readonly Setting[];
}

export interface Styles {
  /** The settings for an element, the most important ones last. `parents` begins with the root. */
  settingsFor(target: Target, parents: readonly Target[], own: string | undefined): Setting[];
  readonly keyframes: ReadonlyMap<string, readonly Frame[]>;
}

interface Part {
  readonly test: (target: Target) => boolean;
  /** Whether it has to be the direct parent of the next part. */
  readonly direct: boolean;
}

interface StyleRule {
  readonly parts: readonly Part[];
  readonly weight: number;
  readonly normal: readonly Setting[];
  readonly important: readonly Setting[];
}

const maxFrames = 2000;
const maxRules = 5000;

const read = (text: string, context: 'stylesheet' | 'declarationList'): CssNode =>
  parse(text, {
    context,
    parseValue: false,
    parseAtrulePrelude: false,
    onParseError: () => {
      throw new DrawingError(`The CSS "${quote(text)}" can't be read`);
    },
  });

const isAnimation = (name: string): boolean => animationProperties.has(name);

/** Reads declarations. What has no effect on a drawing is left out, such as fonts. */
const readDeclarations = (nodes: Iterable<CssNode>, isAllowed?: (name: string) => boolean) => {
  const normal: Setting[] = [];
  const important: Setting[] = [];
  for (const node of nodes) {
    if (node.type !== 'Declaration') throw new DrawingError('Rules inside of CSS rules are not allowed');
    const { property, value, important: isImportant } = node as Declaration;
    const name = property.toLowerCase();
    // Without a prefix it is there as well, or no browser needs it.
    if (name.startsWith('-')) continue;
    if (isAllowed && !isAllowed(name)) throw new DrawingError(`The property "${quote(name)}" isn't allowed here`);
    if (!presentation.has(name) && !cssOnly.has(name) && !isAnimation(name)) continue;
    const text = value.type === 'Raw' ? value.value : '';
    const setting = { name, value: isAnimation(name) ? { text: readText(name, text) } : readValue(name, text) };
    (isImportant ? important : normal).push(setting);
  }
  return { normal, important };
};

const readSelector = ({ children }: Selector): Pick<StyleRule, 'parts' | 'weight'> => {
  const parts: Part[] = [];
  let tests: ((target: Target) => boolean)[] = [];
  let weight = 0;
  const close = (direct: boolean) => {
    const all = tests;
    parts.push({ test: (target) => all.every((test) => test(target)), direct });
    tests = [];
  };
  for (const node of children) {
    if (node.type === 'ClassSelector') {
      tests.push(({ classes }) => classes.includes(node.name));
      weight += 1_000;
    } else if (node.type === 'IdSelector') {
      tests.push(({ id }) => id === node.name);
      weight += 1_000_000;
    } else if (node.type === 'TypeSelector') {
      if (node.name !== '*') {
        tests.push(({ name }) => name === node.name);
        weight += 1;
      }
    } else if (node.type === 'Combinator' && (node.name === ' ' || node.name === '>')) {
      close(node.name === '>');
    } else {
      throw new DrawingError('CSS selectors can only have elements, classes and ids');
    }
  }
  close(false);
  return { parts, weight };
};

const matches = (parts: readonly Part[], target: Target, parents: readonly Target[]): boolean => {
  const last = parts.at(-1);
  if (!last?.test(target)) return false;
  const find = (part: number, parent: number): boolean => {
    const wanted = parts[part];
    if (!wanted) return true;
    for (let at = parent; at >= 0; at -= 1) {
      const candidate = parents[at];
      if (candidate && wanted.test(candidate) && find(part - 1, at - 1)) return true;
      if (wanted.direct) return false;
    }
    return false;
  };
  return find(parts.length - 2, parents.length - 1);
};

const textOf = (node: CssNode | null): string => (node?.type === 'Raw' ? node.value.replace(/\s+/g, ' ').trim() : '');

/** Reads the texts of all `<style>` elements together. */
export function readStyles(text: string): Styles {
  const rules: StyleRule[] = [];
  const keyframes = new Map<string, readonly Frame[]>();
  let frames = 0;

  const addRule = ({ prelude, block }: Rule, isAllowed?: (name: string) => boolean) => {
    if (prelude.type !== 'SelectorList') throw new DrawingError('A CSS selector can not be read');
    const declarations = readDeclarations(block.children, isAllowed);
    for (const selector of prelude.children) {
      if (rules.length >= maxRules) throw new DrawingError(`There are more than ${maxRules} CSS rules`);
      rules.push({ ...readSelector(selector as Selector), ...declarations });
    }
  };

  const addKeyframes = ({ prelude, block }: Atrule) => {
    const name = textOf(prelude);
    if (!/^[a-z_][\w-]*$/i.test(name))
      throw new DrawingError(`@keyframes ${quote(name)} has a name that isn't allowed`);
    const steps: Frame[] = [];
    for (const node of block?.children ?? []) {
      if (node.type !== 'Rule' || node.prelude.type !== 'SelectorList') throw new DrawingError('@keyframes is wrong');
      frames += 1;
      if (frames > maxFrames) throw new DrawingError(`The animations have more than ${maxFrames} steps`);
      const at: string[] = [];
      for (const selector of node.prelude.children) {
        const [part, ...more] = selector.type === 'Selector' ? [...selector.children] : [];
        if (part?.type === 'Percentage' && more.length === 0) at.push(`${part.value}%`);
        else if (part?.type === 'TypeSelector' && /^(?:from|to)$/i.test(part.name)) at.push(part.name.toLowerCase());
        else throw new DrawingError('A step of @keyframes is wrong');
      }
      const isAllowed = (property: string) => animated.has(property) || property === 'animation-timing-function';
      steps.push({ at: at.join(','), settings: readDeclarations(node.block.children, isAllowed).normal });
    }
    keyframes.set(name, steps);
  };

  const addMedia = ({ prelude, block }: Atrule) => {
    const [, wish] =
      /^\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)$/i.exec(textOf(prelude)) ?? [];
    const isMedia = /^\(\s*prefers-reduced-motion/i.test(textOf(prelude));
    if (!isMedia) throw new DrawingError(`@media ${quote(textOf(prelude))} isn't allowed`);
    for (const node of block?.children ?? []) {
      if (node.type !== 'Rule') throw new DrawingError('@media can only have simple rules');
      if (wish?.toLowerCase() === 'no-preference') addRule(node, isAnimation);
      // Without motion, the drawing always stands still, so there is nothing to keep.
      else readDeclarations(node.block.children, isAnimation);
    }
  };

  if (text.trim() !== '') {
    const sheet = read(text, 'stylesheet');
    for (const node of sheet.type === 'StyleSheet' ? sheet.children : []) {
      if (node.type === 'Rule') addRule(node);
      else if (node.type === 'Atrule' && node.name === 'keyframes') addKeyframes(node);
      else if (node.type === 'Atrule' && node.name === 'media') addMedia(node);
      else if (node.type === 'Atrule' && /^-\w+-keyframes$/.test(node.name)) continue;
      else if (node.type !== 'Comment') {
        throw new DrawingError(node.type === 'Atrule' ? `@${quote(node.name)} isn't allowed` : 'The CSS is wrong');
      }
    }
  }
  // Rules of the same weight stay in their order.
  rules.sort((one, other) => one.weight - other.weight);

  return {
    keyframes,
    settingsFor(target, parents, own) {
      const found = rules.filter(({ parts }) => matches(parts, target, parents));
      const list = own === undefined || own.trim() === '' ? undefined : read(own, 'declarationList');
      const inline = readDeclarations(list?.type === 'DeclarationList' ? list.children : []);
      return [
        ...found.flatMap(({ normal }) => normal),
        ...inline.normal,
        ...found.flatMap(({ important }) => important),
        ...inline.important,
      ];
    },
  };
}
