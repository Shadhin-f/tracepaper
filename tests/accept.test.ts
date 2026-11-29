/**
 * `tracepaper accept` — baseline ratchet. [T6]
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { acceptSheets, acceptableIds, isStale } from '../src/accept.js';
import { runAcceptCommand } from '../src/commands/accept.js';
import { defaultConfig } from '../src/config.js';
import { runCheck } from '../src/check.js';
import { EXIT_OK, EXIT_OPERATIONAL } from '../src/errors.js';
import { buildSheet, canonicalize, readSheet, sheetFilename, writeSheet } from '../src/sheet.js';
import { createTempProject, type TempProject } from './helpers/tmp.js';
import { jsonHandler, startOrigin, type Origin } from './helpers/origin.js';

async function setupDrift(name: Record<string, unknown>) {
  const project = createTempProject();
  const config = defaultConfig();

  const baselineOrigin = await startOrigin(jsonHandler(200, { user: { name: 'ada' } }));
  config.target = baselineOrigin.url;
  const sheet = buildSheet({
    request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: { user: { name: 'ada' } }, bodyEncoding: 'json' },
    targetOrigin: baselineOrigin.url,
    config,
  });
  writeSheet(project.paths.sheets, sheet);
  await baselineOrigin.close();

  const origin = await startOrigin(jsonHandler(200, { user: name }));
  config.target = origin.url;

  return { project, config, origin, sheet };
}

describe('acceptSheets', () => {
  let origin: Origin | undefined;
  let project: TempProject | undefined;

  afterEach(async () => {
    if (origin) await origin.close();
    if (project) project.cleanup();
    origin = undefined;
    project = undefined;
  });

  it('rewrites the baseline, keeps the same filename and id, and a subsequent check passes', async () => {
    const setup = await setupDrift({ name: 'grace' });
    project = setup.project;
    origin = setup.origin;
    const config = setup.config;

    const beforePath = `${project.paths.sheets}/${sheetFilename(setup.sheet)}`;
    const outcome = await runCheck(config, { root: project.root });
    expect(outcome.summary.drifted).toBe(1);

    const result = await acceptSheets([], config, { lastRun: outcome.lastRun, root: project.root });
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]!.id).toBe(setup.sheet.id);

    const rewritten = readSheet(project.paths.sheets, setup.sheet.id);
    expect(rewritten).toBeDefined();
    expect(rewritten!.id).toBe(setup.sheet.id);
    expect(rewritten!.response.body).toEqual({ user: { name: 'grace' } });
    expect(rewritten!.meta.acceptedAt).toBeTruthy();
    expect(`${project.paths.sheets}/${sheetFilename(rewritten!)}`).toBe(beforePath);

    const recheck = await runCheck(config, { root: project.root });
    expect(recheck.ok).toBe(true);
  });

  it('never accepts a sheet whose response contains newly observed secrets without scrubbing', async () => {
    const project2 = createTempProject();
    const config = defaultConfig();

    const baselineOrigin = await startOrigin(
      jsonHandler(200, { token: '<scrubbed>', name: 'ada' }),
    );
    config.target = baselineOrigin.url;
    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { token: 'old-secret', name: 'ada' },
        bodyEncoding: 'json',
      },
      targetOrigin: baselineOrigin.url,
      config,
    });
    writeSheet(project2.paths.sheets, sheet);
    await baselineOrigin.close();

    const liveOrigin = await startOrigin(
      jsonHandler(200, { token: 'brand-new-secret', name: 'grace' }),
    );
    config.target = liveOrigin.url;

    try {
      const outcome = await runCheck(config, { root: project2.root });
      expect(outcome.summary.drifted).toBe(1);

      const result = await acceptSheets([], config, { lastRun: outcome.lastRun, root: project2.root });
      expect(result.accepted).toHaveLength(1);

      const rewritten = readSheet(project2.paths.sheets, sheet.id);
      expect(rewritten!.response.body).toEqual({ token: '<scrubbed>', name: 'grace' });
    } finally {
      await liveOrigin.close();
      project2.cleanup();
    }
  });
});

describe('acceptableIds / isStale', () => {
  it('reports only sheets that drifted without erroring', () => {
    const lastRun = {
      version: 1 as const,
      startedAt: new Date().toISOString(),
      target: 'http://x',
      results: [
        { id: 'a', method: 'GET', path: '/a', ok: true, findings: [], truncated: false },
        { id: 'b', method: 'GET', path: '/b', ok: false, findings: [], truncated: false },
        { id: 'c', method: 'GET', path: '/c', ok: false, error: 'boom', findings: [], truncated: false },
      ],
    };
    expect(acceptableIds(lastRun)).toEqual(['b']);
  });

  it('flags a run older than maxAgeMs as stale', () => {
    const lastRun = {
      version: 1 as const,
      startedAt: new Date(Date.now() - 10_000).toISOString(),
      target: 'http://x',
      results: [],
    };
    expect(isStale(lastRun, 1_000)).toBe(true);
    expect(isStale(lastRun, 60_000)).toBe(false);
  });
});

describe('runAcceptCommand', () => {
  let origin: Origin | undefined;
  let project: TempProject | undefined;
  const originalCwd = process.cwd();
  let originalIsTTY: boolean | undefined;

  afterEach(async () => {
    process.chdir(originalCwd);
    if (process.stdin.isTTY !== undefined || originalIsTTY !== undefined) {
      (process.stdin as unknown as { isTTY?: boolean }).isTTY = originalIsTTY;
    }
    if (origin) await origin.close();
    if (project) project.cleanup();
    origin = undefined;
    project = undefined;
  });

  it('with --yes rewrites the baseline and exits 0', async () => {
    const setup = await setupDrift({ name: 'grace' });
    project = setup.project;
    origin = setup.origin;
    project.writeConfig(setup.config);
    process.chdir(project.root);

    const code = await runAcceptCommand({ sheet: [], yes: true });
    expect(code).toBe(EXIT_OK);

    const rewritten = readSheet(project.paths.sheets, setup.sheet.id);
    expect(rewritten!.response.body).toEqual({ user: { name: 'grace' } });
  });

  it('without a TTY and without --yes exits 2 and leaves the sheet byte-identical', async () => {
    const setup = await setupDrift({ name: 'grace' });
    project = setup.project;
    origin = setup.origin;
    project.writeConfig(setup.config);
    process.chdir(project.root);

    originalIsTTY = (process.stdin as unknown as { isTTY?: boolean }).isTTY;
    (process.stdin as unknown as { isTTY?: boolean }).isTTY = false;

    const before = readFileSync(`${project.paths.sheets}/${sheetFilename(setup.sheet)}`, 'utf8');

    const code = await runAcceptCommand({ sheet: [], yes: false });
    expect(code).toBe(EXIT_OPERATIONAL);

    const after = readFileSync(`${project.paths.sheets}/${sheetFilename(setup.sheet)}`, 'utf8');
    expect(after).toBe(before);
    expect(before).toBe(canonicalize(setup.sheet));
  });

  it('--sheet <id> updates only the named sheet when two sheets drifted', async () => {
    project = createTempProject();
    const config = defaultConfig();

    const baselineOrigin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/a') res.end(JSON.stringify({ v: 'a-old' }));
      else res.end(JSON.stringify({ v: 'b-old' }));
    });
    config.target = baselineOrigin.url;

    const sheetA = buildSheet({
      request: { method: 'GET', path: '/a', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { v: 'a-old' }, bodyEncoding: 'json' },
      targetOrigin: baselineOrigin.url,
      config,
    });
    const sheetB = buildSheet({
      request: { method: 'GET', path: '/b', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { v: 'b-old' }, bodyEncoding: 'json' },
      targetOrigin: baselineOrigin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheetA);
    writeSheet(project.paths.sheets, sheetB);
    await baselineOrigin.close();

    origin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/a') res.end(JSON.stringify({ v: 'a-new' }));
      else res.end(JSON.stringify({ v: 'b-new' }));
    });
    config.target = origin.url;
    project.writeConfig(config);
    process.chdir(project.root);

    const code = await runAcceptCommand({ sheet: [sheetA.id], yes: true });
    expect(code).toBe(EXIT_OK);

    const rewrittenA = readSheet(project.paths.sheets, sheetA.id);
    const rewrittenB = readSheet(project.paths.sheets, sheetB.id);
    expect(rewrittenA!.response.body).toEqual({ v: 'a-new' });
    expect(rewrittenB!.response.body).toEqual({ v: 'b-old' });
  });

  it('exits 0 with "nothing to accept" when there is no drift', async () => {
    project = createTempProject();
    const config = defaultConfig();

    origin = await startOrigin(jsonHandler(200, { user: { name: 'ada' } }));
    config.target = origin.url;
    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { user: { name: 'ada' } }, bodyEncoding: 'json' },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);
    project.writeConfig(config);
    process.chdir(project.root);

    const code = await runAcceptCommand({ sheet: [], yes: true });
    expect(code).toBe(EXIT_OK);
  });
});
