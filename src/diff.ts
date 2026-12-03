/**
 * Semantic diff engine. [T4]
 *
 * Findings go straight into an agent's context window, so they are sorted
 * deterministically, capped, and every embedded value is truncated.
 */

import type { TracepaperConfig } from './config.js';
import { normalizeForCompare } from './normalize.js';
import { joinPath } from './jsonpath.js';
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
  /** Resolved target origin for the actual side; falls back to the baseline's own recorded origin. */
  targetOrigin?: string;
}

/** Compare a baseline sheet against a freshly observed response. */
export function compareSheet(
  baseline: TracingSheet,
  actual: SheetResponse,
  config: TracepaperConfig,
  options?: CompareOptions,
): DiffResult {
  const findings: Finding[] = [];

  findings.push(...compareStatus(baseline.response.status, actual.status));
  findings.push(...compareHeaders(baseline.response.headers, actual.headers, config));

  const baselineOrigin = baseline.meta.targetOrigin || config.target;
  const actualOrigin = options?.targetOrigin ?? config.target ?? baseline.meta.targetOrigin;

  const expectedBody =
    baseline.response.bodyEncoding === 'base64'
      ? baseline.response.body
      : normalizeForCompare(baseline.response.body, config, { targetOrigin: baselineOrigin, side: 'baseline' });
  const actualBody =
    actual.bodyEncoding === 'base64'
      ? actual.body
      : normalizeForCompare(actual.body, config, { targetOrigin: actualOrigin, side: 'actual' });

  if (baseline.response.bodyEncoding === 'json' && actual.bodyEncoding === 'json') {
    findings.push(...compareBodies(expectedBody, actualBody));
  } else if (baseline.response.bodyEncoding !== actual.bodyEncoding) {
    findings.push({
      area: 'body',
      path: '$',
      kind: 'type',
      expected: previewNonJson(baseline.response.body),
      actual: previewNonJson(actual.body),
    });
  } else {
    const expectedStr = stringifyNonJson(expectedBody);
    const actualStr = stringifyNonJson(actualBody);
    if (expectedStr !== actualStr) {
      findings.push({
        area: 'body',
        path: '$',
        kind: 'changed',
        expected: previewNonJson(expectedBody),
        actual: previewNonJson(actualBody),
      });
    }
  }

  return finalizeFindings(findings, options?.maxFindings);
}

/** Exact integer status compare; emits at most one finding at `$.status`. */
export function compareStatus(expected: number, actual: number): Finding[] {
  if (expected === actual) return [];
  return [{ area: 'status', path: '$.status', kind: 'changed', expected, actual }];
}

function mediaType(value: string): string {
  return value.split(';')[0]!.trim().toLowerCase();
}

/** Compare only `config.headers.compare`; content-type ignores parameters. */
export function compareHeaders(
  expected: Record<string, string>,
  actual: Record<string, string>,
  config: TracepaperConfig,
): Finding[] {
  const findings: Finding[] = [];

  for (const rawName of config.headers.compare) {
    const name = rawName.toLowerCase();
    const expectedValue = findHeader(expected, name);
    const actualValue = findHeader(actual, name);

    if (expectedValue === undefined && actualValue === undefined) continue;

    if (name === 'content-type' && expectedValue !== undefined && actualValue !== undefined) {
      if (mediaType(expectedValue) === mediaType(actualValue)) continue;
      findings.push({
        area: 'header',
        path: `$.headers['${name}']`,
        kind: 'changed',
        expected: mediaType(expectedValue),
        actual: mediaType(actualValue),
      });
      continue;
    }

    if (expectedValue === undefined) {
      findings.push({
        area: 'header',
        path: `$.headers['${name}']`,
        kind: 'added',
        expected: undefined,
        actual: actualValue,
      });
    } else if (actualValue === undefined) {
      findings.push({
        area: 'header',
        path: `$.headers['${name}']`,
        kind: 'removed',
        expected: expectedValue,
        actual: undefined,
      });
    } else if (expectedValue !== actualValue) {
      findings.push({
        area: 'header',
        path: `$.headers['${name}']`,
        kind: 'changed',
        expected: expectedValue,
        actual: actualValue,
      });
    }
  }

  return findings;
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) return headers[key];
  }
  return undefined;
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Deep-walk two normalized JSON bodies, one finding per differing leaf. */
export function compareBodies(expected: unknown, actual: unknown, basePath = '$'): Finding[] {
  const findings: Finding[] = [];
  walkCompare(expected, actual, basePath, findings);
  return findings;
}

