import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../src/config.js';
import { normalizeForCompare } from '../src/normalize.js';

describe('normalizeForCompare', () => {
  it('treats payloads differing only in uuid, timestamp and origin as deep-equal', () => {
    const config = { ...defaultConfig(), target: 'http://localhost:3000' };

    const baseline = {
      id: '123e4567-e89b-42d3-a456-426614174000',
      createdAt: '2024-01-15T08:12:31.123Z',
      links: { self: 'http://localhost:3000/users/1' },
    };
    const actual = {
      id: 'a1b2c3d4-0000-4111-8aaa-0123456789ab',
      createdAt: '2026-11-29T00:00:00Z',
      links: { self: 'http://localhost:4000/users/1' },
    };

    const normBaseline = normalizeForCompare(baseline, config, { targetOrigin: 'http://localhost:3000' });
    const normActual = normalizeForCompare(actual, config, { targetOrigin: 'http://localhost:4000' });

    expect(normBaseline).toEqual(normActual);
  });

  it('deletes an ignored path, making present-vs-absent sides equal', () => {
    const config = { ...defaultConfig(), ignore: ['$.meta.requestId'] };

    const withKey = normalizeForCompare({ meta: { requestId: 'r-1', keep: 'ok' } }, config);
    const withoutKey = normalizeForCompare({ meta: { keep: 'ok' } }, config);

    expect(withKey).toEqual(withoutKey);
  });

  it('does not clobber a real id that happens to be a bare integer', () => {
    const config = defaultConfig();
    const result = normalizeForCompare({ id: 42, price: 1700000000000 }, config) as Record<
      string,
      unknown
    >;
    expect(result.id).toBe(42);
    expect(result.price).toBe(1700000000000);
  });

  it('normalizes an epoch-millisecond number under a date-ish key', () => {
    const config = defaultConfig();
    const result = normalizeForCompare({ updatedAt: 1700000000000 }, config) as Record<
      string,
      unknown
    >;
    expect(result.updatedAt).toBe('<ts>');
  });

  it('does not mutate the input value', () => {
    const config = { ...defaultConfig(), ignore: ['$.meta.requestId'] };
    const input = { meta: { requestId: 'r-1', keep: 'ok' } };
    normalizeForCompare(input, config);
    expect(input).toEqual({ meta: { requestId: 'r-1', keep: 'ok' } });
  });

  it('normalizes timestamps within plain text strings', () => {
    const config = defaultConfig();
    const html = '<html><body>Generated at 2024-01-15T08:12:31.123Z</body></html>';
    const result = normalizeForCompare(html, config);
    expect(result).toBe('<html><body>Generated at <ts></body></html>');
  });
});
