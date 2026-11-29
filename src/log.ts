/**
 * stderr-only logger.
 *
 * Nothing in the core may ever write to stdout: `tracepaper mcp` reserves
 * stdout for JSON-RPC frames, and any stray byte there corrupts the stream.
 * Human-facing CLI output is the one exception and lives in src/commands/*.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_WEIGHT: Record<Exclude<LogLevel, 'silent'>, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

let currentLevel: LogLevel = (process.env.TRACEPAPER_LOG_LEVEL as LogLevel) ?? 'info';

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

function write(level: Exclude<LogLevel, 'silent'>, args: unknown[]): void {
  if (currentLevel === 'silent') return;
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel as Exclude<LogLevel, 'silent'>]) return;
  const line = args.map(format).join(' ');
  process.stderr.write(`${line}\n`);
}

function format(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function debug(...args: unknown[]): void {
  write('debug', args);
}

export function info(...args: unknown[]): void {
  write('info', args);
}

export function warn(...args: unknown[]): void {
  write('warn', args);
}

export function error(...args: unknown[]): void {
  write('error', args);
}

export const log = { debug, info, warn, error, setLogLevel, getLogLevel };
