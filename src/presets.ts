/**
 * The values that Oloteo's image server and its frontend share.
 *
 * @example
 * export const Images = defineImages(oloteoImages);
 */
export const oloteoImages = {
  ratios: ['1x1', '2x1', '4x7', '16x9'],
  widths: { step: 50, max: 2000 },
} as const;
