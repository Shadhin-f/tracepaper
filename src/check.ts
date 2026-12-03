/**
 * Check orchestration: replay every sheet, diff, persist last-run.json. [T5]
 *
 * This is the shared core behind both `tracepaper check` and the MCP
 * `check_all` / `check_sheet` tools. Neither shells out to the other.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { TracepaperConfig } from './config.js';
import { compareSheet } from './diff.js';
import type { DiffResult, Finding } from './diff.js';
import { TracepaperError } from './errors.js';
import { readAllSheets, readSheet } from './sheet.js';
import type { SheetResponse, TracingSheet } from './sheet.js';
import { replaySheet } from './replay.js';
import { resolvePaths } from './paths.js';
import { scrubBody, scrubHeaders, stripHopByHop } from './scrub.js';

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
  /** Override the configured target origin. */
  target?: string;
  /** Restrict to a single sheet id. */
  sheet?: string;
  /** Restrict to sheets whose path contains this substring. */
  grep?: string;
  /** Parallel replays; 1 is equivalent to `--serial`. */
  concurrency?: number;
  /** Skip writing `.tracepaper/last-run.json` (used by read-only callers). */
  skipWrite?: boolean;
  /** Project root, defaults to cwd. */
  root?: string;
}

export const DEFAULT_CONCURRENCY = 4;

function selectSheets(config: TracepaperConfig, options: CheckOptions, root: string): TracingSheet[] {
  const paths = resolvePaths(root, config.sheetsDir);

  if (options.sheet) {
    const sheet = readSheet(paths.sheets, options.sheet);
    return sheet ? [sheet] : [];
  }

  let sheets = readAllSheets(paths.sheets);
  if (options.grep) {
    sheets = sheets.filter((s) => s.request.path.includes(options.grep!));
  }
  return sheets;
}

/** Replay + compare a single baseline sheet, converting a ReplayError into `error`. */
export async function checkOne(sheet: TracingSheet, config: TracepaperConfig, options?: CheckOptions): Promise<SheetResult> {
  try {
    const replayed = await replaySheet(sheet, config, { target: options?.target });
    const observed: SheetResponse = {
      ...replayed,
      headers: scrubHeaders(stripHopByHop(replayed.headers), config),
      body: scrubBody(replayed.body, config),
    };
    const resolvedTarget = options?.target ?? config.target ?? sheet.meta.targetOrigin;
    const diff = compareSheet(sheet, observed, config, { targetOrigin: resolvedTarget });
    return toSheetResult({
      id: sheet.id,
      method: sheet.request.method,
      path: sheet.request.path,
      diff,
      observed,
    });
  } catch (err) {
    return {
      id: sheet.id,
      method: sheet.request.method,
      path: sheet.request.path,
      ok: false,
      error: (err as Error).message,
      findings: [],
      truncated: false,
    };
  }
}

export function toSheetResult(input: {
  id: string;
  method: string;
  path: string;
  diff: DiffResult;
  observed: SheetResponse;
}): SheetResult {
  return {
    id: input.id,
    method: input.method,
    path: input.path,
    ok: input.diff.ok,
    findings: input.diff.findings,
    truncated: input.diff.truncated,
    observed: input.observed,
  };
}

export function summarize(results: SheetResult[]): CheckSummary {
  let passed = 0;
  let drifted = 0;
  let errored = 0;
  for (const result of results) {
    if (result.error) errored += 1;
    else if (result.ok) passed += 1;
    else drifted += 1;
  }
  return { passed, drifted, errored };
}

/** Hand-rolled worker pool: run `tasks` with at most `concurrency` in flight. */
async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

/**
 * Replay and diff the selected sheets.
 *
 * Throws TracepaperError (exit 2) when no sheets match or when every replay
 * fails at transport level — that is an operational problem, not drift.
 */
export async function runCheck(
  config: TracepaperConfig,
  options: CheckOptions = {},
): Promise<CheckOutcome> {
  const root = options.root ?? process.cwd();
  const startedAt = new Date().toISOString();
  const sheets = selectSheets(config, options, root);

  if (sheets.length === 0) {
    throw new TracepaperError('no sheets matched the given filters');
  }

  const c = options.concurrency ?? DEFAULT_CONCURRENCY;
  const concurrency = Number.isFinite(c) ? Math.max(1, Math.trunc(c)) : DEFAULT_CONCURRENCY;
  const results = await runPool(sheets, concurrency, (sheet) => checkOne(sheet, config, options));

  const summary = summarize(results);
  const resolvedTarget = options.target ?? config.target;
  const lastRun: LastRun = { version: 1, startedAt, target: resolvedTarget, results };

  if (!options.skipWrite) {
    const paths = resolvePaths(root, config.sheetsDir);
    writeLastRun(paths.lastRun, lastRun, config);
  }

  const allErrored = summary.errored === results.length;
  if (allErrored) {
    const firstError = results.find((r) => r.error)?.error ?? 'unknown error';
    throw new TracepaperError(`every replay failed: ${firstError}`);
  }

  return { ok: summary.drifted === 0 && summary.errored === 0, summary, lastRun };
}

export function readLastRun(file: string): LastRun | undefined {
  try {
    const raw = readFileSync(file, 'utf8');
    return JSON.parse(raw) as LastRun;
  } catch {
    return undefined;
  }
}

export function writeLastRun(file: string, lastRun: LastRun, config?: TracepaperConfig): void {
  const stateDir = path.dirname(file);
  mkdirSync(stateDir, { recursive: true });

  writeFileSync(path.join(stateDir, '.gitignore'), 'last-run.json\nreport.html\n', 'utf8');

  let toWrite = lastRun;
  if (config) {
    toWrite = {
      ...lastRun,
      results: lastRun.results.map((result) => ({
        ...result,
        observed: result.observed
          ? {
              ...result.observed,
              headers: scrubHeaders(stripHopByHop(result.observed.headers), config),
              body: scrubBody(result.observed.body, config),
            }
          : undefined,
      })),
    };
  }

  writeFileSync(file, `${JSON.stringify(toWrite, null, 2)}\n`, 'utf8');
}
