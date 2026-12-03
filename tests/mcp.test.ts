/**
 * `tracepaper mcp` stdio server — the agent self-verification loop. [T7]
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildSheet, writeSheet } from '../src/sheet.js';
import { defaultConfig } from '../src/config.js';
import { createTempProject, type TempProject } from './helpers/tmp.js';
import { jsonHandler, startOrigin, type Origin } from './helpers/origin.js';

const CLI_PATH = path.resolve(__dirname, '../src/cli.ts');
const TSX_BIN = path.resolve(__dirname, '../node_modules/tsx/dist/cli.mjs');

interface McpSession {
  child: ChildProcessWithoutNullStreams;
  stdoutLines: string[];
  stderrChunks: string[];
  request(method: string, params?: unknown, id?: number): Promise<any>;
  close(): Promise<void>;
}

function startSession(cwd: string): McpSession {
  const child = spawn(process.execPath, [TSX_BIN, CLI_PATH, 'mcp'], { cwd });

  const stdoutLines: string[] = [];
  const stderrChunks: string[] = [];
  let buffer = '';
  const pending = new Map<number, (value: any) => void>();

  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.length === 0) continue;
      stdoutLines.push(line);
      const message = JSON.parse(line);
      if (typeof message.id === 'number' && pending.has(message.id)) {
        pending.get(message.id)!(message);
        pending.delete(message.id);
      }
    }
  });

  child.stderr.on('data', (chunk: Buffer) => {
    stderrChunks.push(chunk.toString('utf8'));
  });

  function request(method: string, params?: unknown, id = Date.now() + Math.random()): Promise<any> {
    const numericId = Math.floor(id);
    return new Promise((resolve) => {
      pending.set(numericId, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: numericId, method, params })}\n`);
    });
  }

  return {
    child,
    stdoutLines,
    stderrChunks,
    request,
    close() {
      return new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.stdin.end();
        child.kill();
      });
    },
  };
}

describe('tracepaper mcp', () => {
  let origin: Origin | undefined;
  let project: TempProject | undefined;
  let session: McpSession | undefined;

  afterEach(async () => {
    if (session) await session.close();
    if (origin) await origin.close();
    if (project) project.cleanup();
    session = undefined;
    origin = undefined;
    project = undefined;
  });

  it('serves tools/list with exactly the five tool names and exposes a drift finding via check_all', async () => {
    project = createTempProject();
    const config = defaultConfig();

    origin = await startOrigin(jsonHandler(200, { user: { name: 'ada' } }));
    config.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { user: { name: 'ada' } },
        bodyEncoding: 'json',
      },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);
    project.writeConfig({ version: 1, target: origin.url });

    // Flip the live target so check_all observes drift.
    await origin.close();
    origin = await startOrigin(jsonHandler(200, { user: { name: 'grace' } }));
    project.writeConfig({ version: 1, target: origin.url });

    session = startSession(project.root);

    const init = await session.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '0.0.0' },
    }, 1);
    expect(init.result.serverInfo.name).toBe('tracepaper');

    const toolsList = await session.request('tools/list', {}, 2);
    const names = toolsList.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([
      'accept_changes',
      'check_all',
      'check_sheet',
      'explain_diff',
      'list_sheets',
    ]);

    const checkAll = await session.request('tools/call', { name: 'check_all', arguments: {} }, 3);
    expect(checkAll.result.isError).toBeFalsy();
    const payload = JSON.parse(checkAll.result.content[0].text);
    expect(payload.ok).toBe(false);
    expect(payload.summary).toEqual({ passed: 0, drifted: 1, errored: 0 });
    const finding = payload.sheets[0].findings.find((f: { path: string }) => f.path === '$.user.name');
    expect(finding).toBeDefined();
    expect(finding.expected).toBe('ada');
    expect(finding.actual).toBe('grace');

    // A handler forced to throw returns isError true and the server stays alive.
    const badCall = await session.request('tools/call', { name: 'check_sheet', arguments: { id: 'does-not-exist' } }, 4);
    expect(badCall.result.isError).toBe(true);

    const stillAlive = await session.request('tools/list', {}, 5);
    expect(stillAlive.result.tools).toHaveLength(5);

    // Every line written to stdout must parse as a JSON-RPC frame.
    for (const line of session.stdoutLines) {
      const parsed = JSON.parse(line);
      expect(parsed.jsonrpc).toBe('2.0');
    }

    // Human log output must have gone to stderr, not stdout.
    expect(session.stderrChunks.join('')).toContain('listening on stdio');

    const explained = await session.request(
      'tools/call',
      { name: 'explain_diff', arguments: { id: sheet.id } },
      6,
    );
    const explanation = JSON.parse(explained.result.content[0].text);
    expect(explanation.changedPaths).toContain('$.user.name');

    const listed = await session.request('tools/call', { name: 'list_sheets', arguments: {} }, 7);
    const sheets = JSON.parse(listed.result.content[0].text);
    expect(sheets).toEqual([
      { id: sheet.id, method: 'GET', path: '/user', status: 200, acceptedAt: undefined },
    ]);

    const accepted = await session.request(
      'tools/call',
      { name: 'accept_changes', arguments: { all: true } },
      8,
    );
    const acceptResult = JSON.parse(accepted.result.content[0].text);
    expect(acceptResult.accepted).toHaveLength(1);
    expect(acceptResult.accepted[0].id).toBe(sheet.id);
  }, 20_000);

  it('accept_changes requires explicit intent: empty args or ids throws, all: true succeeds', async () => {
    project = createTempProject();
    const config = defaultConfig();

    origin = await startOrigin(jsonHandler(200, { user: { name: 'alice' } }));
    config.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { user: { name: 'alice' } },
        bodyEncoding: 'json',
      },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);
    project.writeConfig({ version: 1, target: origin.url });

    // Flip the live target so check_all observes drift.
    await origin.close();
    origin = await startOrigin(jsonHandler(200, { user: { name: 'bob' } }));
    project.writeConfig({ version: 1, target: origin.url });

    session = startSession(project.root);

    const init = await session.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '0.0.0' },
    }, 1);
    expect(init.result.serverInfo.name).toBe('tracepaper');

    // Run check_all to populate last-run
    await session.request('tools/call', { name: 'check_all', arguments: {} }, 2);

    // accept_changes with no arguments should throw
    const emptyCall = await session.request(
      'tools/call',
      { name: 'accept_changes', arguments: {} },
      3,
    );
    expect(emptyCall.result.isError).toBe(true);
    const emptyError = JSON.parse(emptyCall.result.content[0].text);
    expect(emptyError.error).toContain('pass `ids` with specific sheet ids or `all: true`');

    // accept_changes with empty ids array should throw
    const emptyIdsCall = await session.request(
      'tools/call',
      { name: 'accept_changes', arguments: { ids: [] } },
      4,
    );
    expect(emptyIdsCall.result.isError).toBe(true);
    const emptyIdsError = JSON.parse(emptyIdsCall.result.content[0].text);
    expect(emptyIdsError.error).toContain('pass `ids` with specific sheet ids or `all: true`');

    // accept_changes with all: true should succeed
    const allCall = await session.request(
      'tools/call',
      { name: 'accept_changes', arguments: { all: true } },
      5,
    );
    expect(allCall.result.isError).toBeFalsy();
    const allResult = JSON.parse(allCall.result.content[0].text);
    expect(allResult.accepted).toHaveLength(1);
    expect(allResult.accepted[0].id).toBe(sheet.id);
  }, 20_000);
});
