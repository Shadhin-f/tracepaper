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

import { acceptSheets } from './accept.js';
import { runCheck, readLastRun } from './check.js';
import type { SheetResult } from './check.js';
import type { TracepaperConfig } from './config.js';
import type { Finding } from './diff.js';
import { TracepaperError, messageOf } from './errors.js';
import * as log from './log.js';
import { DATE_KEY_PATTERN, UUID_PATTERN, isDateString } from './normalize.js';
import { resolvePaths } from './paths.js';
import { readAllSheets, readSheet } from './sheet.js';
import { computeCoverage } from './report.js';
import { readRoutes } from './record.js';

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
      'Ratchet observed behavior into the baseline. Pass `ids` for specific sheets or `all: true` to accept everything that drifted. Calling this tool is itself the consent.',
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

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new TracepaperError(`\`${key}\` is required and must be a non-empty string`);
  }
  return value;
}

/** Strip the in-memory `observed` response before it leaves the process. */
function toPublicResult(result: SheetResult) {
  return {
    id: result.id,
    method: result.method,
    path: result.path,
    ok: result.ok,
    error: result.error,
    findings: result.findings,
    truncated: result.truncated,
  };
}

/** Last `.key` or `['key']` segment of a JSONPath, or undefined for `$`/array indices. */
function lastKey(jsonPath: string): string | undefined {
  const bracket = jsonPath.match(/\['([^']+)'\]$/);
  if (bracket) return bracket[1];
  const dot = jsonPath.match(/\.([A-Za-z0-9_$]+)$/);
  if (dot) return dot[1];
  return undefined;
}

/** True when a finding matched a date-ish key or a UUID/date-shaped value — likely volatility, not drift. */
function isVolatileFinding(finding: Finding): boolean {
  const key = lastKey(finding.path);
  if (key && DATE_KEY_PATTERN.test(key)) return true;
  return [finding.expected, finding.actual].some(
    (value) => typeof value === 'string' && (UUID_PATTERN.test(value) || isDateString(value)),
  );
}

function describeFinding(finding: Finding): string {
  const verb =
    finding.kind === 'added' ? 'was added' : finding.kind === 'removed' ? 'was removed' : 'changed';
  return `${finding.path} ${verb}: ${stringify(finding.expected)} -> ${stringify(finding.actual)}`;
}

function stringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * One handler per tool. Each returns a plain JSON-serializable value; the
 * transport layer wraps it in a single `text` content block.
 */
export const handlers: Record<ToolName, ToolHandler> = {
  list_sheets: async (args, config) => {
    const paths = resolvePaths(process.cwd(), config.sheetsDir);
    let sheets = readAllSheets(paths.sheets);
    const grep = args.grep;
    if (typeof grep === 'string' && grep.length > 0) {
      sheets = sheets.filter((s) => s.request.path.includes(grep));
    }
    return sheets.map((s) => ({
      id: s.id,
      method: s.request.method,
      path: s.request.path,
      status: s.response.status,
      acceptedAt: s.meta.acceptedAt,
    }));
  },

  check_all: async (args, config) => {
    const concurrency = typeof args.concurrency === 'number' ? args.concurrency : undefined;
    const grep = typeof args.grep === 'string' ? args.grep : undefined;
    const root = process.cwd();
    const outcome = await runCheck(config, { concurrency, grep, root });

    const paths = resolvePaths(root, config.sheetsDir);
    const routes = readRoutes(paths.routes);
    const coverage = computeCoverage(outcome.lastRun, routes, config, root);

    return {
      ok: outcome.ok,
      summary: outcome.summary,
      sheets: outcome.lastRun.results.map(toPublicResult),
      coverage,
    };
  },

  check_sheet: async (args, config) => {
    const id = requireString(args, 'id');
    const outcome = await runCheck(config, { sheet: id, root: process.cwd() });
    const result = outcome.lastRun.results[0];
    if (!result) throw new TracepaperError(`unknown sheet id \`${id}\``);
    return toPublicResult(result);
  },

  explain_diff: async (args, config) => {
    const id = requireString(args, 'id');
    const paths = resolvePaths(process.cwd(), config.sheetsDir);
    const lastRun = readLastRun(paths.lastRun);
    if (!lastRun) {
      throw new TracepaperError('no last-run to explain from; run `check_all` or `check_sheet` first');
    }
    const result = lastRun.results.find((r) => r.id === id);
    if (!result) {
      throw new TracepaperError(`unknown sheet id \`${id}\` in the last run`);
    }

    if (result.error) {
      return {
        id: result.id,
        method: result.method,
        path: result.path,
        explanation: `${result.method} ${result.path} failed at the transport level: ${result.error}`,
        changedPaths: [],
      };
    }
    if (result.ok) {
      return {
        id: result.id,
        method: result.method,
        path: result.path,
        explanation: `${result.method} ${result.path} has no drift against the live target.`,
        changedPaths: [],
      };
    }

    const changedPaths = result.findings.map((f) => f.path);
    const volatile = result.findings.filter((f) => f.area === 'body' && isVolatileFinding(f));
    const ignorePaths = [...new Set(volatile.map((f) => f.path))].sort();

    const lines = [
      `${result.method} ${result.path} drifted (${result.findings.length} finding(s)):`,
      ...result.findings.map((f) => `  ${describeFinding(f)}`),
    ];
    if (ignorePaths.length > 0) {
      lines.push(
        `${ignorePaths.length} finding(s) look volatility-driven (date-ish key or UUID/date-shaped value) — consider the ignore snippet below.`,
      );
    }

    return {
      id: result.id,
      method: result.method,
      path: result.path,
      explanation: lines.join('\n'),
      changedPaths,
      ignoreSnippet:
        ignorePaths.length > 0 ? `${JSON.stringify({ ignore: ignorePaths }, null, 2)}\n` : undefined,
    };
  },

  accept_changes: async (args, config) => {
    if (args.all === true) {
      return acceptSheets([], config, { root: process.cwd() });
    }
    const ids = Array.isArray(args.ids)
      ? args.ids.filter((id): id is string => typeof id === 'string')
      : [];
    if (ids.length === 0) {
      throw new TracepaperError('pass `ids` with specific sheet ids or `all: true` to accept all drifts');
    }
    return acceptSheets(ids, config, { root: process.cwd() });
  },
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
  await new Promise<void>((resolve) => {
    server.onclose = () => resolve();
  });
}

function errorContent(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }, null, 2) }],
  };
}
