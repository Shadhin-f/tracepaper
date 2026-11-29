/**
 * `tracepaper.config.json` load / validate / defaults. [T3]
 *
 * `replay.headers` supports `${ENV_VAR}` interpolation: scrubbing strips
 * credentials out of sheets, so this block is the only way to put them back at
 * check time. Without it tracepaper cannot touch an authenticated app.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ConfigError } from './errors.js';

export interface TracepaperConfig {
  version: 1;
  /** Origin to record from and replay against, e.g. `http://localhost:3000`. */
  target: string;
  /** Port the record proxy listens on. */
  port: number;
  /** Sheet directory, relative to the project root. */
  sheetsDir: string;
  headers: {
    /** The only response headers that participate in the diff. */
    compare: string[];
  };
  scrub: {
    /** Extra header names to redact, on top of the built-in denylist. */
    headers: string[];
    /** Extra body keys to redact, on top of the built-in secret pattern. */
    bodyKeys: string[];
  };
  normalize: {
    timestamps: boolean;
    uuids: boolean;
    hostPort: boolean;
  };
  /** JSONPath expressions deleted from both sides before comparing. */
  ignore: string[];
  replay: {
    /** Headers merged on top of the recorded ones; values may use `${ENV_VAR}`. */
    headers: Record<string, string>;
    timeoutMs: number;
  };
  record: {
    /** Glob patterns that proxy through but produce no sheet. */
    skipPaths: string[];
  };
}

/** A partial config as it may appear in the file on disk. */
export type TracepaperConfigInput = Partial<Omit<TracepaperConfig, 'version'>> & {
  version?: number;
};

export const DEFAULT_PORT = 7777;
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Static assets that are proxied but never frozen into sheets. */
export const DEFAULT_SKIP_PATHS: readonly string[] = [
  '*.css',
  '*.js',
  '*.map',
  '*.ico',
  '*.png',
  '*.jpg',
  '*.svg',
  '*.woff*',
];

export const DEFAULT_COMPARE_HEADERS: readonly string[] = [
  'content-type',
  'location',
  'cache-control',
];

/** The config used when `tracepaper.config.json` is absent. */
export function defaultConfig(): TracepaperConfig {
  return {
    version: 1,
    target: '',
    port: DEFAULT_PORT,
    sheetsDir: '.tracepaper/sheets',
    headers: { compare: [...DEFAULT_COMPARE_HEADERS] },
    scrub: { headers: [], bodyKeys: [] },
    normalize: { timestamps: true, uuids: true, hostPort: true },
    ignore: [],
    replay: { headers: {}, timeoutMs: DEFAULT_TIMEOUT_MS },
    record: { skipPaths: [...DEFAULT_SKIP_PATHS] },
  };
}

const TOP_LEVEL_KEYS = new Set([
  'version',
  'target',
  'port',
  'sheetsDir',
  'headers',
  'scrub',
  'normalize',
  'ignore',
  'replay',
  'record',
]);

function typeError(keyPath: string, expected: string, value: unknown): ConfigError {
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  return new ConfigError(keyPath, `expected ${expected}, got ${actual}`);
}

function expectString(keyPath: string, value: unknown): string {
  if (typeof value !== 'string') throw typeError(keyPath, 'string', value);
  return value;
}

function expectNumber(keyPath: string, value: unknown): number {
  if (typeof value !== 'number' || Number.isNaN(value)) throw typeError(keyPath, 'number', value);
  return value;
}

function expectBoolean(keyPath: string, value: unknown): boolean {
  if (typeof value !== 'boolean') throw typeError(keyPath, 'boolean', value);
  return value;
}

function expectStringArray(keyPath: string, value: unknown): string[] {
  if (!Array.isArray(value)) throw typeError(keyPath, 'array', value);
  return value.map((item, idx) => expectString(`${keyPath}[${idx}]`, item));
}

function expectObject(keyPath: string, value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw typeError(keyPath, 'object', value);
  }
  return value as Record<string, unknown>;
}

function expectStringRecord(keyPath: string, value: unknown): Record<string, string> {
  const obj = expectObject(keyPath, value);
  const out: Record<string, string> = {};
  for (const key of Object.keys(obj)) {
    out[key] = expectString(`${keyPath}.${key}`, obj[key]);
  }
  return out;
}

function checkUnknownKeys(keyPath: string, obj: Record<string, unknown>, allowed: Set<string>): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ConfigError(keyPath === '$' ? key : `${keyPath}.${key}`, 'unknown key');
    }
  }
}

