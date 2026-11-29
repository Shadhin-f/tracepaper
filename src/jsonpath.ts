/**
 * Minimal JSONPath subset. [T3]
 *
 * Supported grammar: `$`, `.key`, `['key']`, `[n]`, `[*]`, and recursive
 * descent `..key`. Deliberately not a full JSONPath engine — findings and
 * ignore rules only ever need concrete member/index navigation.
 */

export interface Match {
  /** The concrete, normalized path to this match, e.g. `$.user.roles[1]`. */
  path: string;
  value: unknown;
  /** Container holding the match, or undefined for the root. */
  parent: unknown;
  /** Key or index within `parent`, or undefined for the root. */
  key: string | number | undefined;
}

/** Thrown for a malformed expression; carries the character offset. */
export class JsonPathError extends Error {
  readonly offset: number;
  readonly expression: string;

  constructor(message: string, expression: string, offset: number) {
    super(`${message} at offset ${offset} in \`${expression}\``);
    this.name = 'JsonPathError';
    this.expression = expression;
    this.offset = offset;
  }
}

export type Segment =
  | { kind: 'root' }
  | { kind: 'key'; key: string }
  | { kind: 'index'; index: number }
  | { kind: 'wildcard' }
  | { kind: 'descend'; key: string };

/** Tokenize an expression into segments, throwing JsonPathError when invalid. */
export function parse(_expr: string): Segment[] {
  throw notImplemented('parse');
}

/** Every match of `expr` within `root`, in document order. */
export function select(_root: unknown, _expr: string): Match[] {
  throw notImplemented('select');
}

/** Delete every match of `expr` from `root` in place; arrays splice back-to-front. */
export function remove(_root: unknown, _expr: string): number {
  throw notImplemented('remove');
}

/** Append a key or index to a path, choosing dot vs bracket notation. */
export function joinPath(_base: string, _key: string | number): string {
  throw notImplemented('joinPath');
}

function notImplemented(name: string): Error {
  return new Error(`jsonpath.${name}() is not implemented yet (see task T3)`);
}
