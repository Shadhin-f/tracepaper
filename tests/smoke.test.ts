/**
 * Base smoke check: the scaffold wires up, the CLI surface is complete, the
 * defaults match the documented schema, and the core never writes to stdout.
 */

import { describe, expect, it } from 'vitest';

import { buildProgram, VERSION } from '../src/cli.js';
import {
  DEFAULT_COMPARE_HEADERS,
  DEFAULT_PORT,
  DEFAULT_TIMEOUT_MS,
  defaultConfig,
} from '../src/config.js';
import { EXIT_DRIFT, EXIT_OK, EXIT_OPERATIONAL, TracepaperError } from '../src/errors.js';
import * as log from '../src/log.js';
import { resolvePaths } from '../src/paths.js';
import { handlers, TOOLS } from '../src/mcp.js';
import { createTempProject } from './helpers/tmp.js';
import { startOrigin } from './helpers/origin.js';

describe('cli surface', () => {
  const program = buildProgram();
  const names = program.commands.map((c) => c.name()).sort();

  it('registers every MVP subcommand', () => {
    expect(names).toEqual(['accept', 'check', 'mcp', 'record', 'report']);
  });

  it('requires --target on record', () => {
    const record = program.commands.find((c) => c.name() === 'record')!;
    const target = record.options.find((o) => o.long === '--target')!;
    expect(target.required).toBe(true);
  });

  it('renders help without exiting the process', () => {
    expect(program.helpInformation()).toContain('tracepaper');
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('exit codes', () => {
  it('follows the 0 / 1 / 2 contract', () => {
    expect([EXIT_OK, EXIT_DRIFT, EXIT_OPERATIONAL]).toEqual([0, 1, 2]);
  });

  it('defaults a TracepaperError to the operational code', () => {
    expect(new TracepaperError('boom').exitCode).toBe(EXIT_OPERATIONAL);
  });
});

describe('config defaults', () => {
  const config = defaultConfig();

  it('matches the documented schema', () => {
    expect(config.version).toBe(1);
    expect(config.port).toBe(DEFAULT_PORT);
    expect(config.headers.compare).toEqual([...DEFAULT_COMPARE_HEADERS]);
    expect(config.normalize).toEqual({ timestamps: true, uuids: true, hostPort: true });
    expect(config.replay.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
    expect(config.ignore).toEqual([]);
    expect(config.record.skipPaths).toContain('*.css');
  });
});

describe('state layout', () => {
  it('keeps everything under .tracepaper/', () => {
    const paths = resolvePaths('/project');
    expect(paths.sheets.endsWith('sheets')).toBe(true);
    expect(paths.routes.endsWith('routes.json')).toBe(true);
    expect(paths.lastRun.endsWith('last-run.json')).toBe(true);
  });

  it('creates the sheets directory for a fresh project', () => {
    const project = createTempProject();
    try {
      expect(resolvePaths(project.root).sheets).toBe(project.paths.sheets);
    } finally {
      project.cleanup();
    }
  });
});

describe('logging', () => {
  it('writes to stderr only, so stdout stays JSON-RPC clean', () => {
    const stderr: string[] = [];
    const stdout: string[] = [];
    const origErr = process.stderr.write.bind(process.stderr);
    const origOut = process.stdout.write.bind(process.stdout);

    process.stderr.write = ((chunk: string) => {
      stderr.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    process.stdout.write = ((chunk: string) => {
      stdout.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;

    try {
      log.info('hello');
      log.warn('careful');
      log.error('broken');
    } finally {
      process.stderr.write = origErr;
      process.stdout.write = origOut;
    }

    expect(stdout).toEqual([]);
    expect(stderr.join('')).toContain('hello');
  });
});

describe('mcp tool declarations', () => {
  it('exposes the five agent tools with input schemas', () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual([
      'accept_changes',
      'check_all',
      'check_sheet',
      'explain_diff',
      'list_sheets',
    ]);
    for (const tool of TOOLS) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.description).toBeTruthy();
      expect(handlers).toHaveProperty(tool.name);
    }
  });
});

describe('test helpers', () => {
  it('spins a real origin server on an ephemeral port', async () => {
    const origin = await startOrigin();
    try {
      const res = await fetch(`${origin.url}/ping?x=1`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, url: '/ping?x=1' });
      expect(origin.requests).toHaveLength(1);
    } finally {
      await origin.close();
    }
  });
});
