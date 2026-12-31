import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Size } from '../crop.js';

/** How long one drawing may take, with the start of the process. The largest one of luksic-site needs 0.4 seconds. */
const maxTime = 10_000;

/** The height that a picture of a drawing can have. A very tall drawing could need any amount of memory. */
const maxHeight = 4000;

/** A drawing took too long, or needed too much memory. */
export class TooExpensiveError extends Error {
  override readonly name = 'TooExpensiveError';
}

/** How to draw an SVG. */
export interface DrawPlan {
  /** The frame of the drawing. For a small one, it can be rounded. */
  readonly frame: Size;
  readonly width: number;
  /** Whether the frame is the one of the drawing itself. Then only the file has the exact proportions. */
  readonly isOwnFrame: boolean;
}

/**
 * What the other process runs. It is a text, because an app is bundled into one file. If memory runs out, Linux should
 * stop this process, and not the server.
 */
const script = `
import { writeFileSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';
try { writeFileSync('/proc/self/oom_score_adj', '1000'); } catch {}
const [path, to, options, size] = process.argv.slice(1);
const { default: sharp } = await import(path);
const svg = await buffer(process.stdin);
await sharp(svg, JSON.parse(options)).resize(JSON.parse(size)).png({ compressionLevel: 1 }).toFile(to);
`;

/**
 * Draws an SVG into a PNG. The SVG has to be one that `paintDrawing` has written.
 *
 * It happens in a process of its own, because nothing else can stop `librsvg`: a drawing with some large filters can
 * take minutes, and `timeout` of `sharp` works only between two parts of a picture.
 */
export function drawSvg(svg: string, to: string, { frame, width, isOwnFrame }: DrawPlan): Promise<void> {
  const scale = Math.min(width / frame.width, maxHeight / frame.height);
  const round = (value: number) => Math.max(1, Math.round(value * scale));
  const size = isOwnFrame
    ? { width: round(frame.width), height: maxHeight, fit: 'inside' }
    : { width: round(frame.width), height: round(frame.height), fit: 'fill' };
  // At 72 dots per inch, a drawing has its own size. So it is drawn in the final one, and not enlarged afterwards.
  const density = Math.min(100_000, Math.max(1, 72 * scale));
  // `unlimited` allows long texts, such as photos. The app limits the whole file.
  const options = { density, unlimited: true };
  const path = createRequire(import.meta.url).resolve('sharp');

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--input-type=module', '--eval', script, path, to, JSON.stringify(options), JSON.stringify(size)],
      { stdio: ['pipe', 'ignore', 'pipe'], timeout: maxTime, killSignal: 'SIGKILL' },
    );
    let message = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      message = (message + text).slice(0, 2000);
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else if (signal) reject(new TooExpensiveError('The drawing took too long, or needed too much memory'));
      else reject(new Error(`The drawing can't be drawn: ${message}`));
    });
    // It fails if the process has stopped before it has read everything. `close` says why.
    child.stdin.on('error', () => undefined).end(svg);
  });
}
