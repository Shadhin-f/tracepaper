/**
 * `tracepaper record` — flag parsing + proxy lifecycle. [T2]
 */

export interface RecordCommandOptions {
  target: string;
  port?: string;
  sheets?: string;
  skip?: string;
}

/** Register the subcommand on the root program. */
/** Start the proxy, log one line per captured sheet, summarize on SIGINT. */
export function runRecordCommand(_options: RecordCommandOptions): Promise<number> {
  throw notImplemented('runRecordCommand');
}

function notImplemented(name: string): Error {
  return new Error(`commands/record.${name}() is not implemented yet (see task T2)`);
}
