/**
 * Exit-code contract, shared by the CLI and the MCP server.
 *
 *   0 — clean
 *   1 — drift (recorded behavior no longer matches the live target)
 *   2 — operational error (bad config, unreachable target, refused accept)
 */

export const EXIT_OK = 0;
export const EXIT_DRIFT = 1;
export const EXIT_OPERATIONAL = 2;

export type ExitCode = typeof EXIT_OK | typeof EXIT_DRIFT | typeof EXIT_OPERATIONAL;

/** An expected, user-facing failure. The CLI prints the message and exits 2. */
export class TracepaperError extends Error {
  readonly exitCode: ExitCode;
  readonly details?: unknown;

  constructor(message: string, options: { exitCode?: ExitCode; details?: unknown; cause?: unknown } = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'TracepaperError';
    this.exitCode = options.exitCode ?? EXIT_OPERATIONAL;
    this.details = options.details;
  }
}

/** Invalid tracepaper.config.json. Carries the offending key path. */
export class ConfigError extends TracepaperError {
  readonly keyPath: string;

  constructor(keyPath: string, message: string) {
    super(`config error at \`${keyPath}\`: ${message}`, { exitCode: EXIT_OPERATIONAL });
    this.name = 'ConfigError';
    this.keyPath = keyPath;
  }
}

/** A transport-level replay failure (ECONNREFUSED, DNS, timeout) — not an HTTP error response. */
export class ReplayError extends TracepaperError {
  readonly kind: 'refused' | 'timeout' | 'dns' | 'network' | 'unknown';

  constructor(message: string, kind: ReplayError['kind'] = 'unknown', cause?: unknown) {
    super(message, { exitCode: EXIT_OPERATIONAL, cause });
    this.name = 'ReplayError';
    this.kind = kind;
  }
}

export function isTracepaperError(value: unknown): value is TracepaperError {
  return value instanceof TracepaperError;
}

export function messageOf(value: unknown): string {
  if (value instanceof Error) return value.message;
  return String(value);
}
