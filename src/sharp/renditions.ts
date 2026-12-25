import { type Logger, silentLogger } from 'olo-logger';
import sharp from 'sharp';
import type { ImageInfo, Images, OriginalType, Rendition } from '../define-images.js';
import { FileCache } from './cache.js';
import { TemporaryFolder, writeStream } from './files.js';
import { defaultMaxPixels } from './inspect.js';
import { createLimit } from './limit.js';
import { defaultQualities, mediaTypes, type QualityNumbers, renderImage, rewriteImage } from './render.js';

/** An original, and how to read it. */
export interface ImageSource extends ImageInfo {
  readonly path: string;
  /** Together with the path, it stands for a content that never changes. */
  readonly version: string;
  readonly mediaType: OriginalType;
  /** Returns the original as a stream. Called only if something has to be made of it. */
  open(): Promise<ReadableStream<Uint8Array>> | ReadableStream<Uint8Array>;
}

/** An image to send. Its stream has to be read to its end, or cancelled. */
export interface ImageFile {
  readonly mediaType: string;
  /** In bytes. */
  readonly size: number;
  readonly stream: ReadableStream<Uint8Array>;
}

/** Options of a single call. */
export interface ReadOptions {
  /** Groups what is logged, for example the operation of a request. Default: the logger of `createRenditions`. */
  readonly logger?: Logger;
}

/** Options of `createRenditions`. */
export interface RenditionsOptions<Ratio extends string = string> {
  readonly images: Images<Ratio>;
  /** The folder of the cache. Nothing else may be in it, and no other process may use it. */
  readonly directory: string;
  /** How large the cache may become. */
  readonly maxBytes: number;
  /** The largest number of pixels of an original. Default: 100 million. */
  readonly maxPixels?: number;
  /** How many images are made at the same time. Each needs memory. Default: 2. */
  readonly parallel?: number;
  /** The numbers behind `low`, `medium` and `high`, for the formats that shouldn't have the defaults. */
  readonly qualities?: Partial<QualityNumbers>;
  /** The colour behind transparent images in JPEG. Default: white. */
  readonly background?: string;
  /** Default: silent. */
  readonly logger?: Logger;
}

/** What `createRenditions` returns. */
export interface Renditions<Ratio extends string = string> {
  /** Creates the folder, deletes unfinished files, and measures the cache. Has to be called first. */
  setup(): Promise<void>;
  /** A rendition from the cache, or a new one. `undefined` if the image doesn't have the focus, or was dropped. */
  read(source: ImageSource, rendition: Rendition<Ratio>, options?: ReadOptions): Promise<ImageFile | undefined>;
  /** The original in its own type and size, without its metadata. `undefined` if it was dropped meanwhile. */
  readOriginal(source: ImageSource, options?: ReadOptions): Promise<ImageFile | undefined>;
  /** Deletes the renditions of an image, or of one of its versions, also those that are being made. */
  drop(path: string, version?: string): Promise<void>;
}

const endings = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' } as const;

/** A file that is being made. */
interface Running {
  readonly path: string;
  readonly version: string;
  isDropped: boolean;
  readonly done: Promise<void>;
}

/**
 * Makes renditions, and keeps them in a folder with a limit. Node only.
 *
 * It turns off the cache in memory that `sharp` has for the whole process, because no file is read twice.
 *
 * @example
 * const renditions = createRenditions({ images: Images, directory: '/data/cache', maxBytes: 5e9, logger });
 * await renditions.setup();
 * const file = await renditions.read(source, address);
 */
export function createRenditions<Ratio extends string>({
  images,
  directory,
  maxBytes,
  maxPixels = defaultMaxPixels,
  parallel = 2,
  qualities,
  background = '#fff',
  logger = silentLogger,
}: RenditionsOptions<Ratio>): Renditions<Ratio> {
  sharp.cache(false);
  const numbers: QualityNumbers = { ...defaultQualities, ...qualities };
  const settings = { maxPixels, background };
  const cache = new FileCache(directory, maxBytes);
  const temporary = new TemporaryFolder(directory);
  const limit = createLimit(parallel);
  const running = new Map<string, Running>();

  const sweep = (log: Logger): void => {
    if (!cache.isFull) return;
    log
      .run('images.sweep', async (op) => op.succeed({ ...(await cache.sweep()) }))
      // The image is there already. The next one tries again, and the logger has the error.
      .catch(() => undefined);
  };

  const make = (
    source: ImageSource,
    name: string,
    log: Logger,
    render: (from: string, to: string) => Promise<void>,
  ): Running => {
    const { path, version } = source;
    const work = async (): Promise<void> => {
      await log.run('images.render', { attributes: { path, version, rendition: name } }, (op) =>
        temporary.use((from) =>
          temporary.use(async (to) => {
            if (own.isDropped) return;
            await writeStream(from, await source.open());
            await render(from, to);
            // `drop` waits for this, and deletes the file if it was too late here.
            if (!own.isDropped) op.succeed({ size: await cache.add(path, version, name, to) });
          }),
        ),
      );
    };
    // The work begins after `own` exists.
    const own: Running = { path, version, isDropped: false, done: Promise.resolve().then(() => limit(work)) };
    return own;
  };

  const readFile = async (
    source: ImageSource,
    name: string,
    mediaType: string,
    log: Logger,
    render: (from: string, to: string) => Promise<void>,
  ): Promise<ImageFile | undefined> => {
    const { path, version } = source;
    const key = `${path}/${version}/${name}`;
    // A new file could be deleted again before it is opened, if the cache is much too small.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const file = await cache.read(path, version, name);
      if (file) {
        sweep(log);
        return { mediaType, ...file };
      }
      let own = running.get(key);
      if (!own) {
        const started = make(source, name, log, render);
        own = started;
        running.set(key, started);
        const end = () => {
          if (running.get(key) === started) running.delete(key);
        };
        started.done.then(end, end);
      }
      await own.done;
      if (own.isDropped) return undefined;
    }
    throw new Error('A rendition was deleted from the cache each time before it could be read');
  };

  return {
    async setup() {
      await cache.setup();
      await temporary.setup();
      sweep(logger);
    },

    async read(source, rendition, { logger: log = logger } = {}) {
      const canonical = images.canonical(source, rendition);
      const plan = canonical && images.plan(source, canonical);
      if (!canonical || !plan) return undefined;
      const { ratio, focus, width, quality, format } = canonical;
      return readFile(source, `${ratio}~${focus}~${width}~${quality}.${format}`, mediaTypes[format], log, (from, to) =>
        renderImage(from, to, plan, { format, quality: numbers[format][quality] }, settings),
      );
    },

    readOriginal(source, { logger: log = logger } = {}) {
      const { mediaType } = source;
      return readFile(source, `original.${endings[mediaType]}`, mediaType, log, (from, to) =>
        rewriteImage(from, to, mediaType, settings),
      );
    },

    async drop(path, version) {
      const concerned = [...running.values()].filter(
        (one) => one.path === path && (version === undefined || one.version === version),
      );
      for (const one of concerned) one.isDropped = true;
      await Promise.allSettled(concerned.map(({ done }) => done));
      await cache.drop(path, version);
    },
  };
}
