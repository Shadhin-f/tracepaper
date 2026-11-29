import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ConfigError } from '../src/errors.js';
import { defaultConfig, interpolateEnv, loadConfig, validateConfig } from '../src/config.js';

describe('validateConfig', () => {
  it('applies defaults for an empty object', () => {
    expect(validateConfig({})).toEqual(defaultConfig());
  });

  it('merges provided fields over defaults', () => {
    const config = validateConfig({ target: 'http://localhost:4000', ignore: ['$.meta.id'] });
    expect(config.target).toBe('http://localhost:4000');
    expect(config.ignore).toEqual(['$.meta.id']);
    expect(config.port).toBe(defaultConfig().port);
  });

  it('reports the offending key path and expected type for a wrong type', () => {
    try {
      validateConfig({ port: 'not-a-number' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).keyPath).toBe('$.port');
      expect((err as ConfigError).message).toContain('number');
    }
  });

  it('reports a nested offending key path', () => {
    try {
      validateConfig({ normalize: { timestamps: 'yes' } });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).keyPath).toBe('$.normalize.timestamps');
    }
  });

  it('rejects unknown top-level keys', () => {
    try {
      validateConfig({ bogus: true });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).keyPath).toBe('bogus');
    }
  });

  it('rejects unknown nested keys', () => {
    try {
      validateConfig({ scrub: { bogus: true } });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).keyPath).toBe('$.scrub.bogus');
    }
  });
});

describe('interpolateEnv', () => {
  it('replaces ${ENV_VAR} with the environment value', () => {
    const result = interpolateEnv(
      { Authorization: 'Bearer ${TEST_TOKEN}' },
      { TEST_TOKEN: 'abc123' } as unknown as NodeJS.ProcessEnv,
    );
    expect(result.Authorization).toBe('Bearer abc123');
  });

  it('fails with a message naming the variable when it is unset', () => {
    try {
      interpolateEnv({ Authorization: 'Bearer ${MISSING_TOKEN}' }, {} as NodeJS.ProcessEnv);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).message).toContain('MISSING_TOKEN');
    }
  });
});

describe('loadConfig', () => {
  it('fails config load with a message naming an unset env var in replay.headers', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tracepaper-config-'));
    writeFileSync(
      path.join(dir, 'tracepaper.config.json'),
      JSON.stringify({ replay: { headers: { Authorization: 'Bearer ${DOES_NOT_EXIST}' } } }),
    );
    delete process.env.DOES_NOT_EXIST;
    try {
      loadConfig(dir);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).message).toContain('DOES_NOT_EXIST');
    }
  });

  it('returns defaults when tracepaper.config.json is absent', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tracepaper-config-'));
    expect(loadConfig(dir)).toEqual(defaultConfig());
  });
});
