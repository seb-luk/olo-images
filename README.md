# olo-images

Smaller versions of images: cropped to a ratio around a named focus, resized and compressed as AVIF, WebP or JPEG. With fixed addresses that a frontend and a server share, and a cache with a limit.

> [!NOTE]
> This repository is a public distribution mirror of `olo-images`. Core development takes place in a private monorepo; commits here correspond to tagged releases and verified syncs.

## Installation

```sh
npm install olo-images zod
npm install sharp # only for olo-images/sharp
npm install saxes css-tree # only for olo-images/svg
```

The package is ESM only. `olo-images` and `olo-images/svg` run in browsers and servers. `olo-images/sharp` needs Node.

## Addresses

```ts
import { defineImages } from 'olo-images';

const Images = defineImages({ ratios: ['1x1', '16x9'], widths: { step: 50, max: 2000 } });

Images.format({
  path: 'universe/sam',
  version: '0.2',
  ratio: '16x9', // or `original`
  focus: 'face', // or `center`, or `auto`
  width: 850,
  quality: 'medium', // or `low`, or `high`
  format: 'avif', // or `webp`, or `jpg`
}); // 'universe/sam/0.2/16x9/face/850/medium.avif'

Images.parse('universe/sam/0.2/16x9/face/850/medium.avif'); // the object, or undefined if a part isn't allowed
```

With the size and the foci of an image, the package knows what a rendition looks like:

```ts
const image = { width: 6000, height: 4000, foci: { face: [0.4, 0.3] } } as const;

Images.plan(image, address); // { width: 850, height: 478, region: { … } }
Images.canonical(image, { ...address, width: 830 }); // with the width 850
```

Each rendition has one address, so that it is cached once. `canonical` returns it: the smallest step that is enough, and `center` if nothing is cropped. Images are never enlarged.

## Check an upload

```ts
import { inspectImage } from 'olo-images/sharp';

const { mediaType, width, height } = await inspectImage('/data/uploads/3f1c');
```

It accepts JPEG, PNG, WebP and AVIF, and throws a `MessageError` of `olo-message` for everything else, for damaged files, and for more than 100 million pixels.

## Make renditions

```ts
import { createRenditions } from 'olo-images/sharp';

const renditions = createRenditions({ images: Images, directory: '/data/cache', maxBytes: 5_000_000_000 });
await renditions.setup();

const source = { path: 'universe/sam', version: '0.2', ...image, mediaType: 'image/jpeg', open: () => openOriginal() } as const;

const file = await renditions.read(source, address); // { mediaType, size, stream }, or undefined without this focus
const original = await renditions.readOriginal(source); // full size, without the metadata

await renditions.drop('universe/sam');
```

| Option | Meaning | Default |
| --- | --- | --- |
| `images` | The definition | required |
| `directory` | The folder of the cache. Only one process may use it. | required |
| `maxBytes` | The limit of the cache. The least recently used files go first. | required |
| `maxPixels` | The largest original | 100 million |
| `parallel` | How many images are made at once. Each needs memory. | `2` |
| `qualities` | The numbers behind `low`, `medium` and `high`, for each format | AVIF 45, 55, 70, others 60, 75, 85 |
| `background` | The colour behind transparent images in JPEG | white |
| `logger` | A logger of `olo-logger` | silent |

Read the stream to its end or cancel it. Otherwise the file stays open.

## Clean and paint drawings

An SVG from somebody else can contain scripts and load files. `cleanDrawing` reads it as strict XML, and writes a new one from known elements and attributes only.

```ts
import { rewritePhoto } from 'olo-images/sharp';
import { cleanDrawing, DrawingError, paintDrawing } from 'olo-images/svg';

const drawing = await cleanDrawing(text, { rewritePhoto }); // { svg, width, height, colors: ['#a7c248', '#00cbff'] }

paintDrawing(drawing.svg, {
  colors: { '#a7c248': { hex: '#73c8a5', oklch: 'oklch(0.77 0.0988 165.46)' } }, // the others stay
  frame: Images.frame(drawing, '16x9'), // the whole drawing in the middle of a larger frame
});
```

- **It throws a `DrawingError`** that names what isn't allowed: scripts, links, text, `<foreignObject>`, `<animate>`, and every address outside the file.
- **Animations in CSS stay,** but run only for visitors who haven't asked for less motion.
- **Without `rewritePhoto`,** a drawing with photos inside is refused.
- **Send it with a header as well,** such as `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox`.

`Images.formatDrawing` and `Images.parseDrawing` write and read the address of a drawing:

```ts
Images.formatDrawing({ path: 'universe/calvin-cycle', version: '0.2', ratio: '16x9', theme: 'luksic', mode: 'dark' });
// 'universe/calvin-cycle/0.2/16x9.svg?theme=luksic&mode=dark'
```

With `width`, `quality` and `format`, it is the address of a picture in a format of photos, such as for a link preview. `renditions.readDrawing` makes it.

## License

MIT
