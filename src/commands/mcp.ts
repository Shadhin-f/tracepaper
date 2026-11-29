/**
 * `tracepaper mcp` — boot the stdio MCP server. [T7]
 */

import { loadConfig } from '../config.js';
import { EXIT_OK } from '../errors.js';
import { startMcpServer } from '../mcp.js';

export interface McpCommandOptions {
  target?: string;
}

/** Never resolves until stdin closes; stdout stays JSON-RPC only. */
export async function runMcpCommand(options: McpCommandOptions): Promise<number> {
  const overrides = options.target ? { target: options.target } : undefined;
  const config = loadConfig(process.cwd(), overrides);
  await startMcpServer(config);
  return EXIT_OK;
}
