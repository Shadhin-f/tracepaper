/**
 * Every byte of tracepaper state lives under `.tracepaper/` in the project root.
 * No database, no cache directory, nothing outside the repo.
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const STATE_DIR = '.tracepaper';
export const SHEETS_SUBDIR = 'sheets';
export const ROUTES_FILE = 'routes.json';
export const LAST_RUN_FILE = 'last-run.json';
export const REPORT_FILE = 'report.html';
export const CONFIG_FILE = 'tracepaper.config.json';

export interface Paths {
  root: string;
  state: string;
  sheets: string;
  routes: string;
  lastRun: string;
  report: string;
  config: string;
}

/** Resolve all state paths relative to `root` (defaults to cwd). */
export function resolvePaths(root: string = process.cwd(), sheetsDir?: string): Paths {
  const state = path.resolve(root, STATE_DIR);
  return {
    root: path.resolve(root),
    state,
    sheets: sheetsDir ? path.resolve(root, sheetsDir) : path.join(state, SHEETS_SUBDIR),
    routes: path.join(state, ROUTES_FILE),
    lastRun: path.join(state, LAST_RUN_FILE),
    report: path.join(state, REPORT_FILE),
    config: path.resolve(root, CONFIG_FILE),
  };
}

/** Create a directory (recursively) if it does not already exist. */
export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}
