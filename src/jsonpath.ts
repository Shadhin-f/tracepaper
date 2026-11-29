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
export function parse(expr: string): Segment[] {
  if (typeof expr !== 'string' || expr.length === 0) {
    throw new JsonPathError('expression must be a non-empty string', expr ?? '', 0);
  }
  if (expr[0] !== '$') {
    throw new JsonPathError('expression must start with `$`', expr, 0);
  }

  const segments: Segment[] = [{ kind: 'root' }];
  let i = 1;

  while (i < expr.length) {
    const ch = expr[i];

    if (ch === '.') {
      if (expr[i + 1] === '.') {
        // recursive descent: `..key`
        let j = i + 2;
        const start = j;
        while (j < expr.length && /[A-Za-z0-9_$]/.test(expr[j]!)) j++;
        if (j === start) {
          throw new JsonPathError('expected a key after `..`', expr, start);
        }
        segments.push({ kind: 'descend', key: expr.slice(start, j) });
        i = j;
        continue;
      }
      // plain `.key`
      let j = i + 1;
      const start = j;
      while (j < expr.length && /[A-Za-z0-9_$]/.test(expr[j]!)) j++;
      if (j === start) {
        throw new JsonPathError('expected a key after `.`', expr, start);
      }
      segments.push({ kind: 'key', key: expr.slice(start, j) });
      i = j;
      continue;
    }

    if (ch === '[') {
      const close = expr.indexOf(']', i + 1);
      if (close === -1) {
        throw new JsonPathError('unterminated `[`', expr, i);
      }
      const inner = expr.slice(i + 1, close);
      if (inner === '*') {
        segments.push({ kind: 'wildcard' });
      } else if (/^-?\d+$/.test(inner)) {
        segments.push({ kind: 'index', index: Number(inner) });
      } else if (
        (inner.startsWith("'") && inner.endsWith("'") && inner.length >= 2) ||
        (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2)
      ) {
        segments.push({ kind: 'key', key: inner.slice(1, -1) });
      } else {
        throw new JsonPathError(`invalid bracket expression \`[${inner}]\``, expr, i);
      }
      i = close + 1;
      continue;
    }

    throw new JsonPathError(`unexpected character \`${ch}\``, expr, i);
  }

  return segments;
}

/** Append a key or index to a path, choosing dot vs bracket notation. */
export function joinPath(base: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${base}[${key}]`;
  }
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${base}.${key}`;
  }
  return `${base}['${key}']`;
}

function walk(
  node: unknown,
  parent: unknown,
  key: string | number | undefined,
  path: string,
  segments: Segment[],
  index: number,
  out: Match[],
): void {
  if (index >= segments.length) {
    out.push({ path, value: node, parent, key });
    return;
  }

  const segment = segments[index];
  if (!segment) return;

  switch (segment.kind) {
    case 'root':
      walk(node, parent, key, path, segments, index + 1, out);
      return;

    case 'key': {
      if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
        const obj = node as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(obj, segment.key)) {
          walk(obj[segment.key], obj, segment.key, joinPath(path, segment.key), segments, index + 1, out);
        }
      }
      return;
    }

    case 'index': {
      if (Array.isArray(node)) {
        const idx = segment.index < 0 ? node.length + segment.index : segment.index;
        if (idx >= 0 && idx < node.length) {
          walk(node[idx], node, idx, joinPath(path, idx), segments, index + 1, out);
        }
      }
      return;
    }

    case 'wildcard': {
      if (Array.isArray(node)) {
        node.forEach((item, idx) => {
          walk(item, node, idx, joinPath(path, idx), segments, index + 1, out);
        });
      } else if (node !== null && typeof node === 'object') {
        const obj = node as Record<string, unknown>;
        for (const k of Object.keys(obj)) {
          walk(obj[k], obj, k, joinPath(path, k), segments, index + 1, out);
        }
      }
      return;
    }

    case 'descend': {
      const matchesHere = (candidate: unknown, candParent: unknown, candKey: string | number | undefined, candPath: string) => {
        if (
          candidate !== null &&
          typeof candidate === 'object' &&
          !Array.isArray(candidate) &&
          Object.prototype.hasOwnProperty.call(candidate as Record<string, unknown>, segment.key)
        ) {
          const obj = candidate as Record<string, unknown>;
          walk(
            obj[segment.key],
            obj,
            segment.key,
            joinPath(candPath, segment.key),
            segments,
            index + 1,
            out,
          );
        }
      };

      const recurse = (candidate: unknown, candPath: string) => {
        matchesHere(candidate, undefined, undefined, candPath);
        if (Array.isArray(candidate)) {
          candidate.forEach((item, idx) => recurse(item, joinPath(candPath, idx)));
        } else if (candidate !== null && typeof candidate === 'object') {
          const obj = candidate as Record<string, unknown>;
          for (const k of Object.keys(obj)) {
            recurse(obj[k], joinPath(candPath, k));
          }
        }
      };

      recurse(node, path);
      return;
    }
  }
}

/** Every match of `expr` within `root`, in document order. */
export function select(root: unknown, expr: string): Match[] {
  const segments = parse(expr);
  const out: Match[] = [];
  walk(root, undefined, undefined, '$', segments, 1, out);
  return out;
}

/** Delete every match of `expr` from `root` in place; arrays splice back-to-front. */
export function remove(root: unknown, expr: string): number {
  const matches = select(root, expr);

  // Delete array indices back-to-front within each parent so earlier
  // deletions don't shift the index of a later one.
  const byArrayParent = new Map<unknown, number[]>();
  let count = 0;

  for (const match of matches) {
    if (match.parent === undefined) continue;
    if (Array.isArray(match.parent) && typeof match.key === 'number') {
      const list = byArrayParent.get(match.parent) ?? [];
      list.push(match.key);
      byArrayParent.set(match.parent, list);
    } else if (match.key !== undefined) {
      delete (match.parent as Record<string, unknown>)[match.key as string];
      count++;
    }
  }

  for (const [arr, indices] of byArrayParent) {
    const sorted = [...indices].sort((a, b) => b - a);
    for (const idx of sorted) {
      (arr as unknown[]).splice(idx, 1);
      count++;
    }
  }

  return count;
}
