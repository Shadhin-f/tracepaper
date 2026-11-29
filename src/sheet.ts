/**
 * Tracing sheet format + deterministic store. [T1]
 *
 * A tracing sheet is the frozen truth about one request/response pair. It is
 * plain JSON on disk with sorted keys, LF endings and a 2-space indent so it
 * reviews like source code in a pull request and diffs cleanly on every OS.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { TracepaperConfig } from './config.js';
import { scrubBody, scrubFormBody, scrubHeaders, scrubQuery, stripHopByHop } from './scrub.js';
import * as log from './log.js';

export type BodyEncoding = 'json' | 'text' | 'base64' | 'none';

/** A parsed JSON value, a text body, a base64 string, or null when empty. */
export type SheetBody = unknown;

export interface SheetRequest {
  method: string;
  path: string;
  /** Query params as recorded, canonically sorted by key then value. */
  query: Record<string, string | string[]>;
  /** Header names lowercased; secret values replaced with `<scrubbed>`. */
  headers: Record<string, string>;
  body: SheetBody;
  bodyEncoding: BodyEncoding;
}

export interface SheetResponse {
  status: number;
  headers: Record<string, string>;
  body: SheetBody;
  bodyEncoding: BodyEncoding;
}

export interface SheetMeta {
  /** ISO-8601 instant the pair was captured by the record proxy. */
  recordedAt: string;
  /** ISO-8601 instant the baseline was last blessed by `tracepaper accept`. */
  acceptedAt?: string;
  /** Origin the pair was recorded against, e.g. `http://localhost:3000`. */
  targetOrigin: string;
}

export interface TracingSheet {
  version: 1;
  id: string;
  request: SheetRequest;
  response: SheetResponse;
  meta: SheetMeta;
}

/** The literal placeholder written in place of a secret value. */
export const SCRUBBED = '<scrubbed>';

export const SHEET_VERSION = 1 as const;

/** Windows reserved device names — never allowed to stand alone as a filename stem. */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/** Recursively sort object keys of an arbitrary JSON value. Array order is preserved. */
export function sortKeysDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeysDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return sorted as T;
  }
  return value;
}

function lowercaseHeaderKeys(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name.toLowerCase()] = value;
  }
  return out;
}

function canonicalizeQuery(
  query: Record<string, string | string[]>,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    out[key] = Array.isArray(value) ? [...value].sort() : (value as string);
  }
  return out;
}

/** `key=value&key=value`, sorted by key then value — used for id derivation only. */
function canonicalQueryString(query: Record<string, string | string[]>): string {
  const parts: string[] = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    const values = Array.isArray(value) ? [...value].sort() : [value as string];
    for (const v of values) parts.push(`${key}=${v}`);
  }
  return parts.join('&');
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Stable string form of a sheet body, used only for hashing. */
function stableBodyString(body: SheetBody): string {
  if (body === undefined || body === null) return 'null';
  if (typeof body === 'string') return body;
  return JSON.stringify(sortKeysDeep(body));
}

/**
 * Serialize a sheet to its one true on-disk form: recursively sorted object
 * keys, lowercased header names, query params sorted by key then value,
 * 2-space indent, LF only, exactly one trailing newline.
 *
 * Identical input must produce byte-identical output on Windows and POSIX.
 */
export function canonicalize(sheet: TracingSheet): string {
  const prepared = {
    version: sheet.version,
    id: sheet.id,
    request: {
      method: sheet.request.method,
      path: sheet.request.path,
      query: canonicalizeQuery(sheet.request.query),
      headers: lowercaseHeaderKeys(sheet.request.headers),
      body: sheet.request.body,
      bodyEncoding: sheet.request.bodyEncoding,
    },
    response: {
      status: sheet.response.status,
      headers: lowercaseHeaderKeys(sheet.response.headers),
      body: sheet.response.body,
      bodyEncoding: sheet.response.bodyEncoding,
    },
    meta: { ...sheet.meta },
  };
  const sorted = sortKeysDeep(prepared);
  const json = JSON.stringify(sorted, null, 2).replace(/\r\n/g, '\n');
  return `${json}\n`;
}

/** First 8 hex chars of sha256 over `method + path + canonical query + sha256(body)`. */
export function sheetId(
  request: Pick<SheetRequest, 'method' | 'path' | 'query' | 'body'>,
): string {
  const method = request.method.toUpperCase();
  const queryStr = canonicalQueryString(request.query ?? {});
  const bodyHash = sha256Hex(stableBodyString(request.body));
  const full = sha256Hex(`${method}${request.path}${queryStr}${bodyHash}`);
  return full.slice(0, 8);
}

