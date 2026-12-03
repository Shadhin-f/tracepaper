/**
 * Record proxy: node:http reverse proxy + undici forwarder. [T2]
 *
 * Forwards everything to the target untouched (minus hop-by-hop headers and
 * `accept-encoding`, so responses arrive uncompressed and sheets stay
 * diffable), writes the origin response straight back, then freezes the pair.
 *
 * MVP tradeoff: ordinary request/response bodies are fully buffered in
 * memory before being forwarded/recorded — large downloads are out of scope
 * for that reason. SSE (`content-type: text/event-stream`) responses are
 * detected as soon as the origin's headers arrive and streamed straight
 * through to the client unbuffered (only the route hit is recorded, no
 * sheet). Websocket (and other `Upgrade:`) requests are tunneled directly:
 * a raw socket is opened to the origin, the original request is replayed on
 * it, and the two sockets are piped together — also unrecorded.
 */

import http, { type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net, { type AddressInfo, type Socket } from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import { request as undiciRequest } from 'undici';

import type { TracepaperConfig } from './config.js';
import { DEFAULT_SKIP_PATHS } from './config.js';
import { ensureDir } from './paths.js';
import { HOP_BY_HOP_HEADERS } from './scrub.js';
import { buildSheet, classifyBody, readSheet, writeSheet } from './sheet.js';
import * as log from './log.js';

/** One observed route template, the source of coverage/blind-spot reporting. */
export interface RouteEntry {
  method: string;
  /** Path with numeric and UUID segments collapsed to `:id`. */
  template: string;
  hits: number;
  /** ISO-8601 instant of the most recent hit. */
  lastSeen: string;
  /** Sheets frozen for this route; empty means the agent is refactoring blind. */
  sheetIds: string[];
}

export interface RoutesFile {
  version: 1;
  routes: RouteEntry[];
}

export interface RecordOptions {
  target: string;
  port: number;
  sheetsDir: string;
  /** Extra skip globs, merged with `config.record.skipPaths`. */
  skip?: string[];
  config: TracepaperConfig;
  /** Where routes.json lives. Defaults to `<sheetsDir>/../routes.json`. */
  routesFile?: string;
  /** Allow overwriting existing sheets. Defaults to false. */
  overwrite?: boolean;
}

export interface RecordSummary {
  sheets: number;
  skipped: number;
  routes: number;
}

export interface RecorderHandle {
  server: Server;
  port: number;
  /** Counters as they stand right now. */
  summary(): RecordSummary;
  /** Stop accepting, drain in-flight requests, flush state. */
  close(): Promise<RecordSummary>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_PATTERN = /^\d+$/;

/** Collapse numeric and UUID path segments to `:id`. */
export function routeTemplate(path: string): string {
  const pathname = path.split('?')[0] ?? '';
  const segments = pathname.split('/');
  const templated = segments.map((segment) => {
    if (segment.length === 0) return segment;
    if (NUMERIC_PATTERN.test(segment) || UUID_PATTERN.test(segment)) return ':id';
    return segment;
  });
  return templated.join('/');
}

/** Minimal glob matcher supporting `*` within a single pattern. */
export function matchGlob(value: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(value);
}

/** True when a path matches any skip glob (proxied, but not frozen). */
export function shouldSkip(path: string, patterns: readonly string[]): boolean {
  const pathname = path.split('?')[0] ?? '';
  return patterns.some((pattern) => matchGlob(pathname, pattern));
}

function sortRoutes(routes: RouteEntry[]): RouteEntry[] {
  return [...routes].sort((a, b) =>
    a.method === b.method ? a.template.localeCompare(b.template) : a.method.localeCompare(b.method),
  );
}

export function readRoutes(file: string): RoutesFile {
  try {
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as RoutesFile;
    if (!parsed || !Array.isArray(parsed.routes)) return { version: 1, routes: [] };
    return { version: 1, routes: parsed.routes };
  } catch {
    return { version: 1, routes: [] };
  }
}

/** Upsert a route hit, keeping the file canonically sorted. */
export function upsertRoute(
  routes: RoutesFile,
  entry: { method: string; template: string; sheetId?: string; seenAt?: string },
): RoutesFile {
  const method = entry.method.toUpperCase();
  const seenAt = entry.seenAt ?? new Date().toISOString();
  const existingIndex = routes.routes.findIndex(
    (r) => r.method === method && r.template === entry.template,
  );

  const nextRoutes = [...routes.routes];
  if (existingIndex === -1) {
    nextRoutes.push({
      method,
      template: entry.template,
      hits: 1,
      lastSeen: seenAt,
      sheetIds: entry.sheetId ? [entry.sheetId] : [],
    });
  } else {
    const existing = nextRoutes[existingIndex]!;
    const sheetIds =
      entry.sheetId && !existing.sheetIds.includes(entry.sheetId)
        ? [...existing.sheetIds, entry.sheetId].sort()
        : existing.sheetIds;
    nextRoutes[existingIndex] = {
      ...existing,
      hits: existing.hits + 1,
      lastSeen: seenAt,
      sheetIds,
    };
  }

  return { version: 1, routes: sortRoutes(nextRoutes) };
}

export function writeRoutes(file: string, routes: RoutesFile): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const sorted: RoutesFile = { version: 1, routes: sortRoutes(routes.routes) };
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function flattenHeaders(
  headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function stripForForward(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.includes(lower)) continue;
    if (lower === 'accept-encoding') continue;
    if (lower === 'host') continue;
    if (value === undefined) continue;
    out[lower] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function parseQuery(url: URL): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const values = url.searchParams.getAll(key);
    out[key] = values.length > 1 ? values : values[0]!;
  }
  return out;
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Start the reverse proxy. Resolves once it is listening. */
export function startRecorder(options: RecordOptions): Promise<RecorderHandle> {
  const targetUrl = new URL(options.target);
  const skipPatterns = [
    ...(options.config.record?.skipPaths ?? DEFAULT_SKIP_PATHS),
    ...(options.skip ?? []),
  ];
  const routesPath = options.routesFile ?? path.join(path.dirname(options.sheetsDir), 'routes.json');

  ensureDir(options.sheetsDir);

  let routesFile = readRoutes(routesPath);
  let sheetsCount = 0;
  let skippedCount = 0;
  let writeChain: Promise<void> = Promise.resolve();

  function persistRoutes(): Promise<void> {
    writeChain = writeChain.then(() => writeRoutes(routesPath, routesFile));
    return writeChain;
  }

  function recordRouteHit(method: string, pathname: string, sheetId?: string): void {
    routesFile = upsertRoute(routesFile, { method, template: routeTemplate(pathname), sheetId });
    void persistRoutes();
  }

  function handleUpgrade(req: http.IncomingMessage, clientSocket: Socket, head: Buffer): void {
    const method = req.method ?? 'GET';
    const rawPath = req.url ?? '/';
    const pathname = rawPath.split('?')[0] ?? '/';
    const isTls = targetUrl.protocol === 'https:';
    const targetPort = targetUrl.port ? Number(targetUrl.port) : isTls ? 443 : 80;

    const originSocket = isTls
      ? tls.connect({ host: targetUrl.hostname, port: targetPort, servername: targetUrl.hostname })
      : net.connect({ host: targetUrl.hostname, port: targetPort });

    originSocket.once('error', (err) => {
      log.warn(`record: upgrade tunnel to ${options.target} failed: ${err.message}`);
      clientSocket.destroy();
    });
    clientSocket.once('error', () => originSocket.destroy());

    originSocket.once('connect', () => {
      const headerLines = [`${method} ${rawPath} HTTP/1.1`];
      for (const [name, value] of Object.entries(stripForForward(req.headers))) {
        headerLines.push(`${name}: ${value}`);
      }
      headerLines.push(`host: ${targetUrl.host}`);
      headerLines.push('', '');
      originSocket.write(headerLines.join('\r\n'));
      if (head.length > 0) originSocket.write(head);
      originSocket.pipe(clientSocket);
      clientSocket.pipe(originSocket);
    });

    recordRouteHit(method, pathname);
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      log.warn(`record: unhandled error: ${(err as Error).message}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain' });
      }
      res.end('Bad Gateway');
    });
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      handleUpgrade(req, socket as Socket, head);
    } catch (err) {
      log.warn(`record: upgrade failed: ${(err as Error).message}`);
      socket.destroy();
    }
  });

  async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const rawPath = req.url ?? '/';
    const pathname = rawPath.split('?')[0] ?? '/';
    const requestUrl = new URL(rawPath, targetUrl);
    const requestBody = await readBody(req);

    let originResponse;
    try {
      originResponse = await undiciRequest(requestUrl, {
        method: method as never,
        headers: stripForForward(req.headers),
        body: requestBody.length > 0 ? requestBody : undefined,
      });
    } catch (err) {
      log.warn(`record: target unreachable at ${options.target}: ${(err as Error).message}`);
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('Bad Gateway: target unreachable');
      recordRouteHit(method, pathname);
      return;
    }

    const contentType = firstHeaderValue(originResponse.headers['content-type']);
    const isSSE = (contentType ?? '').toLowerCase().includes('text/event-stream');

    if (isSSE) {
      const streamHeaders: Record<string, string | string[]> = { ...originResponse.headers } as Record<
        string,
        string | string[]
      >;
      for (const name of [...HOP_BY_HOP_HEADERS, 'content-encoding', 'content-length']) {
        delete streamHeaders[name];
      }
      res.writeHead(originResponse.statusCode, streamHeaders);
      originResponse.body.on('data', (chunk: Buffer) => res.write(chunk));
      originResponse.body.on('end', () => res.end());
      originResponse.body.on('error', () => res.end());
      recordRouteHit(method, pathname);
      return;
    }

    const responseChunks: Buffer[] = [];
    for await (const chunk of originResponse.body) {
      responseChunks.push(chunk as Buffer);
    }
    const responseBody = Buffer.concat(responseChunks);

    const responseHeaders: Record<string, string | string[]> = { ...originResponse.headers } as Record<
      string,
      string | string[]
    >;
    for (const name of [...HOP_BY_HOP_HEADERS, 'content-encoding', 'content-length']) {
      delete responseHeaders[name];
    }
    responseHeaders['content-length'] = String(responseBody.length);

    res.writeHead(originResponse.statusCode, responseHeaders);
    res.end(responseBody);

    const skip = shouldSkip(pathname, skipPatterns);

    if (skip) {
      recordRouteHit(method, pathname);
      return;
    }

    const { body: reqBody, bodyEncoding: reqBodyEncoding } = classifyBody(
      requestBody.length > 0 ? requestBody : null,
      firstHeaderValue(req.headers['content-type']),
    );
    const { body: resBody, bodyEncoding: resBodyEncoding } = classifyBody(
      responseBody.length > 0 ? responseBody : null,
      contentType,
    );

    const sheet = buildSheet({
      request: {
        method,
        path: pathname,
        query: parseQuery(requestUrl),
        headers: flattenHeaders(req.headers),
        body: reqBody,
        bodyEncoding: reqBodyEncoding,
      },
      response: {
        status: originResponse.statusCode,
        headers: flattenHeaders(originResponse.headers),
        body: resBody,
        bodyEncoding: resBodyEncoding,
      },
      targetOrigin: options.target,
      config: options.config,
    });

    const existingSheet = readSheet(options.sheetsDir, sheet.id);
    if (existingSheet && !options.overwrite) {
      skippedCount += 1;
      log.warn(`sheet ${sheet.id} already frozen, skipping`);
      recordRouteHit(method, pathname, sheet.id);
    } else {
      writeSheet(options.sheetsDir, sheet);
      sheetsCount += 1;
      log.info(`recorded ${method} ${pathname} -> sheet ${sheet.id}`);
      recordRouteHit(method, pathname, sheet.id);
    }
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, () => {
      server.off('error', reject);
      const actualPort = (server.address() as AddressInfo).port;
      resolve({
        server,
        port: actualPort,
        summary(): RecordSummary {
          return { sheets: sheetsCount, skipped: skippedCount, routes: routesFile.routes.length };
        },
        close(): Promise<RecordSummary> {
          return new Promise((resolveClose, rejectClose) => {
            server.close((err) => {
              if (err) {
                rejectClose(err);
                return;
              }
              persistRoutes()
                .then(() => resolveClose({ sheets: sheetsCount, skipped: skippedCount, routes: routesFile.routes.length }))
                .catch(rejectClose);
            });
          });
        },
      });
    });
  });
}

export function notImplemented(name: string): Error {
  return new Error(`record.${name}() is not implemented yet (see task T2)`);
}
