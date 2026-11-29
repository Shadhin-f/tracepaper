/**
 * `tracepaper mcp` — boot the stdio MCP server. [T7]
 */

export interface McpCommandOptions {
  target?: string;
}

/** Never resolves until stdin closes; stdout stays JSON-RPC only. */
export function runMcpCommand(_options: McpCommandOptions): Promise<number> {
  throw notImplemented('runMcpCommand');
}

function notImplemented(name: string): Error {
  return new Error(`commands/mcp.${name}() is not implemented yet (see task T7)`);
}
