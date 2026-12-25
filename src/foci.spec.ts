import { describe, expect, it } from 'vitest';
import { FociSchema } from './index.js';

describe('FociSchema', () => {
  it('accepts names with points, and rounds them', () => {
    expect(FociSchema.parse({ face: [0.12345, 1], 'left-eye2': [0, 0.5] })).toEqual({
      face: [0.123, 1],
      'left-eye2': [0, 0.5],
    });
    expect(FociSchema.parse({})).toEqual({});
  });

  it.each([
    ['a point outside', { face: [1.1, 0] }],
    ['a negative point', { face: [0, -0.1] }],
    ['one coordinate', { face: [0.5] }],
    ['three coordinates', { face: [0.5, 0.5, 0.5] }],
    ['texts', { face: ['0.5', '0.5'] }],
    ['no number', { face: [Number.NaN, 0] }],
    ['a name in capitals', { Face: [0, 0] }],
    ['a name with a slash', { 'a/b': [0, 0] }],
    ['a long name', { [`a${'b'.repeat(50)}`]: [0, 0] }],
    ['the name `center`', { center: [0, 0] }],
    ['the name `auto`', { auto: [0, 0] }],
    ['a list', [[0, 0]]],
    ['too many', Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`f${index}`, [0, 0]]))],
  ])('refuses %s', (_, foci) => {
    expect(FociSchema.safeParse(foci).success).toBe(false);
  });
});
