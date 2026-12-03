import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../src/config.js';
import { compareSheet, MAX_FINDINGS } from '../src/diff.js';
import type { SheetResponse, TracingSheet } from '../src/sheet.js';

function makeSheet(response: Partial<SheetResponse>): TracingSheet {
  return {
    version: 1,
    id: 'abcd1234',
    request: {
      method: 'GET',
      path: '/widgets',
      query: {},
      headers: {},
      body: null,
      bodyEncoding: 'none',
    },
    response: {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: {},
      bodyEncoding: 'json',
      ...response,
    },
    meta: { recordedAt: '2024-01-01T00:00:00.000Z', targetOrigin: 'http://localhost:3000' },
  };
}

function makeResponse(response: Partial<SheetResponse>): SheetResponse {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: {},
    bodyEncoding: 'json',
    ...response,
  };
}

describe('compareSheet', () => {
  it('reports status drift at $.status', () => {
    const baseline = makeSheet({ status: 200 });
    const actual = makeResponse({ status: 500 });
    const result = compareSheet(baseline, actual, defaultConfig());

    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([
      { area: 'status', path: '$.status', kind: 'changed', expected: 200, actual: 500 },
    ]);
  });

  it('reports nested added, removed, changed and type-mismatch leaves with exact paths', () => {
    const baseline = makeSheet({
      body: {
        user: {
          name: 'Ada',
          removedField: 'bye',
          age: 30,
          tag: 'x',
        },
      },
    });
    const actual = makeResponse({
      body: {
        user: {
          name: 'Bob',
          addedField: 'hi',
          age: '30',
          tag: 'x',
        },
      },
    });

    const result = compareSheet(baseline, actual, defaultConfig());
    expect(result.ok).toBe(false);

    const byPath = Object.fromEntries(result.findings.map((f) => [f.path, f]));
    expect(byPath["$.user.name"]).toMatchObject({ kind: 'changed', expected: 'Ada', actual: 'Bob' });
    expect(byPath["$.user.removedField"]).toMatchObject({ kind: 'removed', expected: 'bye' });
    expect(byPath["$.user.addedField"]).toMatchObject({ kind: 'added', actual: 'hi' });
    expect(byPath["$.user.age"]).toMatchObject({ kind: 'type', expected: 30, actual: '30' });
    expect(byPath["$.user.tag"]).toBeUndefined();
  });

  it('reports array length change plus the differing element', () => {
    const baseline = makeSheet({ body: { items: ['a', 'b'] } });
    const actual = makeResponse({ body: { items: ['a', 'c', 'd'] } });

    const result = compareSheet(baseline, actual, defaultConfig());
    const byPath = Object.fromEntries(result.findings.map((f) => [f.path, f]));

    expect(byPath['$.items.length']).toMatchObject({ kind: 'changed', expected: 2, actual: 3 });
    expect(byPath['$.items[1]']).toMatchObject({ kind: 'changed', expected: 'b', actual: 'c' });
    expect(byPath['$.items[2]']).toBeUndefined();
  });

  it('ignores a change to a non-allowlisted response header', () => {
    const baseline = makeSheet({ headers: { 'content-type': 'application/json', 'x-trace-id': 'a' } });
    const actual = makeResponse({ headers: { 'content-type': 'application/json', 'x-trace-id': 'b' } });

    const result = compareSheet(baseline, actual, defaultConfig());
    expect(result.ok).toBe(true);
  });

  it('ignores a content-type change that only differs in charset', () => {
    const baseline = makeSheet({ headers: { 'content-type': 'application/json; charset=utf-8' } });
    const actual = makeResponse({ headers: { 'content-type': 'application/json' } });

    const result = compareSheet(baseline, actual, defaultConfig());
    expect(result.ok).toBe(true);
  });

  it('sorts findings identically across repeated runs', () => {
    const baseline = makeSheet({ body: { b: 1, a: 1, c: 1 } });
    const actual = makeResponse({ body: { b: 2, a: 2, c: 2 } });

    const first = compareSheet(baseline, actual, defaultConfig());
    const second = compareSheet(baseline, actual, defaultConfig());

    expect(first.findings.map((f) => f.path)).toEqual(second.findings.map((f) => f.path));
    expect(first.findings.map((f) => f.path)).toEqual(['$.a', '$.b', '$.c']);
  });

  it('caps findings at 50 and reports truncated', () => {
    const baselineBody: Record<string, number> = {};
    const actualBody: Record<string, number> = {};
    for (let i = 0; i < 75; i++) {
      const key = `k${String(i).padStart(3, '0')}`;
      baselineBody[key] = i;
      actualBody[key] = i + 1;
    }

    const baseline = makeSheet({ body: baselineBody });
    const actual = makeResponse({ body: actualBody });

    const result = compareSheet(baseline, actual, defaultConfig());
    expect(result.findings).toHaveLength(MAX_FINDINGS);
    expect(result.truncated).toBe(true);
    expect(result.ok).toBe(false);
  });

  it('normalizes timestamps in text/html bodies', () => {
    const htmlWithTimestamp = '<html><body>Generated at 2024-01-15T08:12:31.123Z</body></html>';
    const baseline = makeSheet({
      bodyEncoding: 'text',
      headers: { 'content-type': 'text/html' },
      body: htmlWithTimestamp,
    });
    const actual = makeResponse({
      bodyEncoding: 'text',
      headers: { 'content-type': 'text/html' },
      body: '<html><body>Generated at 2024-01-15T08:12:45.456Z</body></html>',
    });

    const result = compareSheet(baseline, actual, defaultConfig());
    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(0);
  });

  it('collapses baseline and actual origins when the app moved ports', () => {
    const baseline = makeSheet({ body: { self: 'http://localhost:4311/api/items' } });
    baseline.meta.targetOrigin = 'http://localhost:4311';
    const actual = makeResponse({ body: { self: 'http://localhost:4313/api/items' } });

    const result = compareSheet(baseline, actual, defaultConfig(), { targetOrigin: 'http://localhost:4313' });
    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(0);
  });
});