/** `<method-lowercase>__<slug>__<id>.json`, Windows-safe, slug capped at 60 chars. */
export function sheetFilename(sheet: Pick<TracingSheet, 'id' | 'request'>): string {
  const method = sheet.request.method.toLowerCase();
  let slug = sheet.request.path
    .replace(/\//g, '_')
    .replace(/[:*?"<>|]/g, '')
    .toLowerCase();
  slug = slug.replace(/^_+/, '');
  if (slug.length === 0) slug = 'root';
  slug = slug.slice(0, 60);
  if (RESERVED_NAMES.has(slug)) slug = `_${slug}`;
  return `${method}__${slug}__${sheet.id}.json`;
}

/** Classify a raw body by content-type into the sheet body + bodyEncoding pair. */
export function classifyBody(
  raw: Buffer | null,
  contentType: string | undefined,
): { body: SheetBody; bodyEncoding: BodyEncoding } {
  if (raw === null || raw.length === 0) {
    return { body: null, bodyEncoding: 'none' };
  }
  const type = (contentType ?? '').toLowerCase();
  const isJson = type.includes('json');
  if (isJson) {
    try {
      return { body: JSON.parse(raw.toString('utf8')), bodyEncoding: 'json' };
    } catch {
      // Fall through to base64 — content-type lied about the body.
    }
  }
  if (type.startsWith('text/')) {
    return { body: raw.toString('utf8'), bodyEncoding: 'text' };
  }
  return { body: raw.toString('base64'), bodyEncoding: 'base64' };
}

/** Turn a sheet body back into the bytes to send on the wire. */
export function encodeBody(body: SheetBody, bodyEncoding: BodyEncoding): Buffer | null {
  switch (bodyEncoding) {
    case 'none':
      return null;
    case 'json':
      return Buffer.from(JSON.stringify(body), 'utf8');
    case 'text':
      return Buffer.from(String(body), 'utf8');
    case 'base64':
      return Buffer.from(String(body), 'base64');
    default:
      return null;
  }
}

/**
 * Read every sheet in `dir`, sorted by id. A single malformed file is skipped
 * with a warning to stderr rather than failing the whole run.
 */
export function readAllSheets(dir: string): TracingSheet[] {
  let entries: string[];
  try {
    entries = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }

  const sheets: TracingSheet[] = [];
  for (const entry of entries) {
    const filePath = path.join(dir, entry);
    try {
      const raw = readFileSync(filePath, 'utf8');
      const sheet = JSON.parse(raw) as TracingSheet;
      sheets.push(sheet);
    } catch (err) {
      log.warn(`skipping malformed sheet ${filePath}: ${(err as Error).message}`);
    }
  }
  return sheets.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Read one sheet by id, or undefined when no sheet file carries that id. */
export function readSheet(dir: string, id: string): TracingSheet | undefined {
  let entries: string[];
  try {
    entries = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return undefined;
  }

  const match = entries.find((f) => f.endsWith(`__${id}.json`));
  if (!match) return undefined;

  try {
    const raw = readFileSync(path.join(dir, match), 'utf8');
    return JSON.parse(raw) as TracingSheet;
  } catch (err) {
    log.warn(`failed to read sheet ${id}: ${(err as Error).message}`);
    return undefined;
  }
}

/** Write a sheet canonically, creating `dir` as needed. Returns the file path. */
export function writeSheet(dir: string, sheet: TracingSheet): string {
  mkdirSync(dir, { recursive: true });
  const filename = sheetFilename(sheet);
  const filePath = path.join(dir, filename);
  writeFileSync(filePath, canonicalize(sheet), { encoding: 'utf8' });
  return filePath;
}

/**
 * Scrub a request body, special-casing `application/x-www-form-urlencoded`
 * bodies (stored base64 by `classifyBody`) by decoding, redacting
 * secret-looking param values, and re-encoding back to base64.
 */
function scrubRequestBody(request: SheetRequest, config: TracepaperConfig): SheetBody {
  const contentType = (request.headers['content-type'] ?? '').toLowerCase();
  if (request.bodyEncoding === 'base64' && contentType.includes('application/x-www-form-urlencoded')) {
    const raw = Buffer.from(String(request.body), 'base64').toString('utf8');
    const scrubbed = scrubFormBody(raw, config);
    return Buffer.from(scrubbed, 'utf8').toString('base64');
  }
  return scrubBody(request.body, config);
}

/** Build a sheet from a captured pair, scrubbing before anything reaches disk. */
export function buildSheet(input: {
  request: SheetRequest;
  response: SheetResponse;
  targetOrigin: string;
  recordedAt?: string;
  config: TracepaperConfig;
}): TracingSheet {
  const { request, response, targetOrigin, recordedAt, config } = input;

  const id = sheetId(request);

  const requestHeaders = scrubHeaders(stripHopByHop(request.headers), config);
  const responseHeaders = scrubHeaders(stripHopByHop(response.headers), config);

  return {
    version: SHEET_VERSION,
    id,
    request: {
      ...request,
      query: scrubQuery(request.query, config),
      headers: requestHeaders,
      body: scrubRequestBody(request, config),
    },
    response: {
      ...response,
      headers: responseHeaders,
      body: scrubBody(response.body, config),
    },
    meta: {
      recordedAt: recordedAt ?? new Date().toISOString(),
      targetOrigin,
    },
  };
}
