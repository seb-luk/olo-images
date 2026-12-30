import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { readColor, toOklch } from './colors.js';
import { cleanDrawing, DrawingError, type Photo, paintDrawing } from './index.js';

const wrap = (content: string, attributes = 'viewBox="0 0 100 50"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${content}</svg>`;
const clean = async (content: string, attributes?: string) => (await cleanDrawing(wrap(content, attributes))).svg;
const start = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"';

const green = { hex: '#73c8a5', oklch: 'oklch(0.77 0.0988 165.46)' };

const pixels = (svg: string) => sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();

describe('cleanDrawing', () => {
  it('keeps shapes, and returns the size and the colours', async () => {
    const drawing = await cleanDrawing(
      wrap('<path fill="#ABC" d="M0 0h10v10z"/><rect width="5" height="5" fill="red"/>'),
    );
    expect(drawing).toEqual({
      svg: `${start}><path fill="#aabbcc" d="M0 0h10v10z"/><rect width="5" height="5" fill="#ff0000"/></svg>`,
      width: 100,
      height: 50,
      colors: ['#aabbcc', '#ff0000'],
    });
  });

  it('leaves out what has no effect', async () => {
    const text = `<title>name</title><desc>x</desc><!-- c --><metadata><a/></metadata><g data-name="x" id="layer" class="none"/>`;
    expect(await clean(text)).toBe(`${start}><g/></svg>`);
    expect(await clean('<x:view xmlns:x="http://www.inkscape.org/"/><g x:label="a" xmlns:x="urn:x"/>')).toBe(
      `${start}><g/></svg>`,
    );
  });

  it('keeps ids that are used', async () => {
    const text = '<defs><path id="a" d="M0 0"/></defs><use xlink:href="#a"/>';
    expect(await clean(text)).toBe(`${start}><defs><path id="a" d="M0 0"/></defs><use href="#a"/></svg>`);
  });

  it('applies CSS as a browser does', async () => {
    const css = '#b{fill:#000003}.x{fill:#000002}path{fill:#000001}g>.y{fill:#000004!important}g path.z{fill:#000005}';
    const text = `<style>${css}</style><path fill="#fff"/><path class="x"/><path class="x" id="b"/><g><path class="x y" style="fill:#000006"/><g><path class="y"/><path class="z"/></g></g><path class="z x" style="fill:#000007"/>`;
    const { colors } = await cleanDrawing(wrap(text));
    expect(colors).toEqual(['#000001', '#000002', '#000003', '#000004', '#000005', '#000007']);
  });

  it('separates the transparency of a colour', async () => {
    expect(await clean('<path style="fill:rgba(255,0,0,.5);fill-opacity:.5"/>')).toContain(
      'fill="#ff0000" fill-opacity="0.25"',
    );
    await expect(clean('<g color="#ff000080"/>')).rejects.toThrow(DrawingError);
  });

  it('takes the size from width and height if there is no viewBox', async () => {
    const drawing = await cleanDrawing(wrap('', 'width="40px" height="20.4"'));
    expect(drawing).toMatchObject({ width: 40, height: 20 });
    expect(drawing.svg).toContain('viewBox="0 0 40 20.4"');
    await expect(cleanDrawing(wrap('', 'width="100%"'))).rejects.toThrow('viewBox');
  });

  it('writes photos anew', async () => {
    const image = '<image width="1" height="1" href="data:image/png;base64,AAEC"/>';
    await expect(clean(image)).rejects.toThrow(DrawingError);
    const seen: Photo[] = [];
    const { svg } = await cleanDrawing(wrap(image), {
      rewritePhoto: async (photo) => {
        seen.push(photo);
        return { mediaType: 'image/webp', data: new Uint8Array([3, 4]) };
      },
    });
    expect(seen).toEqual([{ mediaType: 'image/png', data: new Uint8Array([0, 1, 2]) }]);
    expect(svg).toContain('href="data:image/webp;base64,AwQ="');
  });

  const repeated = Array.from(
    { length: 12 },
    (_, at) => `<g id="a${at + 1}">${`<use href="#a${at}"/>`.repeat(10)}</g>`,
  );
  const filters = '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter>';
  it.each([
    ['a script', '<script>x()</script>'],
    ['a script in capitals', '<SCRIPT>x()</SCRIPT>'],
    ['HTML', '<h:script xmlns:h="http://www.w3.org/1999/xhtml">x()</h:script>'],
    ['foreignObject', '<foreignObject/>'],
    ['an event', '<path onclick="x()"/>'],
    ['a link', '<a xlink:href="javascript:x()"/>'],
    ['SMIL', '<path><animate attributeName="d"/></path>'],
    ['set', '<set attributeName="href" to="javascript:x()"/>'],
    ['text', '<text>Hi</text>'],
    ['feImage', '<filter id="f"><feImage href="https://e.test/a"/></filter>'],
    ['use of another file', '<use href="https://e.test/a.svg#x"/>'],
    ['use of data', '<use href="data:image/svg+xml,x#x"/>'],
    ['a photo from elsewhere', '<image href="https://e.test/t.png"/>'],
    ['an SVG in an image', '<image href="data:image/svg+xml;base64,AAAA"/>'],
    ['@import', '<style>@import "https://e.test/a.css";</style>'],
    ['@font-face', '<style>@font-face{src:url(https://e.test/a)}</style>'],
    ['another @media', '<style>@media (prefers-color-scheme:dark){.a{fill:red}}</style>'],
    ['shapes in @media', '<style>@media (prefers-reduced-motion:reduce){.a{fill:red}}</style>'],
    ['an address in CSS', '<style>.a{fill:url(https://e.test/x#y)}</style><path class="a"/>'],
    ['an address in quotes', `<path fill="url('//e.test/x#y')"/>`],
    ['an escaped address', '<path style="mask:u\\72l(https://e.test/x)"/>'],
    ['an address behind a comment', '<path style="mask:url(/**/https://e.test/x)"/>'],
    ['image-set', '<path mask="image-set(&quot;https://e.test/x&quot; 1x)"/>'],
    ['a variable', '<path fill="var(--x)"/>'],
    ['a filter function', '<path filter="blur(900px)"/>'],
    ['a large blur', '<filter id="f"><feGaussianBlur stdDeviation="2 101"/></filter>'],
    ['too many filters', `${filters}${'<g filter="url(#f)"/>'.repeat(51)}`],
    ['an animated address', '<style>@keyframes a{to{mask:url(#x)}}</style>'],
    ['a selector with a state', '<style>a:hover{fill:red}</style>'],
    ['a circle', '<g id="a"><use href="#a"/></g>'],
    ['a pattern in itself', '<pattern id="a"><path fill="url(#a)"/></pattern>'],
    ['too many repetitions', `<g id="a0"><path d="M0"/></g>${repeated.join('')}`],
    ['elements that are too deep', '<g>'.repeat(101) + '</g>'.repeat(101)],
    ['broken XML', '<path'],
  ])('refuses %s', async (_, content) => {
    await expect(clean(content)).rejects.toThrow(DrawingError);
  });

  it.each([
    ['entities', `<!DOCTYPE svg [<!ENTITY a SYSTEM "file:///etc/passwd">]>${wrap('')}`],
    ['another format', '<html/>'],
    ['an SVG without its namespace', '<svg viewBox="0 0 1 1"/>'],
    ['nothing', ''],
  ])('refuses %s', async (_, text) => {
    await expect(cleanDrawing(text)).rejects.toThrow(DrawingError);
  });

  it('can only be tricked into text that stays text', async () => {
    const svg = await clean(
      '<g id="x&quot;/&gt;&lt;script&gt;"/><title><![CDATA[</title><script>x()</script>]]></title>',
    );
    expect(svg).toBe(`${start}><g/></svg>`);
  });
});

describe('animations', () => {
  const css =
    '#a,#b{animation:k 2s linear infinite}#b{animation-delay:-1s}@media (prefers-reduced-motion:reduce){#a{animation:none}}@keyframes k{0%,50%{fill:#a7c248}to{fill:#000000;transform:scale(2)}}';
  const text = `<style>${css}</style><path id="a" fill="#a7c248"/><path id="b" fill="#ffffff"/>`;

  it('run only if the visitor has not asked for less motion', async () => {
    expect(await clean(text)).toBe(
      `${start}><style>@media (prefers-reduced-motion:no-preference){.a1{animation:k 2s linear infinite}.a2{animation:k 2s linear infinite;animation-delay:-1s}}@keyframes k{0%,50%{fill:#a7c248}to{fill:#000000;transform:scale(2)}}</style><path fill="#a7c248" class="a1"/><path fill="#ffffff" class="a2"/></svg>`,
    );
  });

  it('has every colour as oklch once one of them is painted', async () => {
    const svg = paintDrawing(await clean(text), { colors: { '#a7c248': green } });
    expect(svg).toContain(`0%,50%{fill:${green.oklch}}to{fill:oklch(0 0 0);`);
    expect(svg).toContain(`fill="#73c8a5" class="a1" style="fill:${green.oklch}"`);
    expect(svg).toContain('fill="#ffffff" class="a2" style="fill:oklch(1 0 0)"');
    expect(svg).toContain('fill="#000000" style="fill:oklch(0 0 0)"');
  });

  it('leaves out steps that nothing uses', async () => {
    expect(await clean('<style>@keyframes k{to{opacity:0}}</style><g style="animation:none"/>')).toBe(
      `${start}><g/></svg>`,
    );
  });
});

describe('paintDrawing', () => {
  it('writes each colour for old and new programs, and leaves the others', async () => {
    const svg = await clean('<path fill="#a7c248" stroke="#00cbff"/>');
    expect(paintDrawing(svg, { colors: { '#a7c248': green } })).toBe(
      `${start}><path fill="#73c8a5" stroke="#00cbff" style="fill:${green.oklch}"/></svg>`,
    );
    expect(paintDrawing(svg, { colors: { constructor: green } })).toBe(svg);
  });

  it('puts the whole drawing into a frame', async () => {
    const svg = await clean('<rect x="-50" width="200" height="50" fill="#ff0000"/>');
    const framed = paintDrawing(svg, { frame: { width: 100, height: 100, left: 0, top: 25 } });
    const wide = paintDrawing(svg, { frame: { width: 200, height: 50, left: 50, top: 0 } });
    const at = async (text: string, width: number, x: number, y: number) => [
      ...(await pixels(text)).subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
    ];
    expect(await at(framed, 100, 50, 10)).toEqual([0, 0, 0, 0]);
    expect(await at(framed, 100, 50, 50)).toEqual([255, 0, 0, 255]);
    // What is beyond the edge of the drawing stays hidden.
    expect(await at(wide, 200, 20, 25)).toEqual([0, 0, 0, 0]);
    expect(await at(wide, 200, 100, 25)).toEqual([255, 0, 0, 255]);
  });

  it('refuses what cleanDrawing refuses', () => {
    expect(() => paintDrawing(wrap('<script/>'))).toThrow(DrawingError);
  });

  it('changes nothing in a clean drawing', async () => {
    const text = `<style>.a{fill:hsl(120 50% 50% / 50%);transform:rotate(3deg);mix-blend-mode:multiply}</style><defs><filter id="f"><feDropShadow stdDeviation="2" flood-color="#0008"/></filter><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><g filter="url(#f)"><path class="a" stroke="url(#g) blue" d="M0 0h9v9z"/></g>`;
    const svg = await clean(text);
    expect(paintDrawing(svg)).toBe(svg);
    expect((await cleanDrawing(svg)).svg).toBe(svg);
  });
});

describe('colours', () => {
  it.each([
    ['#ABC', '#aabbcc', 1],
    ['#aabbcc80', '#aabbcc', 128 / 255],
    ['RebeccaPurple', '#663399', 1],
    ['rgb(100%, 0%, 0%)', '#ff0000', 1],
    ['rgb(1 2 3 / 50%)', '#010203', 0.5],
    ['hsl(240deg 100% 50%)', '#0000ff', 1],
    ['oklch(0.77 0.15 120.8)', '#a7c248', 1],
  ])('reads %s', (text, hex, alpha) => {
    expect(readColor(text)).toEqual({ hex, alpha });
  });

  it.each(['', 'url(#a)', '#12345', 'color(display-p3 1 0 0)', 'rgb(1,2)', 'rgb(1 2 3 4 5)'])(
    'refuses "%s"',
    (text) => {
      expect(readColor(text)).toBeUndefined();
    },
  );

  it.each(['#a7c248', '#0e141d', '#ffffff', '#000000', '#d40e2a'])('writes %s as oklch without a loss', (hex) => {
    expect(readColor(toOklch(hex))?.hex).toBe(hex);
  });
});
