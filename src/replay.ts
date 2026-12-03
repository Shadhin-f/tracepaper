/**
 * Replay one sheet against the live target. [T5]
 *
 * Returns a value shaped exactly like `sheet.response` so it can be handed
 * straight to compareSheet. Transport failures throw ReplayError; an HTTP
 * error response is a perfectly normal result.
 */

import { request as undiciRequest } from 'undici';

import type { TracepaperConfig } from './config.js';
import { ReplayError, TracepaperError } from './errors.js';
import { HOP_BY_HOP_HEADERS, isScrubbedHeader } from './scrub.js';
import { classifyBody } from './sheet.js';
import type { SheetResponse, TracingSheet } from './sheet.js';

export interface ReplayOptions {
  /** Overrides `config.target`, e.g. for a one-off staging run. */
  target?: string;
  timeoutMs?: number;
}

/** Build the query string for a sheet, sorted by key then value, same as sheet.ts. */
function queryString(query: Record<string, string | string[]>): string {
  const params: Array<[string, string]> = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    const values = Array.isArray(value) ? [...value].sort() : [value as string];
    for (const v of values) params.push([key, v]);
  }
  if (params.length === 0) return '';
  const search = new URLSearchParams();
  for (const [key, value] of params) search.append(key, value);
  return `?${search.toString()}`;
}

/** Absolute URL for a sheet against an origin, including canonical query. */
export function replayUrl(sheet: TracingSheet, target: string): string {
  const base = new URL(target);
  const path = sheet.request.path.startsWith('/') ? sheet.request.path : `/${sheet.request.path}`;
  return `${base.origin}${path}${queryString(sheet.request.query)}`;
}

/** Build the outgoing header set for a replay (scrubbed values dropped). */
export function buildReplayHeaders(
  sheet: TracingSheet,
  config: TracepaperConfig,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(sheet.request.headers)) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.includes(lower)) continue;
    if (lower === 'accept-encoding') continue;
    if (lower === 'host') continue;
    if (lower === 'content-length') continue;
    if (lower === 'content-encoding') continue;
    if (value === '<scrubbed>' || isScrubbedHeader(lower, config)) continue;
    headers[lower] = value;
  }
  for (const [name, value] of Object.entries(config.replay.headers)) {
    headers[name.toLowerCase()] = value;
  }
  return headers;
}

function classifyReplayError(err: unknown): ReplayError {
  const cause = err as { name?: string; code?: string; message?: string };
  const code = cause?.code;
  const message = cause?.message ?? String(err);

  if (cause?.name === 'AbortError' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
    return new ReplayError(`replay timed out: ${message}`, 'timeout', err);
  }
  if (code === 'ECONNREFUSED') {
    return new ReplayError(`connection refused: ${message}`, 'refused', err);
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new ReplayError(`DNS lookup failed: ${message}`, 'dns', err);
  }
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ETIMEDOUT') {
    return new ReplayError(`network error: ${message}`, 'network', err);
  }
  return new ReplayError(`replay failed: ${message}`, 'unknown', err);
}

/**
 * Issue the recorded request against the target: recorded method, path, query
 * and body; recorded headers minus scrubbed placeholders and hop-by-hop;
 * `config.replay.headers` merged on top to restore credentials.
 */
export async function replaySheet(
  sheet: TracingSheet,
  config: TracepaperConfig,
  options?: ReplayOptions,
): Promise<SheetResponse> {
  let target = options?.target ?? config.target;
  if (!target) {
    target = sheet.meta.targetOrigin;
  }
  if (!target) {
    throw new TracepaperError('no target configured: pass --target or set "target" in tracepaper.config.json');
  }

  const timeoutMs = options?.timeoutMs ?? config.replay.timeoutMs;
  let url: string;
  try {
    url = replayUrl(sheet, target);
  } catch (err) {
    throw new TracepaperError(`invalid target URL: ${(err as Error).message}`, { cause: err });
  }
  const headers = buildReplayHeaders(sheet, config);

  const requestBody =
    sheet.request.bodyEncoding === 'none' || sheet.request.body === null
      ? undefined
      : sheet.request.bodyEncoding === 'json'
        ? JSON.stringify(sheet.request.body)
        : sheet.request.bodyEncoding === 'base64'
          ? Buffer.from(String(sheet.request.body), 'base64')
          : String(sheet.request.body);

  let response;
  try {
    response = await undiciRequest(url, {
      method: sheet.request.method as never,
      headers,
      body: requestBody,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    });
  } catch (err) {
    throw classifyReplayError(err);
  }

  const chunks: Buffer[] = [];
  try {
    for await (const chunk of response.body) {
      chunks.push(chunk as Buffer);
    }
  } catch (err) {
    throw classifyReplayError(err);
  }
  const bodyBuffer = Buffer.concat(chunks);

  const responseHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.includes(lower)) continue;
    responseHeaders[lower] = Array.isArray(value) ? value.join(', ') : value;
  }

  const contentType = responseHeaders['content-type'];
  const { body, bodyEncoding } = classifyBody(bodyBuffer.length > 0 ? bodyBuffer : null, contentType);

  return {
    status: response.statusCode,
    headers: responseHeaders,
    body,
    bodyEncoding,
  };
}
