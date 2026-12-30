// The whole package loads data that can't be bundled, so only the parser is used. Its types are those of the package.
declare module 'css-tree/parser' {
  import type { parse } from 'css-tree';

  const parser: typeof parse;
  export default parser;
}
