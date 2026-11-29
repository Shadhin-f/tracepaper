/**
 * Test helper: a throwaway project root with its own `.tracepaper/` state.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ensureDir, resolvePaths, type Paths } from '../../src/paths.js';

export interface TempProject {
  root: string;
  paths: Paths;
  /** Write `tracepaper.config.json` into the project root. */
  writeConfig(config: unknown): void;
  cleanup(): void;
}

export function createTempProject(): TempProject {
  const root = mkdtempSync(path.join(tmpdir(), 'tracepaper-'));
  const paths = resolvePaths(root);
  ensureDir(paths.sheets);

  return {
    root,
    paths,
    writeConfig(config: unknown) {
      writeFileSync(paths.config, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
