/**
 * Semantic diff engine. [T4]
 *
 * Findings go straight into an agent's context window, so they are sorted
 * deterministically, capped, and every embedded value is truncated.
 */

import type { TracepaperConfig } from './config.js';
import type { SheetResponse, TracingSheet } from './sheet.js';

export type FindingArea = 'status' | 'header' | 'body';
export type FindingKind = 'changed' | 'added' | 'removed' | 'type';

export interface Finding {
  area: FindingArea;
  /** Concrete JSONPath, e.g. `$.status`, `$.headers['content-type']`, `$.user.roles[1]`. */
  path: string;
  kind: FindingKind;
  expected: unknown;
  actual: unknown;
}

export interface DiffResult {
  ok: boolean;
  findings: Finding[];
  /** True when findings were dropped because the cap was hit. */
  truncated: boolean;
}

/** Default cap on findings per sheet. */
export const MAX_FINDINGS = 50;

/** Max characters of any single value embedded in a finding. */
export const MAX_VALUE_CHARS = 300;

/** Max characters of a non-JSON body preview. */
export const MAX_BODY_PREVIEW_CHARS = 200;

export interface CompareOptions {
  maxFindings?: number;
}

/** Compare a baseline sheet against a freshly observed response. */
export function compareSheet(
  _baseline: TracingSheet,
  _actual: SheetResponse,
  _config: TracepaperConfig,
  _options?: CompareOptions,
): DiffResult {
  throw notImplemented('compareSheet');
}

/** Exact integer status compare; emits at most one finding at `$.status`. */
export function compareStatus(_expected: number, _actual: number): Finding[] {
  throw notImplemented('compareStatus');
}

/** Compare only `config.headers.compare`; content-type ignores parameters. */
export function compareHeaders(
  _expected: Record<string, string>,
  _actual: Record<string, string>,
  _config: TracepaperConfig,
): Finding[] {
  throw notImplemented('compareHeaders');
}

/** Deep-walk two normalized JSON bodies, one finding per differing leaf. */
export function compareBodies(
  _expected: unknown,
  _actual: unknown,
  _basePath?: string,
): Finding[] {
  throw notImplemented('compareBodies');
}

/** Sort by area then path, cap the list, and truncate embedded values. */
export function finalizeFindings(
  _findings: Finding[],
  _maxFindings?: number,
): DiffResult {
  throw notImplemented('finalizeFindings');
}

/** Shorten any value for safe embedding in a finding. */
export function truncateValue(_value: unknown, _maxChars?: number): unknown {
  throw notImplemented('truncateValue');
}

function notImplemented(name: string): Error {
  return new Error(`diff.${name}() is not implemented yet (see task T4)`);
}
