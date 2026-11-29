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
import { readLastRun } from './check.js';
import { TracepaperError } from './errors.js';
import { resolvePaths } from './paths.js';
import { readSheet, writeSheet } from './sheet.js';
import type { TracingSheet } from './sheet.js';
import { scrubBody, scrubHeaders, stripHopByHop } from './scrub.js';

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
  /** Project root, defaults to cwd. */
  root?: string;
}

/**
 * Bless the given sheet ids (empty = everything that drifted).
 *
 * This is the consent-free core: the CLI gates on `--yes`/TTY before calling
 * it, and an MCP `accept_changes` tool call is itself the consent.
 */
export async function acceptSheets(
  ids: string[],
  config: TracepaperConfig,
  options?: AcceptOptions,
): Promise<AcceptResult> {
  const root = options?.root ?? process.cwd();
  const paths = resolvePaths(root, config.sheetsDir);

  const lastRun = options?.lastRun ?? readLastRun(paths.lastRun);
  if (!lastRun) {
    throw new TracepaperError('no last-run to accept from; run `tracepaper check` first');
  }

  const targetIds = ids.length > 0 ? ids : acceptableIds(lastRun);

  const accepted: AcceptedSheet[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const id of targetIds) {
    const result = lastRun.results.find((r) => r.id === id);
    if (!result) {
      skipped.push({ id, reason: 'unknown id' });
      continue;
    }
    if (result.error) {
      skipped.push({ id, reason: 'errored' });
      continue;
    }
    if (result.ok) {
      skipped.push({ id, reason: 'not drifted' });
      continue;
    }
    if (!result.observed) {
      skipped.push({ id, reason: 'no observed response' });
      continue;
    }

    const baseline = readSheet(paths.sheets, id);
    if (!baseline) {
      skipped.push({ id, reason: 'sheet file missing' });
      continue;
    }

    const newSheet: TracingSheet = {
      ...baseline,
      response: {
        status: result.observed.status,
        headers: scrubHeaders(stripHopByHop(result.observed.headers), config),
        body: scrubBody(result.observed.body, config),
        bodyEncoding: result.observed.bodyEncoding,
      },
      meta: { ...baseline.meta, acceptedAt: new Date().toISOString() },
    };

    writeSheet(paths.sheets, newSheet);

    accepted.push({
      id,
      method: baseline.request.method,
      path: baseline.request.path,
      findings: result.findings,
    });
  }

  return { accepted, skipped };
}

/** Ids of every sheet in the run that drifted and is safe to accept. */
export function acceptableIds(lastRun: LastRun): string[] {
  return lastRun.results.filter((r) => !r.error && !r.ok).map((r) => r.id);
}

/** True when the run is older than `maxAgeMs` and check should be re-run first. */
export function isStale(lastRun: LastRun, maxAgeMs: number): boolean {
  const age = Date.now() - new Date(lastRun.startedAt).getTime();
  return age > maxAgeMs;
}
