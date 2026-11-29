/**
 * Record proxy: node:http reverse proxy + undici forwarder. [T2]
 *
 * Forwards everything to the target untouched (minus hop-by-hop headers and
 * `accept-encoding`, so responses arrive uncompressed and sheets stay
 * diffable), writes the origin response straight back, then freezes the pair.
 */

import type { Server } from 'node:http';
import type { TracepaperConfig } from './config.js';

/** One observed route template, the source of coverage/blind-spot reporting. */
export interface RouteEntry {
  method: string;
  /** Path with numeric and UUID segments collapsed to `:id`. */
  template: string;
  hits: number;
  /** ISO-8601 instant of the most recent hit. */
  lastSeen: string;
  /** Sheets frozen for this route; empty means the agent is refactoring blind. */
  sheetIds: string[];
}

export interface RoutesFile {
  version: 1;
  routes: RouteEntry[];
}

export interface RecordOptions {
  target: string;
  port: number;
  sheetsDir: string;
  /** Extra skip globs, merged with `config.record.skipPaths`. */
  skip?: string[];
  config: TracepaperConfig;
}

export interface RecordSummary {
  sheets: number;
  routes: number;
}

export interface RecorderHandle {
  server: Server;
  port: number;
  /** Counters as they stand right now. */
  summary(): RecordSummary;
  /** Stop accepting, drain in-flight requests, flush state. */
  close(): Promise<RecordSummary>;
}

/** Start the reverse proxy. Resolves once it is listening. */
export function startRecorder(_options: RecordOptions): Promise<RecorderHandle> {
  throw notImplemented('startRecorder');
}

/** Collapse numeric and UUID path segments to `:id`. */
export function routeTemplate(_path: string): string {
  throw notImplemented('routeTemplate');
}

/** True when a path matches any skip glob (proxied, but not frozen). */
export function shouldSkip(_path: string, _patterns: readonly string[]): boolean {
  throw notImplemented('shouldSkip');
}

/** Minimal glob matcher supporting `*` within a single pattern. */
export function matchGlob(_value: string, _pattern: string): boolean {
  throw notImplemented('matchGlob');
}

export function readRoutes(_file: string): RoutesFile {
  throw notImplemented('readRoutes');
}

/** Upsert a route hit, keeping the file canonically sorted. */
export function upsertRoute(
  _routes: RoutesFile,
  _entry: { method: string; template: string; sheetId?: string; seenAt?: string },
): RoutesFile {
  throw notImplemented('upsertRoute');
}

export function writeRoutes(_file: string, _routes: RoutesFile): void {
  throw notImplemented('writeRoutes');
}

function notImplemented(name: string): Error {
  return new Error(`record.${name}() is not implemented yet (see task T2)`);
}
