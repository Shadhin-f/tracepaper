/**
 * `tracepaper report` — write the single-file HTML report. [T8]
 */

import { exec } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from '../config.js';
import { readLastRun, runCheck } from '../check.js';
import { EXIT_OK } from '../errors.js';
import { resolvePaths } from '../paths.js';
import { readRoutes } from '../record.js';
import { generateReport } from '../report.js';

export interface ReportCommandOptions {
  out?: string;
  run?: boolean;
  open?: boolean;
}

/** Always exits 0: reporting observes drift, it does not gate on it. */
export async function runReportCommand(options: ReportCommandOptions): Promise<number> {
  const config = loadConfig();
  const root = process.cwd();
  const paths = resolvePaths(root, config.sheetsDir);

  let lastRun = options.run ? undefined : readLastRun(paths.lastRun);
  if (!lastRun) {
    const outcome = await runCheck(config, { root });
    lastRun = outcome.lastRun;
  }

  const routes = readRoutes(paths.routes);
  const html = generateReport(lastRun, routes, config);

  const outPath = options.out ? path.resolve(root, options.out) : paths.report;
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, 'utf8');

  process.stdout.write(`${outPath}\n`);

  if (options.open) {
    openInDefaultHandler(outPath);
  }

  return EXIT_OK;
}

/** Best-effort: launch the OS default handler for the report file. */
function openInDefaultHandler(filePath: string): void {
  const command =
    process.platform === 'win32'
      ? `start "" "${filePath}"`
      : process.platform === 'darwin'
        ? `open "${filePath}"`
        : `xdg-open "${filePath}"`;
  exec(command, { shell: process.platform === 'win32' ? 'cmd.exe' : undefined }, () => {
    // best-effort; failures are not reported
  });
}
