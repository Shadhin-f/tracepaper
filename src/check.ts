/**
 * Check orchestration: replay every sheet, diff, persist last-run.json. [T5]
 *
 * This is the shared core behind both `tracepaper check` and the MCP
 * `check_all` / `check_sheet` tools. Neither shells out to the other.
 */

import type { TracepaperConfig } from './config.js';
import type { DiffResult, Finding } from './diff.js';
import type { SheetResponse } from './sheet.js';

export interface SheetResult {
  id: string;
  method: string;
  path: string;
  ok: boolean;
  /** Present only for transport-level failures; such sheets are never accepted. */
  error?: string;
  findings: Finding[];
  truncated: boolean;
  /** The freshly observed response, kept in memory for accept to ratchet in. */
  observed?: SheetResponse;
}

export interface LastRun {
  version: 1;
  startedAt: string;
  target: string;
  results: SheetResult[];
}

export interface CheckSummary {
  passed: number;
  drifted: number;
  errored: number;
}

export interface CheckOutcome {
  ok: boolean;
  summary: CheckSummary;
  lastRun: LastRun;
}

export interface CheckOptions {
  /** Restrict to a single sheet id. */
  sheet?: string;
  /** Restrict to sheets whose path contains this substring. */
  grep?: string;
  /** Parallel replays; 1 is equivalent to `--serial`. */
  concurrency?: number;
  /** Skip writing `.tracepaper/last-run.json` (used by read-only callers). */
  skipWrite?: boolean;
}

export const DEFAULT_CONCURRENCY = 4;

/**
 * Replay and diff the selected sheets.
 *
 * Throws TracepaperError (exit 2) when no sheets match or when every replay
 * fails at transport level — that is an operational problem, not drift.
 */
export function runCheck(
  _config: TracepaperConfig,
  _options?: CheckOptions,
): Promise<CheckOutcome> {
  throw notImplemented('runCheck');
}

/** Replay + compare a single sheet, converting a ReplayError into `error`. */
export function checkOne(_id: string, _config: TracepaperConfig): Promise<SheetResult> {
  throw notImplemented('checkOne');
}

export function summarize(_results: SheetResult[]): CheckSummary {
  throw notImplemented('summarize');
}

export function toSheetResult(
  _input: { id: string; method: string; path: string; diff: DiffResult; observed: SheetResponse },
): SheetResult {
  throw notImplemented('toSheetResult');
}

export function readLastRun(_file: string): LastRun | undefined {
  throw notImplemented('readLastRun');
}

export function writeLastRun(_file: string, _lastRun: LastRun): void {
  throw notImplemented('writeLastRun');
}

function notImplemented(name: string): Error {
  return new Error(`check.${name}() is not implemented yet (see task T5)`);
}
