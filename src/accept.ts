/**
 * Baseline ratchet. [T6]
 *
 * Accepting rewrites a sheet's response block with the freshly observed one —
 * re-scrubbed and re-canonicalized — while preserving the request, the id and
 * the filename, and stamping `meta.acceptedAt`. Sheets that errored at
 * transport level are never accepted.
 */

import type { TracepaperConfig } from './config.js';
import type { Finding } from './diff.js';
import type { LastRun } from './check.js';

export interface AcceptedSheet {
  id: string;
  method: string;
  path: string;
  findings: Finding[];
}

export interface AcceptResult {
  accepted: AcceptedSheet[];
  /** Sheets requested but skipped, with the reason (not drifted, errored, unknown id). */
  skipped: Array<{ id: string; reason: string }>;
}

export interface AcceptOptions {
  /** Pre-loaded last run; loaded from disk when omitted. */
  lastRun?: LastRun;
}

/**
 * Bless the given sheet ids (empty = everything that drifted).
 *
 * This is the consent-free core: the CLI gates on `--yes`/TTY before calling
 * it, and an MCP `accept_changes` tool call is itself the consent.
 */
export function acceptSheets(
  _ids: string[],
  _config: TracepaperConfig,
  _options?: AcceptOptions,
): Promise<AcceptResult> {
  throw notImplemented('acceptSheets');
}

/** Ids of every sheet in the run that drifted and is safe to accept. */
export function acceptableIds(_lastRun: LastRun): string[] {
  throw notImplemented('acceptableIds');
}

/** True when the run is older than `maxAgeMs` and check should be re-run first. */
export function isStale(_lastRun: LastRun, _maxAgeMs: number): boolean {
  throw notImplemented('isStale');
}

function notImplemented(name: string): Error {
  return new Error(`accept.${name}() is not implemented yet (see task T6)`);
}
