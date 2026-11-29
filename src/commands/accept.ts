/**
 * `tracepaper accept` — preview, consent gate, ratchet. [T6]
 */

import readline from 'node:readline';

import { acceptSheets, acceptableIds, isStale } from '../accept.js';
import { loadConfig } from '../config.js';
import { readLastRun, runCheck } from '../check.js';
import type { LastRun, SheetResult } from '../check.js';
import { EXIT_OK, EXIT_OPERATIONAL } from '../errors.js';
import { resolvePaths } from '../paths.js';

export interface AcceptCommandOptions {
  sheet?: string[];
  all?: boolean;
  yes?: boolean;
  maxAge?: string;
}

const DEFAULT_MAX_AGE_MS = 300_000;

/**
 * Preview every drifting sheet, then gate: `--yes` proceeds, a TTY prompts,
 * and a non-TTY without `--yes` changes nothing and exits 2.
 */
export async function runAcceptCommand(options: AcceptCommandOptions): Promise<number> {
  const config = loadConfig();
  const root = process.cwd();
  const paths = resolvePaths(root, config.sheetsDir);
  const maxAgeMs = Number(options.maxAge ?? DEFAULT_MAX_AGE_MS);

  let lastRun = readLastRun(paths.lastRun);
  if (!lastRun || isStale(lastRun, maxAgeMs)) {
    const outcome = await runCheck(config, { root });
    lastRun = outcome.lastRun;
  }

  const requestedIds = options.sheet && options.sheet.length > 0 ? options.sheet : acceptableIds(lastRun);
  const previewable = requestedIds
    .map((id) => lastRun!.results.find((r) => r.id === id))
    .filter((r): r is SheetResult => !!r && !r.error && !r.ok);

  if (previewable.length === 0) {
    process.stdout.write('nothing to accept\n');
    return EXIT_OK;
  }

  for (const result of previewable) {
    process.stdout.write(`${result.method} ${result.path}\n`);
    for (const finding of result.findings) {
      process.stdout.write(`  ${finding.path}: ${stringify(finding.expected)} -> ${stringify(finding.actual)}\n`);
    }
  }

  const proceed = await gate(options, previewable.length);
  if (!proceed) {
    if (process.stdin.isTTY) {
      process.stdout.write('aborted\n');
      return EXIT_OK;
    }
    process.stdout.write('refusing to accept without --yes\n');
    return EXIT_OPERATIONAL;
  }

  const result = await acceptSheets(
    previewable.map((r) => r.id),
    config,
    { lastRun: lastRun as LastRun, root },
  );
  process.stdout.write(`accepted ${result.accepted.length} sheet(s)\n`);
  return EXIT_OK;
}

async function gate(options: AcceptCommandOptions, count: number): Promise<boolean> {
  if (options.yes) return true;
  if (process.stdin.isTTY) {
    const answer = await prompt(`Accept ${count} change(s)? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  }
  return false;
}

function prompt(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function stringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}
