/**
 * Secret redaction, applied before anything hits disk. [T1]
 *
 * Scrubbing is deliberately lossy: credentials never land in a sheet. They are
 * re-injected at replay time from `config.replay.headers` instead.
 */

import type { TracepaperConfig } from './config.js';

/** Header values always replaced with `<scrubbed>`, matched case-insensitively. */
export const DEFAULT_SCRUB_HEADERS: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
];

/** Per-connection headers. Never stored, never forwarded, never compared. */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
  'te',
  'trailer',
];

/** Body keys whose values are replaced with `<scrubbed>`. */
export const SECRET_KEY_PATTERN = /password|passwd|secret|token|api[-_]?key|credential/i;

/** Lowercase header names and drop hop-by-hop headers entirely. */
export function stripHopByHop(
  _headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  throw notImplemented('stripHopByHop');
}

/** Replace denylisted header values with `<scrubbed>` (default list + config extras). */
export function scrubHeaders(
  _headers: Record<string, string>,
  _config: TracepaperConfig,
): Record<string, string> {
  throw notImplemented('scrubHeaders');
}

/** Walk a JSON body and replace values under secret-looking keys with `<scrubbed>`. */
export function scrubBody(_body: unknown, _config: TracepaperConfig): unknown {
  throw notImplemented('scrubBody');
}

/** True when a header name is scrubbed under this config. */
export function isScrubbedHeader(_name: string, _config: TracepaperConfig): boolean {
  throw notImplemented('isScrubbedHeader');
}

function notImplemented(name: string): Error {
  return new Error(`scrub.${name}() is not implemented yet (see task T1)`);
}
