/**
 * Test helper: a real node:http origin server on an ephemeral port.
 *
 * Suites for record/check/replay point tracepaper at one of these instead of
 * mocking undici, so the proxy and replay paths are exercised end to end.
 */

import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

export type Handler = (req: IncomingMessage, res: ServerResponse, body: Buffer) => void;

export interface Origin {
  url: string;
  port: number;
  /** Every request the origin has seen, in order. */
  requests: Array<{ method: string; url: string; headers: Record<string, string>; body: Buffer }>;
  close(): Promise<void>;
}

/** Start an origin server. `handler` defaults to a small JSON echo. */
export async function startOrigin(handler?: Handler): Promise<Origin> {
  const requests: Origin['requests'] = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers as Record<string, string>,
        body,
      });
      if (handler) {
        handler(req, res, body);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, method: req.method, url: req.url }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

/** Respond with a fixed status, headers and JSON body. */
export function jsonHandler(status: number, body: unknown, headers: Record<string, string> = {}): Handler {
  return (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
}
