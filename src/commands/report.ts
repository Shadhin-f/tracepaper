/**
 * `tracepaper report` — write the single-file HTML report. [T8]
 */

export interface ReportCommandOptions {
  out?: string;
  run?: boolean;
  open?: boolean;
}

/** Always exits 0: reporting observes drift, it does not gate on it. */
export function runReportCommand(_options: ReportCommandOptions): Promise<number> {
  throw notImplemented('runReportCommand');
}

function notImplemented(name: string): Error {
  return new Error(`commands/report.${name}() is not implemented yet (see task T8)`);
}
