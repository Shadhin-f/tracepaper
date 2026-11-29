/**
 * `tracepaper accept` — preview, consent gate, ratchet. [T6]
 */

export interface AcceptCommandOptions {
  sheet?: string[];
  all?: boolean;
  yes?: boolean;
  maxAge?: string;
}

/**
 * Preview every drifting sheet, then gate: `--yes` proceeds, a TTY prompts,
 * and a non-TTY without `--yes` changes nothing and exits 2.
 */
export function runAcceptCommand(_options: AcceptCommandOptions): Promise<number> {
  throw notImplemented('runAcceptCommand');
}

function notImplemented(name: string): Error {
  return new Error(`commands/accept.${name}() is not implemented yet (see task T6)`);
}
