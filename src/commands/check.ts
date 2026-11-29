/**
 * `tracepaper check` — replay, diff, print, exit code. [T5]
 */

export interface CheckCommandOptions {
  sheet?: string;
  grep?: string;
  concurrency?: string;
  serial?: boolean;
  json?: boolean;
}

/** Resolves to the process exit code: 0 clean, 1 drift, 2 operational. */
export function runCheckCommand(_options: CheckCommandOptions): Promise<number> {
  throw notImplemented('runCheckCommand');
}

function notImplemented(name: string): Error {
  return new Error(`commands/check.${name}() is not implemented yet (see task T5)`);
}
