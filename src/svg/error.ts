/** Why a drawing isn't accepted. The message names the part, so that somebody can change the export. */
export class DrawingError extends Error {
  override readonly name = 'DrawingError';
}

/** Shortens what a file contains, so that a message stays readable. */
export const quote = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
};
