/**
 * Tracing sheet format + deterministic store. [T1]
 *
 * A tracing sheet is the frozen truth about one request/response pair. It is
 * plain JSON on disk with sorted keys, LF endings and a 2-space indent so it
 * reviews like source code in a pull request and diffs cleanly on every OS.
 */

import type { TracepaperConfig } from './config.js';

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

/**
 * Serialize a sheet to its one true on-disk form: recursively sorted object
 * keys, lowercased header names, query params sorted by key then value,
 * 2-space indent, LF only, exactly one trailing newline.
 *
 * Identical input must produce byte-identical output on Windows and POSIX.
 */
export function canonicalize(_sheet: TracingSheet): string {
  throw notImplemented('canonicalize');
}

/** Recursively sort object keys of an arbitrary JSON value. */
export function sortKeysDeep<T>(_value: T): T {
  throw notImplemented('sortKeysDeep');
}

/** First 8 hex chars of sha256 over `method + path + canonical query + sha256(body)`. */
export function sheetId(
  _request: Pick<SheetRequest, 'method' | 'path' | 'query' | 'body'>,
): string {
  throw notImplemented('sheetId');
}

/** `<method-lowercase>__<slug>__<id>.json`, Windows-safe, slug capped at 60 chars. */
export function sheetFilename(_sheet: Pick<TracingSheet, 'id' | 'request'>): string {
  throw notImplemented('sheetFilename');
}

/** Classify a raw body by content-type into the sheet body + bodyEncoding pair. */
export function classifyBody(
  _raw: Buffer | null,
  _contentType: string | undefined,
): { body: SheetBody; bodyEncoding: BodyEncoding } {
  throw notImplemented('classifyBody');
}

/** Turn a sheet body back into the bytes to send on the wire. */
export function encodeBody(_body: SheetBody, _bodyEncoding: BodyEncoding): Buffer | null {
  throw notImplemented('encodeBody');
}

/**
 * Read every sheet in `dir`, sorted by id. A single malformed file is skipped
 * with a warning to stderr rather than failing the whole run.
 */
export function readAllSheets(_dir: string): TracingSheet[] {
  throw notImplemented('readAllSheets');
}

/** Read one sheet by id, or undefined when no sheet file carries that id. */
export function readSheet(_dir: string, _id: string): TracingSheet | undefined {
  throw notImplemented('readSheet');
}

/** Write a sheet canonically, creating `dir` as needed. Returns the file path. */
export function writeSheet(_dir: string, _sheet: TracingSheet): string {
  throw notImplemented('writeSheet');
}

/** Build a sheet from a captured pair, scrubbing before anything reaches disk. */
export function buildSheet(_input: {
  request: SheetRequest;
  response: SheetResponse;
  targetOrigin: string;
  recordedAt?: string;
  config: TracepaperConfig;
}): TracingSheet {
  throw notImplemented('buildSheet');
}

function notImplemented(name: string): Error {
  return new Error(`sheet.${name}() is not implemented yet (see task T1)`);
}
