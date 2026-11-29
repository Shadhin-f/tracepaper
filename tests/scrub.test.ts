import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../src/config.js';
import {
  isScrubbedHeader,
  scrubBody,
  scrubHeaders,
  stripHopByHop,
} from '../src/scrub.js';

describe('stripHopByHop', () => {
  it('lowercases header names and drops hop-by-hop headers', () => {
    const result = stripHopByHop({
      Connection: 'keep-alive',
      'Transfer-Encoding': 'chunked',
      'Content-Type': 'application/json',
    });
    expect(result).toEqual({ 'content-type': 'application/json' });
  });
});

describe('scrubHeaders', () => {
  it('scrubs default denylisted headers case-insensitively', () => {
    const config = defaultConfig();
    const result = scrubHeaders(
      { Authorization: 'Bearer abc123', 'X-Api-Key': 'k-1', 'Content-Type': 'application/json' },
      config,
    );
    expect(result.authorization).toBe('<scrubbed>');
    expect(result['x-api-key']).toBe('<scrubbed>');
    expect(result['content-type']).toBe('application/json');
  });

  it('scrubs configured extra headers', () => {
    const config = { ...defaultConfig(), scrub: { headers: ['x-session-id'], bodyKeys: [] } };
    const result = scrubHeaders({ 'X-Session-Id': 'sess-1' }, config);
    expect(result['x-session-id']).toBe('<scrubbed>');
  });
});

describe('isScrubbedHeader', () => {
  it('matches default and configured headers case-insensitively', () => {
    const config = { ...defaultConfig(), scrub: { headers: ['x-custom'], bodyKeys: [] } };
    expect(isScrubbedHeader('Authorization', config)).toBe(true);
    expect(isScrubbedHeader('X-Custom', config)).toBe(true);
    expect(isScrubbedHeader('content-type', config)).toBe(false);
  });
});

describe('scrubBody', () => {
  it('replaces values under secret-looking keys', () => {
    const config = defaultConfig();
    const result = scrubBody(
      {
        username: 'bob',
        password: 'hunter2',
        apiKey: 'key-1',
        api_key: 'key-2',
        nested: { secretToken: 'tok-1', keep: 'ok' },
        items: [{ credential: 'cred-1' }, { fine: 'yes' }],
      },
      config,
    );
    expect(result).toEqual({
      username: 'bob',
      password: '<scrubbed>',
      apiKey: '<scrubbed>',
      api_key: '<scrubbed>',
      nested: { secretToken: '<scrubbed>', keep: 'ok' },
      items: [{ credential: '<scrubbed>' }, { fine: 'yes' }],
    });
  });

  it('scrubs configured extra body keys', () => {
    const config = { ...defaultConfig(), scrub: { headers: [], bodyKeys: ['refreshToken'] } };
    const result = scrubBody({ refreshToken: 'rt-1', keep: 'ok' }, config);
    expect(result).toEqual({ refreshToken: '<scrubbed>', keep: 'ok' });
  });

  it('preserves array order and non-object bodies', () => {
    const config = defaultConfig();
    expect(scrubBody('plain text', config)).toBe('plain text');
    expect(scrubBody(null, config)).toBe(null);
    expect(scrubBody([3, 1, 2], config)).toEqual([3, 1, 2]);
  });
});
