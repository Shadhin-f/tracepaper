import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../src/config.js';
import {
  buildSheet,
  canonicalize,
  readAllSheets,
  readSheet,
  sheetFilename,
  sheetId,
  writeSheet,
  type SheetRequest,
  type SheetResponse,
  type TracingSheet,
} from '../src/sheet.js';
import { createTempProject } from './helpers/tmp.js';

function makeSheet(overrides: Partial<TracingSheet> = {}): TracingSheet {
  const request: SheetRequest = {
    method: 'GET',
    path: '/users/1',
    query: { b: '2', a: '1' },
    headers: { 'content-type': 'application/json', accept: '*/*' },
    body: null,
    bodyEncoding: 'none',
  };
  const response: SheetResponse = {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: { b: 2, a: 1 },
    bodyEncoding: 'json',
  };
  return {
    version: 1,
    id: sheetId(request),
    request,
    response,
    meta: { recordedAt: '2024-01-01T00:00:00.000Z', targetOrigin: 'http://localhost:3000' },
    ...overrides,
  };
}

describe('canonicalize', () => {
  it('produces byte-identical output regardless of key insertion order', () => {
    const sheetA = makeSheet();
    const sheetB: TracingSheet = {
      meta: sheetA.meta,
      response: sheetA.response,
      request: sheetA.request,
      id: sheetA.id,
      version: 1,
    };
    expect(canonicalize(sheetA)).toBe(canonicalize(sheetB));
  });

  it('lowercases header names and sorts query params', () => {
    const sheet = makeSheet({
      request: { ...makeSheet().request, headers: { 'Content-Type': 'application/json' } },
    });
    const output = canonicalize(sheet);
    expect(output).toContain('"content-type"');
    expect(output).not.toContain('"Content-Type"');
    const parsed = JSON.parse(output);
    expect(Object.keys(parsed.request.query)).toEqual(['a', 'b']);
  });

  it('uses LF endings, 2-space indent, and exactly one trailing newline', () => {
    const output = canonicalize(makeSheet());
    expect(output).not.toContain('\r');
    expect(output.endsWith('\n')).toBe(true);
    expect(output.endsWith('\n\n')).toBe(false);
    expect(output).toContain('  "version"');
  });
});

describe('scrubbing happens before serialization', () => {
  it('never writes a raw credential or password to the sheet', () => {
    const config = defaultConfig();
    const sheet = buildSheet({
      request: {
        method: 'POST',
        path: '/login',
        query: {},
        headers: { authorization: 'Bearer abc123', 'content-type': 'application/json' },
        body: { password: 'hunter2', username: 'bob' },
        bodyEncoding: 'json',
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { ok: true },
        bodyEncoding: 'json',
      },
      targetOrigin: 'http://localhost:3000',
      config,
    });

    const serialized = canonicalize(sheet);
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).toContain('<scrubbed>');
  });

  it('scrubs secret-looking query param values', () => {
    const config = defaultConfig();
    const sheet = buildSheet({
      request: {
        method: 'GET',
        path: '/search',
        query: { api_key: 'SECRET123', token: 'T0K', q: 'widgets' },
        headers: {},
        body: null,
        bodyEncoding: 'none',
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { ok: true },
        bodyEncoding: 'json',
      },
      targetOrigin: 'http://localhost:3000',
      config,
    });

    expect(sheet.request.query).toEqual({
      api_key: '<scrubbed>',
      token: '<scrubbed>',
      q: 'widgets',
    });

    const serialized = canonicalize(sheet);
    expect(serialized).not.toContain('SECRET123');
    expect(serialized).not.toContain('T0K');
  });

  it('scrubs secret-looking params in an urlencoded form body', () => {
    const config = defaultConfig();
    const raw = Buffer.from('user=ada&password=hunter2', 'utf8');
    const sheet = buildSheet({
      request: {
        method: 'POST',
        path: '/login',
        query: {},
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: raw.toString('base64'),
        bodyEncoding: 'base64',
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { ok: true },
        bodyEncoding: 'json',
      },
      targetOrigin: 'http://localhost:3000',
      config,
    });

    const decoded = Buffer.from(String(sheet.request.body), 'base64').toString('utf8');
    expect(decoded).toContain('user=ada');
    expect(decoded).toContain('password=%3Cscrubbed%3E');
    expect(decoded).not.toContain('hunter2');

    const serialized = canonicalize(sheet);
    expect(serialized).not.toContain('hunter2');
  });
});

describe('writeSheet / readSheet round trip', () => {
  it('round-trips a JSON body sheet', () => {
    const project = createTempProject();
    try {
      const sheet = makeSheet();
      writeSheet(project.paths.sheets, sheet);
      const read = readSheet(project.paths.sheets, sheet.id);
      expect(read).toEqual(sheet);
    } finally {
      project.cleanup();
    }
  });

  it('round-trips a base64 body sheet', () => {
    const project = createTempProject();
    try {
      const request: SheetRequest = {
        method: 'POST',
        path: '/upload',
        query: {},
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.from('hello world').toString('base64'),
        bodyEncoding: 'base64',
      };
      const response: SheetResponse = {
        status: 201,
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.from([1, 2, 3, 4]).toString('base64'),
        bodyEncoding: 'base64',
      };
      const sheet: TracingSheet = {
        version: 1,
        id: sheetId(request),
        request,
        response,
        meta: { recordedAt: '2024-01-01T00:00:00.000Z', targetOrigin: 'http://localhost:3000' },
      };
      writeSheet(project.paths.sheets, sheet);
      const read = readSheet(project.paths.sheets, sheet.id);
      expect(read).toEqual(sheet);
    } finally {
      project.cleanup();
    }
  });
});

describe('readAllSheets', () => {
  it('skips a corrupt file without throwing and returns the rest sorted by id', () => {
    const project = createTempProject();
    try {
      const sheetA = makeSheet();
      writeSheet(project.paths.sheets, sheetA);

      const corruptPath = `${project.paths.sheets}/get__broken__zzzzzzzz.json`;
      writeFileSync(corruptPath, '{ this is not json', 'utf8');

      const all = readAllSheets(project.paths.sheets);
      expect(all).toHaveLength(1);
      expect(all[0]!.id).toBe(sheetA.id);
    } finally {
      project.cleanup();
    }
  });
});

describe('sheetFilename', () => {
  it('builds a windows-safe, lowercase, length-capped filename', () => {
    const sheet = makeSheet();
    const filename = sheetFilename(sheet);
    expect(filename).toBe(`get__users_1__${sheet.id}.json`);
    expect(filename).toMatch(/^[a-z0-9_.]+$/);
  });

  it('avoids Windows reserved device names', () => {
    const request: SheetRequest = {
      method: 'GET',
      path: '/con',
      query: {},
      headers: {},
      body: null,
      bodyEncoding: 'none',
    };
    const filename = sheetFilename({ id: 'deadbeef', request });
    expect(filename).toBe('get___con__deadbeef.json');
  });
});

describe('sheetId', () => {
  it('is stable for identical requests and differs when the body differs', () => {
    const base: SheetRequest = {
      method: 'post',
      path: '/x',
      query: { z: '1' },
      headers: {},
      body: { foo: 'bar' },
      bodyEncoding: 'json',
    };
    const idA = sheetId(base);
    const idB = sheetId({ ...base });
    expect(idA).toBe(idB);
    expect(idA).toMatch(/^[0-9a-f]{8}$/);

    const idC = sheetId({ ...base, body: { foo: 'baz' } });
    expect(idC).not.toBe(idA);
  });
});
