#!/usr/bin/env node
/**
 * commander entry point.
 *
 * Every subcommand resolves to an exit code; anything thrown becomes exit 2
 * with a one-line message on stderr. Human output here goes to stdout, but
 * nothing in the core ever does — `tracepaper mcp` owns stdout.
 */

import { Command } from 'commander';

import { runAcceptCommand } from './commands/accept.js';
import { runCheckCommand } from './commands/check.js';
import { runMcpCommand } from './commands/mcp.js';
import { runRecordCommand } from './commands/record.js';
import { runReportCommand } from './commands/report.js';
import { DEFAULT_PORT } from './config.js';
import { EXIT_OPERATIONAL, isTracepaperError, messageOf } from './errors.js';
import * as log from './log.js';

export const VERSION = '0.1.0';

export function buildProgram(): Command {
  const program = new Command();

  program
    .name('tracepaper')
    .description(
      'Freeze your legacy app behavior into git-diffable tracing sheets, then refactor underneath it.',
    )
    .version(VERSION, '-v, --version')
    .showHelpAfterError();

  program
    .command('record')
    .description('reverse-proxy a running app and freeze every request/response pair into a sheet')
    .requiredOption('-t, --target <url>', 'origin to proxy to, e.g. http://localhost:3000')
    .option('-p, --port <n>', 'port to listen on', String(DEFAULT_PORT))
    .option('--host <hostname>', 'host to listen on (default 127.0.0.1)')
    .option('-s, --sheets <dir>', 'sheet directory (default .tracepaper/sheets)')
    .option('--skip <globs>', 'comma-separated path globs to proxy but not freeze')
    .option('--overwrite', 'allow overwriting existing sheets')
    .action((options) => dispatch(() => runRecordCommand(options)));

  program
    .command('check')
    .description('replay sheets against the live target and fail on unintended drift')
    .option('-t, --target <url>', 'origin to replay against, e.g. http://localhost:3000')
    .option('--sheet <id>', 'check a single sheet by id')
    .option('--grep <substring>', 'only sheets whose path contains this substring')
    .option('-c, --concurrency <n>', 'parallel replays', '4')
    .option('--serial', 'replay one at a time, in order')
    .option('--json', 'print the last-run payload as JSON')
    .action((options) => dispatch(() => runCheckCommand(options)));

  program
    .command('accept')
    .description('ratchet observed behavior into the baseline after a diff preview')
    .option('--sheet <id>', 'accept a single sheet (repeatable)', collect, [])
    .option('--all', 'accept everything that drifted')
    .option('-y, --yes', 'skip the confirmation prompt')
    .option('--max-age <ms>', 'rerun check when the last run is older than this', '300000')
    .action((options) => dispatch(() => runAcceptCommand(options)));

  program
    .command('report')
    .description('write a single-file HTML drift and coverage report')
    .option('-o, --out <path>', 'output path (default .tracepaper/report.html)')
    .option('--run', 'run check first instead of reusing the last run')
    .option('--open', 'open the report in the default handler')
    .action((options) => dispatch(() => runReportCommand(options)));

  program
    .command('mcp')
    .description('run the stdio MCP server so a coding agent can self-verify each refactor step')
    .option('-t, --target <url>', 'override the configured target origin')
    .action((options) => dispatch(() => runMcpCommand(options)));

  return program;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/** Run a command body, mapping its result or any throw onto process.exitCode. */
async function dispatch(run: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await run();
  } catch (err) {
    if (isTracepaperError(err)) {
      log.error(`tracepaper: ${err.message}`);
      process.exitCode = err.exitCode;
    } else {
      log.error(`tracepaper: ${messageOf(err)}`);
      process.exitCode = EXIT_OPERATIONAL;
    }
  }
}

export async function main(argv: string[] = process.argv): Promise<void> {
  await buildProgram().parseAsync(argv);
}

const invokedDirectly =
  process.argv[1] !== undefined && /[\\/]cli\.(ts|js)$/.test(process.argv[1]);

if (invokedDirectly) {
  await main();
}
