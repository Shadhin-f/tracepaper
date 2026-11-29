/**
 * stdio MCP server — the agent self-verification loop. [T7]
 *
 * Every tool calls the same core functions as the CLI; nothing here spawns a
 * subprocess. stdout carries JSON-RPC frames only, which is why all logging in
 * the core goes through log.ts to stderr.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';

import type { TracepaperConfig } from './config.js';
import { messageOf } from './errors.js';
import * as log from './log.js';

export const MCP_SERVER_NAME = 'tracepaper';
export const MCP_SERVER_VERSION = '0.1.0';

/** Tool declarations, so agents get argument validation for free. */
export const TOOLS: Tool[] = [
  {
    name: 'list_sheets',
    description:
      'List frozen tracing sheets. Returns id, method, path, recorded status and acceptedAt.',
    inputSchema: {
      type: 'object',
      properties: {
        grep: { type: 'string', description: 'Only sheets whose path contains this substring.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_all',
    description:
      'Replay every sheet against the live target and return per-sheet semantic diffs with exact changed JSON paths.',
    inputSchema: {
      type: 'object',
      properties: {
        concurrency: { type: 'integer', minimum: 1, description: 'Parallel replays (default 4).' },
        grep: { type: 'string', description: 'Only sheets whose path contains this substring.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_sheet',
    description: 'Replay a single sheet by id and return its full findings.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'explain_diff',
    description:
      'Explain the last observed drift for one sheet: prose summary, exact changed JSONPaths, and a ready-to-paste ignore snippet for volatility-driven findings.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'accept_changes',
    description:
      'Ratchet observed behavior into the baseline. Calling this tool is itself the consent.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        all: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
];

export type ToolName = 'list_sheets' | 'check_all' | 'check_sheet' | 'explain_diff' | 'accept_changes';

export type ToolHandler = (
  args: Record<string, unknown>,
  config: TracepaperConfig,
) => Promise<unknown>;

/**
 * One handler per tool. Each returns a plain JSON-serializable value; the
 * transport layer wraps it in a single `text` content block.
 */
export const handlers: Record<ToolName, ToolHandler> = {
  list_sheets: () => Promise.reject(notImplemented('list_sheets')),
  check_all: () => Promise.reject(notImplemented('check_all')),
  check_sheet: () => Promise.reject(notImplemented('check_sheet')),
  explain_diff: () => Promise.reject(notImplemented('explain_diff')),
  accept_changes: () => Promise.reject(notImplemented('accept_changes')),
};

/** Build the server with tool listing and dispatch wired up. */
export function createMcpServer(config: TracepaperConfig): Server {
  const server = new Server(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name as ToolName;
    const handler = handlers[name];
    if (!handler) {
      return errorContent(`unknown tool \`${String(request.params.name)}\``);
    }
    try {
      const result = await handler((request.params.arguments ?? {}) as Record<string, unknown>, config);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      log.warn(`mcp: tool ${name} failed:`, messageOf(err));
      return errorContent(messageOf(err));
    }
  });

  return server;
}

/** Connect the server to stdio. Resolves when the transport is closed. */
export async function startMcpServer(config: TracepaperConfig): Promise<void> {
  const server = createMcpServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info('tracepaper mcp: listening on stdio');
}

function errorContent(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }, null, 2) }],
  };
}

function notImplemented(name: string): Error {
  return new Error(`mcp tool \`${name}\` is not implemented yet (see task T7)`);
}
