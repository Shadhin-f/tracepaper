/**
 * Single-file HTML drift + coverage report. [T8]
 *
 * `generateReport` is pure so it can be unit-tested without touching disk or
 * the network.
 */

import type { TracepaperConfig } from './config.js';
import type { LastRun } from './check.js';
import type { RoutesFile } from './record.js';

export interface CoverageGap {
  method: string;
  template: string;
  hits: number;
  /** Why this route counts as blind: never frozen, or its sheet file is gone. */
  reason: 'no-sheets' | 'missing-sheet-file';
}

export interface Coverage {
  /** Routes the proxy saw but that were never frozen into a sheet. */
  blind: CoverageGap[];
  /** Sheets on disk that the last run did not exercise (filtered out). */
  unexercised: Array<{ id: string; method: string; path: string }>;
  /** Share of observed routes that have at least one usable sheet, 0..1. */
  ratio: number;
}

/** Pure: last run + observed routes + config in, complete HTML document out. */
export function generateReport(
  _lastRun: LastRun,
  _routes: RoutesFile,
  _config: TracepaperConfig,
): string {
  throw notImplemented('generateReport');
}

/** Cross-reference routes.json against the sheets on disk. */
export function computeCoverage(
  _lastRun: LastRun,
  _routes: RoutesFile,
  _config: TracepaperConfig,
): Coverage {
  throw notImplemented('computeCoverage');
}

function notImplemented(name: string): Error {
  return new Error(`report.${name}() is not implemented yet (see task T8)`);
}