function walkCompare(expected: unknown, actual: unknown, path: string, out: Finding[]): void {
  const expectedType = typeName(expected);
  const actualType = typeName(actual);

  if (expectedType !== actualType) {
    out.push({ area: 'body', path, kind: 'type', expected, actual });
    return;
  }

  if (expectedType === 'array') {
    const expArr = expected as unknown[];
    const actArr = actual as unknown[];
    if (expArr.length !== actArr.length) {
      out.push({
        area: 'body',
        path: `${path}.length`,
        kind: 'changed',
        expected: expArr.length,
        actual: actArr.length,
      });
    }
    const shared = Math.min(expArr.length, actArr.length);
    for (let i = 0; i < shared; i++) {
      walkCompare(expArr[i], actArr[i], joinPath(path, i), out);
    }
    return;
  }

  if (expectedType === 'object') {
    const expObj = expected as Record<string, unknown>;
    const actObj = actual as Record<string, unknown>;
    const keys = new Set([...Object.keys(expObj), ...Object.keys(actObj)]);
    for (const key of [...keys].sort()) {
      const hasExpected = Object.prototype.hasOwnProperty.call(expObj, key);
      const hasActual = Object.prototype.hasOwnProperty.call(actObj, key);
      const childPath = joinPath(path, key);

      if (hasExpected && !hasActual) {
        out.push({ area: 'body', path: childPath, kind: 'removed', expected: expObj[key], actual: undefined });
      } else if (!hasExpected && hasActual) {
        out.push({ area: 'body', path: childPath, kind: 'added', expected: undefined, actual: actObj[key] });
      } else {
        walkCompare(expObj[key], actObj[key], childPath, out);
      }
    }
    return;
  }

  if (expected !== actual) {
    out.push({ area: 'body', path, kind: 'changed', expected, actual });
  }
}

const AREA_ORDER: Record<FindingArea, number> = { status: 0, header: 1, body: 2 };

/** Sort by area then path, cap the list, and truncate embedded values. */
export function finalizeFindings(findings: Finding[], maxFindings = MAX_FINDINGS): DiffResult {
  const sorted = [...findings].sort((a, b) => {
    const areaDiff = AREA_ORDER[a.area] - AREA_ORDER[b.area];
    if (areaDiff !== 0) return areaDiff;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  const truncated = sorted.length > maxFindings;
  const capped = sorted.slice(0, maxFindings).map((f) => ({
    ...f,
    expected: truncateValue(f.expected),
    actual: truncateValue(f.actual),
  }));

  return { ok: findings.length === 0, findings: capped, truncated };
}

/** Shorten any value for safe embedding in a finding. */
export function truncateValue(value: unknown, maxChars = MAX_VALUE_CHARS): unknown {
  if (typeof value === 'string') {
    return value.length > maxChars ? `${value.slice(0, maxChars)}…` : value;
  }
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  const json = JSON.stringify(value);
  if (json.length <= maxChars) return value;
  return `${json.slice(0, maxChars)}…`;
}

function stringifyNonJson(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

function previewNonJson(value: unknown): string {
  const str = stringifyNonJson(value);
  return str.length > MAX_BODY_PREVIEW_CHARS ? `${str.slice(0, MAX_BODY_PREVIEW_CHARS)}…` : str;
}
