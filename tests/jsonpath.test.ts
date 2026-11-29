import { describe, expect, it } from 'vitest';

import { JsonPathError, remove, select } from '../src/jsonpath.js';

describe('select', () => {
  it('resolves recursive descent to every matching concrete path', () => {
    const root = { id: 1, user: { id: 2, roles: [{ id: 3 }, { id: 4 }] } };
    const matches = select(root, '$..id');
    expect(matches.map((m) => m.path)).toEqual([
      '$.id',
      '$.user.id',
      '$.user.roles[0].id',
      '$.user.roles[1].id',
    ]);
    expect(matches.map((m) => m.value)).toEqual([1, 2, 3, 4]);
  });

  it('resolves a wildcard over array items to concrete indexed paths', () => {
    const root = { items: [{ createdAt: 'a' }, { createdAt: 'b' }] };
    const matches = select(root, '$.items[*].createdAt');
    expect(matches.map((m) => m.path)).toEqual(['$.items[0].createdAt', '$.items[1].createdAt']);
    expect(matches.map((m) => m.value)).toEqual(['a', 'b']);
  });

  it('resolves a bracketed key containing a dot', () => {
    const root = { 'weird.key': 42 };
    const matches = select(root, "$['weird.key']");
    expect(matches).toEqual([{ path: "$['weird.key']", value: 42, parent: root, key: 'weird.key' }]);
  });

  it('throws JsonPathError with a character offset for a malformed expression', () => {
    try {
      select({}, '$.foo[');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(JsonPathError);
      expect((err as JsonPathError).offset).toBe(5);
    }
  });
});

describe('remove', () => {
  it('deletes object keys matched by an expression', () => {
    const root = { meta: { requestId: 'r-1', keep: 'ok' } };
    const count = remove(root, '$.meta.requestId');
    expect(count).toBe(1);
    expect(root).toEqual({ meta: { keep: 'ok' } });
  });

  it('removes a key present on one side and leaves the other untouched, yielding equal shapes', () => {
    const withKey = { meta: { requestId: 'abc', keep: 1 } };
    const withoutKey = { meta: { keep: 1 } };
    remove(withKey, '$.meta.requestId');
    remove(withoutKey, '$.meta.requestId');
    expect(withKey).toEqual(withoutKey);
  });

  it('splices array matches back-to-front so indices stay valid', () => {
    const root = { items: [1, 2, 3, 4] };
    const count = remove(root, '$.items[*]');
    expect(count).toBe(4);
    expect(root).toEqual({ items: [] });
  });
});
