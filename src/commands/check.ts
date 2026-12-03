/**
 * `tracepaper check` — replay, diff, print, exit code. [T5]
 */

import { loadConfig } from '../config.js';
import { EXIT_DRIFT, EXIT_OK, EXIT_OPERATIONAL, TracepaperError, messageOf } from '../errors.js';
import { runCheck, readLastRun } from '../check.js';
import { resolvePaths } from '../paths.js';

export interface CheckCommandOptions {
  target?: string;
  sheet?: string;
  grep?: string;
  concurrency?: string;
  serial?: boolean;
  json?: boolean;
}

/** Resolves to the process exit code: 0 clean, 1 drift, 2 operational. */
export async function runCheckCommand(options: CheckCommandOptions): Promise<number> {
  const config = loadConfig();
  const paths = resolvePaths(process.cwd(), config.sheetsDir);

  let concurrency = 4;
  if (!options.serial) {
    const n = Number.parseInt(options.concurrency ?? '4', 10);
    if (!Number.isFinite(n) || n < 1) {
      throw new TracepaperError('--concurrency must be a positive integer');
    }
    concurrency = n;
  }

  try {
    const outcome = await runCheck(config, {
      target: options.target,
      sheet: options.sheet,
      grep: options.grep,
      concurrency,
    });

    if (options.json) {
      process.stdout.write(`${JSON.stringify(outcome.lastRun, null, 2)}\n`);
      return outcome.ok ? EXIT_OK : EXIT_DRIFT;
    }

    printHuman(outcome.lastRun.results);
    const { passed, drifted, errored } = outcome.summary;
    process.stdout.write(`${passed} passed, ${drifted} drifted, ${errored} errored\n`);

    return outcome.ok ? EXIT_OK : EXIT_DRIFT;
  } catch (err) {
    if (err instanceof TracepaperError) {
      if (options.json) {
        const lastRun = readLastRun(paths.lastRun);
        if (lastRun) {
          process.stdout.write(`${JSON.stringify(lastRun, null, 2)}\n`);
        }
      } else {
        process.stdout.write(`${messageOf(err)}\n`);
      }
      return EXIT_OPERATIONAL;
    }
    throw err;
  }
}

function printHuman(results: Array<{ method: string; path: string; ok: boolean; error?: string; findings: Array<{ path: string; expected: unknown; actual: unknown }> }>): void {
  for (const result of results) {
    if (result.error) {
      process.stdout.write(`ERROR ${result.method} ${result.path}\n`);
      process.stdout.write(`  ${result.error}\n`);
      continue;
    }
    if (result.ok) {
      process.stdout.write(`PASS ${result.method} ${result.path}\n`);
      continue;
    }
    process.stdout.write(`DRIFT ${result.method} ${result.path}\n`);
    for (const finding of result.findings) {
      process.stdout.write(`  ${finding.path}: ${stringify(finding.expected)} -> ${stringify(finding.actual)}\n`);
    }
  }
}

function stringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}
