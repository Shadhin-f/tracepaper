/**
 * Volatility normalizers. [T3]
 *
 * Applied identically to baseline and actual so that clock ticks, fresh UUIDs
 * and a moved port never read as a regression. Configured ignore paths are
 * DELETED from both sides rather than replaced with a sentinel: replacing them
 * would turn a present-vs-absent ignored path into a phantom diff.
 */

import type { TracepaperConfig } from './config.js';
import { remove } from './jsonpath.js';

export const TS_PLACEHOLDER = '<ts>';
export const UUID_PLACEHOLDER = '<uuid>';
export const ORIGIN_PLACEHOLDER = '<origin>';

/** Keys whose values are treated as dates, so epoch-millisecond numbers normalize too. */
export const DATE_KEY_PATTERN = /(at|_time|timestamp|date)$/i;

/** UUID v1-v5. */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** UUID v1-v5 without anchors for matching within text. */
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

/** RFC-1123, e.g. `Tue, 15 Nov 1994 08:12:31 GMT`. */
const RFC_1123_PATTERN =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** ISO-8601 instant, e.g. `2024-01-15T08:12:31.123Z` or with a numeric offset. */
const ISO_8601_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

/** RFC-1123 without anchors for matching within text. */
const RFC_1123_IN_TEXT =
  /(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT/g;

/** ISO-8601 without anchors for matching within text. */
const ISO_8601_IN_TEXT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})/g;

export interface NormalizeContext {
  /** Target origin, used by the host/port normalizer. */
  targetOrigin?: string;
  /** Which side is being normalized; useful for diagnostics only. */
  side?: 'baseline' | 'actual';
}

/** True when a string parses as an ISO-8601 or RFC-1123 instant. */
export function isDateString(value: string): boolean {
  if (ISO_8601_PATTERN.test(value) || RFC_1123_PATTERN.test(value)) {
    return !Number.isNaN(Date.parse(value));
  }
  return false;
}

/** True when a number under a date-ish key looks like epoch milliseconds. */
export function isEpochMillis(value: number): boolean {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return false;
  // Roughly year 2001 through year 2100 in epoch milliseconds.
  return value >= 1_000_000_000_000 && value < 4_102_444_800_000;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace `host:port` and `scheme://host:port` occurrences inside a string. */
export function normalizeOrigin(text: string, targetOrigin: string): string {
  let hostPort: string;
  try {
    const url = new URL(targetOrigin);
    hostPort = url.port ? `${url.hostname}:${url.port}` : url.host;
  } catch {
    hostPort = targetOrigin.replace(/^https?:\/\//, '');
  }
  if (!hostPort) return text;

  const escaped = escapeRegExp(hostPort);
  const withScheme = new RegExp(`https?:\\/\\/${escaped}`, 'g');
  const bare = new RegExp(escaped, 'g');
  return text.replace(withScheme, ORIGIN_PLACEHOLDER).replace(bare, ORIGIN_PLACEHOLDER);
}

/** Replace ISO-8601 and RFC-1123 timestamp occurrences inside a string. */
function normalizeTimestampsInText(text: string): string {
  let result = text;
  result = result.replace(ISO_8601_IN_TEXT, TS_PLACEHOLDER);
  result = result.replace(RFC_1123_IN_TEXT, TS_PLACEHOLDER);
  return result;
}

/** Replace UUID v1-v5 occurrences inside a string. */
function normalizeUuidsInText(text: string): string {
  return text.replace(UUID_IN_TEXT, UUID_PLACEHOLDER);
}

function normalizeValue(
  value: unknown,
  key: string | number | undefined,
  config: TracepaperConfig,
  targetOrigin: string | undefined,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, idx) => normalizeValue(item, idx, config, targetOrigin));
  }

  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>)) {
      out[k] = normalizeValue((value as Record<string, unknown>)[k], k, config, targetOrigin);
    }
    return out;
  }

  if (typeof value === 'string') {
    let result = value;
    if (config.normalize.uuids && UUID_PATTERN.test(result)) {
      return UUID_PLACEHOLDER;
    }
    if (config.normalize.timestamps && isDateString(result)) {
      return TS_PLACEHOLDER;
    }
    if (config.normalize.timestamps) {
      result = normalizeTimestampsInText(result);
    }
    if (config.normalize.uuids) {
      result = normalizeUuidsInText(result);
    }
    if (config.normalize.hostPort && targetOrigin) {
      result = normalizeOrigin(result, targetOrigin);
    }
    return result;
  }

  if (typeof value === 'number') {
    const isDateish = typeof key === 'string' && DATE_KEY_PATTERN.test(key);
    if (config.normalize.timestamps && isDateish && isEpochMillis(value)) {
      return TS_PLACEHOLDER;
    }
    return value;
  }

  return value;
}

/**
 * Deep-clone `value` with timestamps, UUIDs and host:port occurrences replaced
 * by placeholders and every `config.ignore` JSONPath removed.
 */
export function normalizeForCompare(
  value: unknown,
  config: TracepaperConfig,
  ctx?: NormalizeContext,
): unknown {
  const targetOrigin = ctx?.targetOrigin ?? config.target;
  let result = normalizeValue(value, undefined, config, targetOrigin || undefined);

  for (const expr of config.ignore) {
    // Wrap so `remove` can mutate even when the root itself matches `$`.
    const holder = { root: result } as { root: unknown };
    remove(holder, expr.replace(/^\$/, '$.root'));
    result = holder.root;
  }

  return result;
}
