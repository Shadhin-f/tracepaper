/**
 * `tracepaper.config.json` load / validate / defaults. [T3]
 *
 * `replay.headers` supports `${ENV_VAR}` interpolation: scrubbing strips
 * credentials out of sheets, so this block is the only way to put them back at
 * check time. Without it tracepaper cannot touch an authenticated app.
 */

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

/**
 * Load `tracepaper.config.json` from `root` (absent = all defaults), validate
 * it, apply defaults, and interpolate `${ENV_VAR}` in `replay.headers`.
 *
 * Throws ConfigError with the offending key path on any problem.
 */
export function loadConfig(_root?: string, _overrides?: Partial<TracepaperConfig>): TracepaperConfig {
  throw notImplemented('loadConfig');
}

/** Validate a raw parsed value and merge it over the defaults. */
export function validateConfig(_raw: unknown): TracepaperConfig {
  throw notImplemented('validateConfig');
}

/** Replace `${ENV_VAR}` in every replay header value, failing on unset vars. */
export function interpolateEnv(
  _headers: Record<string, string>,
  _env?: NodeJS.ProcessEnv,
): Record<string, string> {
  throw notImplemented('interpolateEnv');
}

function notImplemented(name: string): Error {
  return new Error(`config.${name}() is not implemented yet (see task T3)`);
}
