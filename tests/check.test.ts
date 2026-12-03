/**
 * `tracepaper check` replay + diff + exit codes. [T5]
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { acceptSheets } from '../src/accept.js';
import { defaultConfig } from '../src/config.js';
import { runCheck } from '../src/check.js';
import { runCheckCommand } from '../src/commands/check.js';
import { EXIT_OK, EXIT_DRIFT, EXIT_OPERATIONAL, TracepaperError } from '../src/errors.js';
import { buildSheet, writeSheet } from '../src/sheet.js';
import { createTempProject, type TempProject } from './helpers/tmp.js';
import { jsonHandler, startOrigin, type Origin } from './helpers/origin.js';

describe('runCheck', () => {
  let origin: Origin | undefined;
  let project: TempProject | undefined;

  afterEach(async () => {
    if (origin) await origin.close();
    if (project) project.cleanup();
    origin = undefined;
    project = undefined;
  });

  it('exits 0 when the live target still matches the baseline', async () => {
    origin = await startOrigin(jsonHandler(200, { user: { name: 'ada' } }));
    project = createTempProject();
    const config = defaultConfig();
    config.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { user: { name: 'ada' } }, bodyEncoding: 'json' },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    const outcome = await runCheck(config, { root: project.root });
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toEqual({ passed: 1, drifted: 0, errored: 0 });

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    expect(lastRun.results).toHaveLength(1);
    expect(lastRun.results[0].ok).toBe(true);
  });

  it('reports the exact changed JSONPath and exits with drift when the origin changes', async () => {
    project = createTempProject();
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

    origin = await startOrigin(jsonHandler(200, { user: { name: 'grace' } }));
    config.target = origin.url;

    let caught: unknown;
    let outcome;
    try {
      outcome = await runCheck(config, { root: project.root });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeUndefined();
    expect(outcome!.ok).toBe(false);
    expect(outcome!.summary).toEqual({ passed: 0, drifted: 1, errored: 0 });
    const finding = outcome!.lastRun.results[0]!.findings.find((f) => f.path === "$.user.name");
    expect(finding).toBeDefined();
    expect(finding!.expected).toBe('ada');
    expect(finding!.actual).toBe('grace');

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    const persistedFinding = lastRun.results[0].findings.find((f: { path: string }) => f.path === '$.user.name');
    expect(persistedFinding).toBeDefined();
  });

  it('exits 2 (operational) when the target refuses every connection', async () => {
    project = createTempProject();
    const config = defaultConfig();
    config.target = 'http://127.0.0.1:1';

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: {}, body: { ok: true }, bodyEncoding: 'json' },
      targetOrigin: config.target,
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    await expect(runCheck(config, { root: project.root })).rejects.toThrow(/failed/i);

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    expect(lastRun.results[0].error).toBeTruthy();
  });

  it('restores a scrubbed authorization header from config.replay.headers at replay time', async () => {
    process.env.TRACEPAPER_TEST_TOKEN = 'secret-123';
    try {
      origin = await startOrigin((req, res) => {
        if (req.headers.authorization === 'Bearer secret-123') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ authorized: true }));
          return;
        }
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ authorized: false }));
      });
      project = createTempProject();
      const config = defaultConfig();
      config.target = origin.url;
      config.replay.headers = { authorization: 'Bearer ${TRACEPAPER_TEST_TOKEN}' };
      config.replay.headers = Object.fromEntries(
        Object.entries(config.replay.headers).map(([k, v]) => [
          k,
          v.replace('${TRACEPAPER_TEST_TOKEN}', process.env.TRACEPAPER_TEST_TOKEN!),
        ]),
      );

      const sheet = buildSheet({
        request: {
          method: 'GET',
          path: '/secure',
          query: {},
          headers: { authorization: 'Bearer secret-123' },
          body: null,
          bodyEncoding: 'none',
        },
        response: { status: 200, headers: { 'content-type': 'application/json' }, body: { authorized: true }, bodyEncoding: 'json' },
        targetOrigin: origin.url,
        config,
      });
      expect(sheet.request.headers.authorization).toBe('<scrubbed>');
      writeSheet(project.paths.sheets, sheet);

      const outcome = await runCheck(config, { root: project.root });
      expect(outcome.ok).toBe(true);
    } finally {
      delete process.env.TRACEPAPER_TEST_TOKEN;
    }
  });
  it('record -> check -> accept -> check converges for a response body token field', async () => {
    project = createTempProject();
    const config = defaultConfig();

    const baselineOrigin = await startOrigin(
      jsonHandler(200, { access_token: 'abc123', name: 'ada' }),
    );
    config.target = baselineOrigin.url;
    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { access_token: 'abc123', name: 'ada' },
        bodyEncoding: 'json',
      },
      targetOrigin: baselineOrigin.url,
      config,
    });
    expect(sheet.response.body).toEqual({ access_token: '<scrubbed>', name: 'ada' });
    writeSheet(project.paths.sheets, sheet);
    await baselineOrigin.close();

    origin = await startOrigin(jsonHandler(200, { access_token: 'xyz789', name: 'grace' }));
    config.target = origin.url;

    const firstRun = await runCheck(config, { root: project.root });
    expect(firstRun.ok).toBe(false);
    expect(firstRun.summary).toEqual({ passed: 0, drifted: 1, errored: 0 });
    const tokenFinding = firstRun.lastRun.results[0]!.findings.find((f) => f.path === '$.access_token');
    expect(tokenFinding).toBeUndefined();

    const acceptResult = await acceptSheets([], config, { lastRun: firstRun.lastRun, root: project.root });
    expect(acceptResult.accepted).toHaveLength(1);

    const secondRun = await runCheck(config, { root: project.root });
    expect(secondRun.ok).toBe(true);
    expect(secondRun.summary).toEqual({ passed: 1, drifted: 0, errored: 0 });
  });

  it('scrubs credentials in last-run.json and creates .tracepaper/.gitignore', async () => {
    origin = await startOrigin((req, res) => {
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'secret-session=abc123',
      });
      res.end(JSON.stringify({ password: 'secret-pass', name: 'ada' }));
    });
    project = createTempProject();
    const config = defaultConfig();
    config.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { password: '<scrubbed>', name: 'ada' },
        bodyEncoding: 'json',
      },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    await runCheck(config, { root: project.root });

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    const observed = lastRun.results[0].observed;

    expect(observed.body.password).toBe('<scrubbed>');
    expect(observed.headers['set-cookie']).toBe('<scrubbed>');

    const gitignoreContent = readFileSync(`${project.paths.state}/.gitignore`, 'utf8');
    expect(gitignoreContent).toContain('last-run.json');
    expect(gitignoreContent).toContain('report.html');
  });

  it('replays a pretty-printed JSON POST with scrubbed credentials without content-length mismatch', async () => {
    origin = await startOrigin((req, res) => {
      if (req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ created: true }));
        return;
      }
      res.writeHead(405, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'method not allowed' }));
    });
    project = createTempProject();
    const config = defaultConfig();
    config.target = origin.url;

    const requestBody = { name: 'ada', password: 'secret-123' };
    const sheet = buildSheet({
      request: {
        method: 'POST',
        path: '/user',
        query: {},
        headers: { 'content-type': 'application/json' },
        body: { name: 'ada', password: '<scrubbed>' },
        bodyEncoding: 'json',
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { created: true },
        bodyEncoding: 'json',
      },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    const outcome = await runCheck(config, { root: project.root });
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toEqual({ passed: 1, drifted: 0, errored: 0 });

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    expect(lastRun.results[0].ok).toBe(true);
    expect(lastRun.results[0].error).toBeUndefined();
  });

  it('falls back to sheet.meta.targetOrigin when no target is configured and passes check', async () => {
    origin = await startOrigin(jsonHandler(200, { status: 'ok' }));
    project = createTempProject();
    const recordConfig = defaultConfig();
    recordConfig.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/status', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { status: 'ok' }, bodyEncoding: 'json' },
      targetOrigin: origin.url,
      config: recordConfig,
    });
    writeSheet(project.paths.sheets, sheet);

    const checkConfig = defaultConfig();
    checkConfig.target = '';

    const outcome = await runCheck(checkConfig, { root: project.root });
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toEqual({ passed: 1, drifted: 0, errored: 0 });

    const lastRun = JSON.parse(readFileSync(project.paths.lastRun, 'utf8'));
    expect(lastRun.results[0].ok).toBe(true);
  });

  it('errors when no target is available and falls back to sheet.meta.targetOrigin', async () => {
    project = createTempProject();
    const config = defaultConfig();
    config.target = '';

    const sheet = buildSheet({
      request: { method: 'GET', path: '/user', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: {}, body: { ok: true }, bodyEncoding: 'json' },
      targetOrigin: '',
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    await expect(runCheck(config, { root: project.root })).rejects.toThrow(/no target configured/);
  });

  it('handles non-numeric concurrency by using default', async () => {
    origin = await startOrigin(jsonHandler(200, { ok: true }));
    project = createTempProject();
    const config = defaultConfig();
    config.target = origin.url;

    const sheet = buildSheet({
      request: { method: 'GET', path: '/status', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: { ok: true }, bodyEncoding: 'json' },
      targetOrigin: origin.url,
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    const outcome = await runCheck(config, { root: project.root, concurrency: NaN });
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toEqual({ passed: 1, drifted: 0, errored: 0 });
  });
});

describe('exit code mapping', () => {
  it('matches the documented contract', () => {
    expect(EXIT_OK).toBe(0);
    expect(EXIT_DRIFT).toBe(1);
    expect(EXIT_OPERATIONAL).toBe(2);
  });
});

describe('check command validation', () => {
  let project: TempProject | undefined;

  afterEach(() => {
    if (project) project.cleanup();
    project = undefined;
  });

  it('rejects non-numeric concurrency with a helpful error', async () => {
    project = createTempProject();
    const config = defaultConfig();
    const sheet = buildSheet({
      request: { method: 'GET', path: '/test', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: {}, body: { ok: true }, bodyEncoding: 'json' },
      targetOrigin: 'http://localhost:3000',
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    await expect(
      runCheckCommand({
        target: 'http://localhost:3000',
        concurrency: 'abc',
      }),
    ).rejects.toThrow(/--concurrency must be a positive integer/);
  });

  it('rejects negative concurrency with a helpful error', async () => {
    project = createTempProject();
    const config = defaultConfig();
    const sheet = buildSheet({
      request: { method: 'GET', path: '/test', query: {}, headers: {}, body: null, bodyEncoding: 'none' },
      response: { status: 200, headers: {}, body: { ok: true }, bodyEncoding: 'json' },
      targetOrigin: 'http://localhost:3000',
      config,
    });
    writeSheet(project.paths.sheets, sheet);

    await expect(
      runCheckCommand({
        target: 'http://localhost:3000',
        concurrency: '-5',
      }),
    ).rejects.toThrow(/--concurrency must be a positive integer/);
  });
});
