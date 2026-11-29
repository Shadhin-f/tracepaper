/**
 * Replay one sheet against the live target. [T5]
 *
 * Returns a value shaped exactly like `sheet.response` so it can be handed
 * straight to compareSheet. Transport failures throw ReplayError; an HTTP
 * error response is a perfectly normal result.
 */

import type { TracepaperConfig } from './config.js';
import type { SheetResponse, TracingSheet } from './sheet.js';

export interface ReplayOptions {
  /** Overrides `config.target`, e.g. for a one-off staging run. */
  target?: string;
  timeoutMs?: number;
}

/**
 * Issue the recorded request against the target: recorded method, path, query
 * and body; recorded headers minus scrubbed placeholders and hop-by-hop;
 * `config.replay.headers` merged on top to restore credentials.
 */
export function replaySheet(
  _sheet: TracingSheet,
  _config: TracepaperConfig,
  _options?: ReplayOptions,
): Promise<SheetResponse> {
  throw notImplemented('replaySheet');
}

/** Build the outgoing header set for a replay (scrubbed values dropped). */
export function buildReplayHeaders(
  _sheet: TracingSheet,
  _config: TracepaperConfig,
): Record<string, string> {
  throw notImplemented('buildReplayHeaders');
}

/** Absolute URL for a sheet against an origin, including canonical query. */
export function replayUrl(_sheet: TracingSheet, _target: string): string {
  throw notImplemented('replayUrl');
}

function notImplemented(name: string): Error {
  return new Error(`replay.${name}() is not implemented yet (see task T5)`);
}
