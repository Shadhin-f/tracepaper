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
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP_HEADERS.includes(name)) continue;
    if (rawValue === undefined) continue;
    result[name] = Array.isArray(rawValue) ? rawValue.join(', ') : rawValue;
  }
  return result;
}

/** True when a header name is scrubbed under this config. */
export function isScrubbedHeader(name: string, config: TracepaperConfig): boolean {
  const lower = name.toLowerCase();
  const extra = config.scrub?.headers ?? [];
  return (
    DEFAULT_SCRUB_HEADERS.includes(lower) || extra.some((h) => h.toLowerCase() === lower)
  );
}

/** Replace denylisted header values with `<scrubbed>` (default list + config extras). */
export function scrubHeaders(
  headers: Record<string, string>,
  config: TracepaperConfig,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    result[name.toLowerCase()] = isScrubbedHeader(name, config) ? '<scrubbed>' : value;
  }
  return result;
}

/** Walk a JSON body and replace values under secret-looking keys with `<scrubbed>`. */
export function scrubBody(body: unknown, config: TracepaperConfig): unknown {
  const extraKeys = (config.scrub?.bodyKeys ?? []).map((k) => k.toLowerCase());

  function matchesSecretKey(key: string): boolean {
    return SECRET_KEY_PATTERN.test(key) || extraKeys.includes(key.toLowerCase());
  }

  function walk(value: unknown, key: string | undefined): unknown {
    if (key !== undefined && matchesSecretKey(key) && value !== null && typeof value !== 'object') {
      return '<scrubbed>';
    }
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, undefined));
    }
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (matchesSecretKey(k) && v !== null && typeof v !== 'object') {
          out[k] = '<scrubbed>';
        } else {
          out[k] = walk(v, k);
        }
      }
      return out;
    }
    return value;
  }

  return walk(body, undefined);
}

/** True when a param/body key looks like a secret under the default pattern + config extras. */
function matchesSecretKey(key: string, config: TracepaperConfig): boolean {
  const extraKeys = (config.scrub?.bodyKeys ?? []).map((k) => k.toLowerCase());
  return SECRET_KEY_PATTERN.test(key) || extraKeys.includes(key.toLowerCase());
}

/**
 * Replace secret-looking query param values with `<scrubbed>`.
 *
 * Replay rebuilds the query from `sheet.request.query`, so a scrubbed param is
 * sent to the target as the literal string `<scrubbed>` — there is no
 * `config.replay.query` re-injection, unlike headers. Keep anything that must
 * survive replay out of the query string, or use `config.replay.headers`
 * instead.
 */
export function scrubQuery(
  query: Record<string, string | string[]>,
  config: TracepaperConfig,
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(query)) {
    if (matchesSecretKey(key, config)) {
      result[key] = Array.isArray(value) ? value.map(() => '<scrubbed>') : '<scrubbed>';
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** Redact secret-looking param values in an `application/x-www-form-urlencoded` body. */
export function scrubFormBody(raw: string, config: TracepaperConfig): string {
  const params = new URLSearchParams(raw);
  const out = new URLSearchParams();
  for (const [key, value] of params) {
    out.append(key, matchesSecretKey(key, config) ? '<scrubbed>' : value);
  }
  return out.toString();
}
