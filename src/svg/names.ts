const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

export const svgSpace = 'http://www.w3.org/2000/svg';
export const linkSpace = 'http://www.w3.org/1999/xlink';
export const htmlSpace = 'http://www.w3.org/1999/xhtml';

/** The elements that a drawing can have. Every other one is refused. */
export const elements = words(`
  svg g defs symbol use path rect circle ellipse line polyline polygon image marker
  clipPath mask pattern linearGradient radialGradient stop
  filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap
  feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology
  feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence
`);

/** They have no effect on the picture, or are read in another way. */
export const leftOut = words('title desc metadata style');

/** Attributes and properties that hold a colour, or a reference to something that paints. */
export const paints = words('fill stroke');
export const colorProperties = words('color stop-color flood-color lighting-color');

/** Where the transparency of a colour goes. */
export const opacityOf: ReadonlyMap<string, string> = new Map([
  ['fill', 'fill-opacity'],
  ['stroke', 'stroke-opacity'],
  ['stop-color', 'stop-opacity'],
  ['flood-color', 'flood-opacity'],
]);

/** Properties that are attributes as well. */
export const presentation = words(`
  fill stroke color stop-color flood-color lighting-color
  fill-rule fill-opacity clip-rule clip-path mask mask-type filter opacity stop-opacity flood-opacity
  stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
  vector-effect paint-order display visibility overflow color-interpolation color-interpolation-filters
  marker-start marker-mid marker-end shape-rendering
`);

/** Properties that only CSS has, or that have another syntax there. They stay in `style`. */
export const cssOnly = words(`
  transform transform-origin transform-box mix-blend-mode isolation
  x y cx cy r rx ry width height
`);

/** What an animation can change. */
export const animated = words(`
  fill stroke color stop-color flood-color fill-opacity stroke-opacity stop-opacity flood-opacity opacity
  transform transform-origin stroke-width stroke-dasharray stroke-dashoffset visibility
  x y cx cy r rx ry width height
`);

export const animationProperties = words(`
  animation animation-name animation-duration animation-timing-function animation-delay animation-iteration-count
  animation-direction animation-fill-mode
`);

/** Attributes that aren't properties. */
export const attributes = words(`
  id d x y x1 y1 x2 y2 cx cy r rx ry fx fy fr width height viewBox preserveAspectRatio points pathLength transform
  offset gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits patternTransform
  clipPathUnits maskUnits maskContentUnits
  markerWidth markerHeight markerUnits refX refY orient
  filterUnits primitiveUnits in in2 result mode type values tableValues slope intercept amplitude exponent
  operator k1 k2 k3 k4 stdDeviation dx dy radius order kernelMatrix divisor bias targetX targetY edgeMode preserveAlpha
  surfaceScale diffuseConstant specularConstant specularExponent scale xChannelSelector yChannelSelector
  azimuth elevation z pointsAtX pointsAtY pointsAtZ limitingConeAngle baseFrequency numOctaves seed stitchTiles
`);