/** Validate a raw parsed value and merge it over the defaults. */
export function validateConfig(raw: unknown): TracepaperConfig {
  const defaults = defaultConfig();

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw typeError('$', 'object', raw);
  }
  const root = raw as Record<string, unknown>;
  checkUnknownKeys('$', root, TOP_LEVEL_KEYS);

  const config: TracepaperConfig = {
    version: 1,
    target: defaults.target,
    port: defaults.port,
    sheetsDir: defaults.sheetsDir,
    headers: { compare: [...defaults.headers.compare] },
    scrub: { headers: [...defaults.scrub.headers], bodyKeys: [...defaults.scrub.bodyKeys] },
    normalize: { ...defaults.normalize },
    ignore: [...defaults.ignore],
    replay: { headers: { ...defaults.replay.headers }, timeoutMs: defaults.replay.timeoutMs },
    record: { skipPaths: [...defaults.record.skipPaths] },
  };

  if ('version' in root && root.version !== undefined) {
    const version = expectNumber('$.version', root.version);
    if (version !== 1) throw new ConfigError('$.version', 'expected 1');
  }

  if ('target' in root && root.target !== undefined) {
    config.target = expectString('$.target', root.target);
  }

  if ('port' in root && root.port !== undefined) {
    config.port = expectNumber('$.port', root.port);
  }

  if ('sheetsDir' in root && root.sheetsDir !== undefined) {
    config.sheetsDir = expectString('$.sheetsDir', root.sheetsDir);
  }

  if ('headers' in root && root.headers !== undefined) {
    const headers = expectObject('$.headers', root.headers);
    checkUnknownKeys('$.headers', headers, new Set(['compare']));
    if ('compare' in headers && headers.compare !== undefined) {
      config.headers.compare = expectStringArray('$.headers.compare', headers.compare);
    }
  }

  if ('scrub' in root && root.scrub !== undefined) {
    const scrub = expectObject('$.scrub', root.scrub);
    checkUnknownKeys('$.scrub', scrub, new Set(['headers', 'bodyKeys']));
    if ('headers' in scrub && scrub.headers !== undefined) {
      config.scrub.headers = expectStringArray('$.scrub.headers', scrub.headers);
    }
    if ('bodyKeys' in scrub && scrub.bodyKeys !== undefined) {
      config.scrub.bodyKeys = expectStringArray('$.scrub.bodyKeys', scrub.bodyKeys);
    }
  }

  if ('normalize' in root && root.normalize !== undefined) {
    const normalize = expectObject('$.normalize', root.normalize);
    checkUnknownKeys('$.normalize', normalize, new Set(['timestamps', 'uuids', 'hostPort']));
    if ('timestamps' in normalize && normalize.timestamps !== undefined) {
      config.normalize.timestamps = expectBoolean('$.normalize.timestamps', normalize.timestamps);
    }
    if ('uuids' in normalize && normalize.uuids !== undefined) {
      config.normalize.uuids = expectBoolean('$.normalize.uuids', normalize.uuids);
    }
    if ('hostPort' in normalize && normalize.hostPort !== undefined) {
      config.normalize.hostPort = expectBoolean('$.normalize.hostPort', normalize.hostPort);
    }
  }

  if ('ignore' in root && root.ignore !== undefined) {
    config.ignore = expectStringArray('$.ignore', root.ignore);
  }

  if ('replay' in root && root.replay !== undefined) {
    const replay = expectObject('$.replay', root.replay);
    checkUnknownKeys('$.replay', replay, new Set(['headers', 'timeoutMs']));
    if ('headers' in replay && replay.headers !== undefined) {
      config.replay.headers = expectStringRecord('$.replay.headers', replay.headers);
    }
    if ('timeoutMs' in replay && replay.timeoutMs !== undefined) {
      config.replay.timeoutMs = expectNumber('$.replay.timeoutMs', replay.timeoutMs);
    }
  }

  if ('record' in root && root.record !== undefined) {
    const record = expectObject('$.record', root.record);
    checkUnknownKeys('$.record', record, new Set(['skipPaths']));
    if ('skipPaths' in record && record.skipPaths !== undefined) {
      config.record.skipPaths = expectStringArray('$.record.skipPaths', record.skipPaths);
    }
  }

  return config;
}

/** Replace `${ENV_VAR}` in every replay header value, failing on unset vars. */
export function interpolateEnv(
  headers: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = value.replace(/\$\{([^}]+)\}/g, (_match, varName: string) => {
      const resolved = env[varName];
      if (resolved === undefined) {
        throw new ConfigError(
          `$.replay.headers.${name}`,
          `environment variable \`${varName}\` is not set`,
        );
      }
      return resolved;
    });
  }
  return out;
}

/**
 * Load `tracepaper.config.json` from `root` (absent = all defaults), validate
 * it, apply defaults, and interpolate `${ENV_VAR}` in `replay.headers`.
 *
 * Throws ConfigError with the offending key path on any problem.
 */
export function loadConfig(root: string = process.cwd(), overrides?: Partial<TracepaperConfig>): TracepaperConfig {
  const filePath = path.join(root, 'tracepaper.config.json');

  let config: TracepaperConfig;
  if (existsSync(filePath)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch (err) {
      throw new ConfigError('$', `failed to parse tracepaper.config.json: ${(err as Error).message}`);
    }
    config = validateConfig(raw);
  } else {
    config = defaultConfig();
  }

  config = { ...config, ...overrides };
  config.replay = { ...config.replay, headers: interpolateEnv(config.replay.headers) };

  return config;
}
