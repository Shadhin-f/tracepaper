/**
 * Volatility normalizers. [T3]
 *
 * Applied identically to baseline and actual so that clock ticks, fresh UUIDs
 * and a moved port never read as a regression. Configured ignore paths are
 * DELETED from both sides rather than replaced with a sentinel: replacing them
 * would turn a present-vs-absent ignored path into a phantom diff.
 */

import type { TracepaperConfig } from './config.js';

export const TS_PLACEHOLDER = '<ts>';
export const UUID_PLACEHOLDER = '<uuid>';
export const ORIGIN_PLACEHOLDER = '<origin>';

/** Keys whose values are treated as dates, so epoch-millisecond numbers normalize too. */
export const DATE_KEY_PATTERN = /(at|_time|timestamp|date)$/i;

/** UUID v1-v5. */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface NormalizeContext {
  /** Target origin, used by the host/port normalizer. */
  targetOrigin?: string;
  /** Which side is being normalized; useful for diagnostics only. */
  side?: 'baseline' | 'actual';
}

/**
 * Deep-clone `value` with timestamps, UUIDs and host:port occurrences replaced
 * by placeholders and every `config.ignore` JSONPath removed.
 */
export function normalizeForCompare(
  _value: unknown,
  _config: TracepaperConfig,
  _ctx?: NormalizeContext,
): unknown {
  throw notImplemented('normalizeForCompare');
}

/** True when a string parses as an ISO-8601 or RFC-1123 instant. */
export function isDateString(_value: string): boolean {
  throw notImplemented('isDateString');
}

/** True when a number under a date-ish key looks like epoch milliseconds. */
export function isEpochMillis(_value: number): boolean {
  throw notImplemented('isEpochMillis');
}

/** Replace `host:port` and `scheme://host:port` occurrences inside a string. */
export function normalizeOrigin(_text: string, _targetOrigin: string): string {
  throw notImplemented('normalizeOrigin');
}

function notImplemented(name: string): Error {
  return new Error(`normalize.${name}() is not implemented yet (see task T3)`);
}
