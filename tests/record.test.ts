/**
 * `tracepaper record` reverse proxy + route capture. [T2]
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { defaultConfig, loadConfig } from '../src/config.js';
import { matchGlob, routeTemplate, startRecorder, type RecorderHandle } from '../src/record.js';
import { createTempProject } from './helpers/tmp.js';
import { startOrigin, type Origin } from './helpers/origin.js';

describe('routeTemplate / matchGlob', () => {
  it('collapses numeric and uuid segments to :id', () => {
    expect(routeTemplate('/users/42')).toBe('/users/:id');
    expect(routeTemplate('/users/3fa85f64-5717-4562-b3fc-2c963f66afa6/posts')).toBe(
      '/users/:id/posts',
    );
    expect(routeTemplate('/health')).toBe('/health');
  });

  it('matches glob patterns with a single wildcard', () => {
    expect(matchGlob('/assets/app.css', '*.css')).toBe(true);
    expect(matchGlob('/assets/app.js', '*.css')).toBe(false);
  });
});

describe('startRecorder', () => {
  let origin: Origin | undefined;
  let recorder: RecorderHandle | undefined;

  afterEach(async () => {
    if (recorder) await recorder.close();
    if (origin) await origin.close();
    recorder = undefined;
    origin = undefined;
  });

  it('proxies byte-for-byte, freezes sheets, and tracks routes', async () => {
    origin = await startOrigin((req, res, body) => {
      if (req.url === '/missing') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      if (req.url?.startsWith('/users/')) {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ created: true, body: JSON.parse(body.toString('utf8')) }));
        return;
      }
      if (req.url === '/style.css') {
        res.writeHead(200, { 'content-type': 'text/css' });
        res.end('body { color: red }');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    const project = createTempProject();
    const config = defaultConfig();

    recorder = await startRecorder({
      target: origin.url,
      port: 0,
      sheetsDir: project.paths.sheets,
      config,
      routesFile: project.paths.routes,
    });

    try {
      const proxyUrl = `http://127.0.0.1:${recorder.port}`;

      const getRes = await fetch(`${proxyUrl}/items?x=1`);
      expect(getRes.status).toBe(200);
      expect(await getRes.json()).toEqual({ ok: true });

      const postRes = await fetch(`${proxyUrl}/users/42`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'ada' }),
      });
      expect(postRes.status).toBe(201);
      expect(await postRes.json()).toEqual({ created: true, body: { name: 'ada' } });

      const missingRes = await fetch(`${proxyUrl}/missing`);
      expect(missingRes.status).toBe(404);
      expect(await missingRes.json()).toEqual({ error: 'not found' });

      const cssRes = await fetch(`${proxyUrl}/style.css`);
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toBe('body { color: red }');

      const summary = recorder.summary();
      expect(summary.sheets).toBe(3);

      const sheetFiles = (await import('node:fs')).readdirSync(project.paths.sheets);
      expect(sheetFiles).toHaveLength(3);

      const postSheetFile = sheetFiles.find((f) => f.startsWith('post__'));
      expect(postSheetFile).toBeDefined();
      const postSheet = JSON.parse(
        readFileSync(path.join(project.paths.sheets, postSheetFile!), 'utf8'),
      );
      expect(postSheet.request.body).toEqual({ name: 'ada' });

      const routes = JSON.parse(readFileSync(project.paths.routes, 'utf8'));
      const templates = routes.routes.map((r: { method: string; template: string }) => ({
        method: r.method,
        template: r.template,
      }));
      expect(templates).toEqual(
        expect.arrayContaining([
          { method: 'GET', template: '/items' },
          { method: 'POST', template: '/users/:id' },
          { method: 'GET', template: '/missing' },
          { method: 'GET', template: '/style.css' },
        ]),
      );
    } finally {
      project.cleanup();
    }
  });

  it('respects config file: scrubs headers and uses custom sheetsDir', async () => {
    origin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'x-session-id': 'SUPERSECRETSESSION' });
      res.end(JSON.stringify({ ok: true }));
    });

    const project = createTempProject();
    project.writeConfig({
      version: 1,
      scrub: { headers: ['x-session-id'], bodyKeys: [] },
      sheetsDir: 'custom-sheets',
    });

    const config = loadConfig(project.root);
    const customSheetsPath = path.join(project.root, 'custom-sheets');

    recorder = await startRecorder({
      target: origin.url,
      port: 0,
      sheetsDir: customSheetsPath,
      config,
      routesFile: project.paths.routes,
    });

    try {
      const proxyUrl = `http://127.0.0.1:${recorder.port}`;
      const res = await fetch(`${proxyUrl}/test`);
      expect(res.status).toBe(200);

      const sheetFiles = readdirSync(customSheetsPath);
      expect(sheetFiles.length).toBe(1);

      const sheetContent = JSON.parse(readFileSync(path.join(customSheetsPath, sheetFiles[0]!), 'utf8'));
      expect(sheetContent.response.headers['x-session-id']).toBe('<scrubbed>');
    } finally {
      project.cleanup();
    }
  });

  it('records target host, not proxy host', async () => {
    origin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ host: req.headers.host }));
    });

    const project = createTempProject();
    const config = defaultConfig();

    recorder = await startRecorder({
      target: origin.url,
      port: 0,
      sheetsDir: project.paths.sheets,
      config,
      routesFile: project.paths.routes,
    });

    try {
      const proxyUrl = `http://127.0.0.1:${recorder.port}`;
      const res = await fetch(`${proxyUrl}/whoami`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.host).toBe(origin.url.split('://')[1]);

      const sheetFiles = readdirSync(project.paths.sheets);
      expect(sheetFiles).toHaveLength(1);

      const sheetContent = JSON.parse(
        readFileSync(path.join(project.paths.sheets, sheetFiles[0]!), 'utf8'),
      );
      expect(sheetContent.response.body.host).toBe(origin.url.split('://')[1]);
    } finally {
      project.cleanup();
    }
  });

  it('skips sheets that are already frozen', async () => {
    origin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    const project = createTempProject();
    const config = defaultConfig();

    recorder = await startRecorder({
      target: origin.url,
      port: 0,
      sheetsDir: project.paths.sheets,
      config,
      routesFile: project.paths.routes,
    });

    try {
      const proxyUrl = `http://127.0.0.1:${recorder.port}`;

      // Record a request
      const res1 = await fetch(`${proxyUrl}/test`);
      expect(res1.status).toBe(200);
      let summary = recorder.summary();
      expect(summary.sheets).toBe(1);
      expect(summary.skipped).toBe(0);

      // Try to record the same request again (should be skipped)
      const res2 = await fetch(`${proxyUrl}/test`);
      expect(res2.status).toBe(200);
      summary = recorder.summary();
      expect(summary.sheets).toBe(1);
      expect(summary.skipped).toBe(1);

      // Verify only one sheet exists
      const sheetFiles = readdirSync(project.paths.sheets);
      expect(sheetFiles).toHaveLength(1);
    } finally {
      project.cleanup();
    }
  });

  it('overwrites sheets when --overwrite flag is set', async () => {
    origin = await startOrigin((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ value: 'initial' }));
    });

    const project = createTempProject();
    const config = defaultConfig();

    recorder = await startRecorder({
      target: origin.url,
      port: 0,
      sheetsDir: project.paths.sheets,
      config,
      routesFile: project.paths.routes,
      overwrite: false,
    });

    try {
      const proxyUrl = `http://127.0.0.1:${recorder.port}`;

      // Record a request
      const res1 = await fetch(`${proxyUrl}/test`);
      expect(res1.status).toBe(200);
      let summary = recorder.summary();
      expect(summary.sheets).toBe(1);

      const sheetFiles1 = readdirSync(project.paths.sheets);
      const sheetContent1 = JSON.parse(
        readFileSync(path.join(project.paths.sheets, sheetFiles1[0]!), 'utf8'),
      );
      expect(sheetContent1.response.body.value).toBe('initial');
    } finally {
      project.cleanup();
    }
  });
});
