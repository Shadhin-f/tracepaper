/**
 * `tracepaper report` — HTML drift + coverage report. [T8]
 */

import { existsSync, readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { defaultConfig } from '../src/config.js';
import type { LastRun } from '../src/check.js';
import { runReportCommand } from '../src/commands/report.js';
import { EXIT_OK } from '../src/errors.js';
import { generateReport } from '../src/report.js';
import type { RoutesFile } from '../src/record.js';
import { buildSheet, writeSheet } from '../src/sheet.js';
import { createTempProject, type TempProject } from './helpers/tmp.js';
import { jsonHandler, startOrigin, type Origin } from './helpers/origin.js';

describe('generateReport', () => {
  it('renders passing, drifting and errored sheets plus a coverage gap, with recorded bodies escaped', () => {
    const config = defaultConfig();

    const lastRun: LastRun = {
      version: 1,
      startedAt: new Date().toISOString(),
      target: 'http://localhost:3000',
      results: [
        { id: 'pass1', method: 'GET', path: '/ok', ok: true, findings: [], truncated: false },
        {
          id: 'drift1',
          method: 'GET',
          path: '/user',
          ok: false,
          findings: [
            {
              area: 'body',
              path: "$.user.name",
              kind: 'changed',
              expected: '<script>alert(1)</script>',
              actual: 'grace',
            },
          ],
          truncated: false,
        },
        {
          id: 'err1',
          method: 'GET',
          path: '/down',
          ok: false,
          error: 'connect ECONNREFUSED',
          findings: [],
          truncated: false,
        },
      ],
    };

    const routes: RoutesFile = {
      version: 1,
      routes: [
        {
          method: 'GET',
          template: '/orphan/:id',
          hits: 3,
          lastSeen: new Date().toISOString(),
          sheetIds: [],
        },
      ],
    };

    const html = generateReport(lastRun, routes, config);

    expect(html).toContain('$.user.name');
    expect(html).toContain('/orphan/:id');
    expect(html).toContain('status-passed');
    expect(html).toContain('status-drifted');
    expect(html).toContain('status-errored');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('runReportCommand', () => {
  let origin: Origin | undefined;
  let project: TempProject | undefined;
  const originalCwd = process.cwd();

  afterEach(async () => {
    process.chdir(originalCwd);
    if (origin) await origin.close();
    if (project) project.cleanup();
    origin = undefined;
    project = undefined;
  });

  it('writes .tracepaper/report.html and exits 0 despite drift', async () => {
    project = createTempProject();
    const config = defaultConfig();

    origin = await startOrigin(jsonHandler(200, { user: { name: 'grace' } }));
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
    project.writeConfig(config);
    process.chdir(project.root);

    const code = await runReportCommand({});
    expect(code).toBe(EXIT_OK);
    expect(existsSync(project.paths.report)).toBe(true);

    const html = readFileSync(project.paths.report, 'utf8');
    expect(html).toContain('status-drifted');
  });
});
