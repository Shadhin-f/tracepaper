/**
 * Single-file HTML drift + coverage report. [T8]
 *
 * `generateReport` is pure so it can be unit-tested without touching disk or
 * the network.
 */

import type { TracepaperConfig } from './config.js';
import type { LastRun, SheetResult } from './check.js';
import type { RouteEntry, RoutesFile } from './record.js';
import { escapeHtml, renderDocument } from './report-template.js';
import { readSheet } from './sheet.js';
import { resolvePaths } from './paths.js';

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

/** Cross-reference routes.json against the sheets on disk. */
export function computeCoverage(
  lastRun: LastRun,
  routes: RoutesFile,
  config: TracepaperConfig,
  root: string = process.cwd(),
): Coverage {
  const paths = resolvePaths(root, config.sheetsDir);
  const exercisedIds = new Set(lastRun.results.map((r) => r.id));

  const blind: CoverageGap[] = [];
  const unexercised: Array<{ id: string; method: string; path: string }> = [];
  let covered = 0;

  for (const route of routes.routes) {
    if (route.sheetIds.length === 0) {
      blind.push(gapFromRoute(route, 'no-sheets'));
      continue;
    }

    const stillOnDisk = route.sheetIds.filter((id) => readSheet(paths.sheets, id) !== undefined);
    if (stillOnDisk.length === 0) {
      blind.push(gapFromRoute(route, 'missing-sheet-file'));
      continue;
    }

    covered += 1;
    for (const id of stillOnDisk) {
      if (!exercisedIds.has(id)) {
        unexercised.push({ id, method: route.method, path: route.template });
      }
    }
  }

  const ratio = routes.routes.length === 0 ? 1 : covered / routes.routes.length;

  return { blind, unexercised, ratio };
}

function gapFromRoute(route: RouteEntry, reason: CoverageGap['reason']): CoverageGap {
  return { method: route.method, template: route.template, hits: route.hits, reason };
}

/** Pure: last run + observed routes + config in, complete HTML document out. */
export function generateReport(
  lastRun: LastRun,
  routes: RoutesFile,
  config: TracepaperConfig,
): string {
  const coverage = computeCoverage(lastRun, routes, config);

  const drifted = lastRun.results.filter((r) => !r.error && !r.ok);
  const errored = lastRun.results.filter((r) => !!r.error);
  const passed = lastRun.results.filter((r) => !r.error && r.ok);

  const sections = [
    renderResultsSection([...drifted, ...errored, ...passed]),
    renderCoverageSection(coverage),
  ];

  return renderDocument({
    title: 'Tracepaper report',
    target: lastRun.target,
    generatedAt: new Date().toISOString(),
    startedAt: lastRun.startedAt,
    summary: { passed: passed.length, drifted: drifted.length, errored: errored.length },
    sections,
  });
}

function statusOf(result: SheetResult): 'passed' | 'drifted' | 'errored' {
  if (result.error) return 'errored';
  return result.ok ? 'passed' : 'drifted';
}

function renderResultsSection(results: SheetResult[]): string {
  if (results.length === 0) {
    return '<section><h2>Sheets</h2><p class="empty">no sheets were checked</p></section>';
  }

  const cards = results.map((result) => renderCard(result)).join('\n');
  return `<section><h2>Sheets</h2>${cards}</section>`;
}

function renderCard(result: SheetResult): string {
  const status = statusOf(result);

  let body: string;
  if (status === 'errored') {
    body = `<p class="error-text">${escapeHtml(result.error)}</p>`;
  } else if (status === 'passed') {
    body = '<p class="empty">no drift</p>';
  } else {
    const rows = result.findings
      .map(
        (f) => `<tr><td>${escapeHtml(f.path)}</td><td>${escapeHtml(f.expected)}</td><td>${escapeHtml(f.actual)}</td></tr>`,
      )
      .join('\n');
    const truncatedNote = result.truncated ? '<p class="empty">findings truncated</p>' : '';
    body = `<table><thead><tr><th>path</th><th>expected</th><th>actual</th></tr></thead><tbody>${rows}</tbody></table>${truncatedNote}`;
  }

  return `<div class="card status-${status}">
  <div class="card-header">
    <span>${escapeHtml(result.method)} ${escapeHtml(result.path)}</span>
    <span class="badge ${status}">${status}</span>
  </div>
  <div class="card-body">${body}</div>
</div>`;
}

function renderCoverageSection(coverage: Coverage): string {
  const blindList =
    coverage.blind.length === 0
      ? '<p class="empty">no blind spots — every observed route has a sheet</p>'
      : coverage.blind
          .map(
            (gap) =>
              `<div class="blind-route">${escapeHtml(gap.method)} ${escapeHtml(gap.template)} — ${escapeHtml(gap.hits)} hit(s), ${escapeHtml(gap.reason)}</div>`,
          )
          .join('\n');

  const unexercisedList =
    coverage.unexercised.length === 0
      ? '<p class="empty">every sheet was exercised in the last run</p>'
      : `<table><thead><tr><th>method</th><th>path</th><th>sheet id</th></tr></thead><tbody>${coverage.unexercised
          .map(
            (s) =>
              `<tr><td>${escapeHtml(s.method)}</td><td>${escapeHtml(s.path)}</td><td>${escapeHtml(s.id)}</td></tr>`,
          )
          .join('\n')}</tbody></table>`;

  return `<section>
  <h2>Coverage — refactoring blind spots</h2>
  ${blindList}
  <h2>Unexercised sheets</h2>
  ${unexercisedList}
</section>`;
}
