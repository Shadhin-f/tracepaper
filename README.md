# tracepaper

> Freeze your legacy app's real behavior into git-diffable tracing sheets, then let coding agents refactor underneath it without changing a single response.

Local-first Node 20 + TypeScript CLI. No database, no native deps, no cloud: all state lives in `.tracepaper/`.

## Installation

```bash
npm install tracepaper
npx tracepaper record --target http://localhost:3000 --port 7777
npx tracepaper check
```

For development:

```bash
git clone https://github.com/anthropics/tracepaper.git
cd tracepaper
npm install
npm run dev record --target http://localhost:3000 --port 7777
npm run dev check
npm test
```

## Quickstart

Freeze your app's behavior in four steps:

1. **Record** real behavior by clicking around your running app:
```bash
npx tracepaper record --target http://localhost:3000 --port 7777
# Point your browser to http://localhost:7777 and use the app normally
# tracepaper proxies each request/response pair into .tracepaper/sheets/, secrets scrubbed
# By default the proxy listens on 127.0.0.1 (loopback); use --host 0.0.0.0 to expose it over the network (container deployments)
```

2. **Check** for drift when you refactor:
```bash
npx tracepaper check
# Replays all sheets against the live server and diffs semantically
# 0 = clean, 1 = drift detected, 2 = operational error
```

3. **Accept** intentional changes into the baseline:
```bash
# After reviewing a drift preview, bless the changes:
npx tracepaper accept
# Ratchets the new behavior as the baseline
```

4. **Enable agents** to self-verify refactors over MCP:
```bash
# Start the MCP server (stdio-based) for use in Claude or similar agents
npx tracepaper mcp
# Agents can call list_sheets, check_all, check_sheet, explain_diff, accept_changes
# check_all includes coverage reporting — agents see which routes have zero traffic
```

## Commands

| Command | What it does | Exit |
| --- | --- | --- |
| `record --target <url> [--host <host>]` | Reverse-proxies the app and freezes each request/response pair into a sheet, secrets scrubbed; listens on 127.0.0.1 by default | 0 |
| `check` | Replays sheets against the live target and semantically diffs them | 0 clean / 1 drift / 2 operational |
| `accept` | Ratchets intentional changes into the baseline after a diff preview | 0 / 2 when consent is missing |
| `report` | Writes a single-file HTML drift + coverage report | 0 always |
| `mcp` | stdio MCP server: `list_sheets`, `check_all` (includes coverage), `check_sheet`, `explain_diff`, `accept_changes` | 0 always |

## Layout

```
src/
  cli.ts              commander entry; registers subcommands, maps throws to exit 2
  commands/           thin wrappers: flag parsing, human output, exit codes
  sheet.ts            TracingSheet type, canonical serializer, id/filename, store   [T1]
  scrub.ts            header denylist + body-key redaction, hop-by-hop stripping    [T1]
  log.ts              stderr-only logger (stdout belongs to MCP JSON-RPC)           [T1]
  record.ts           node:http reverse proxy, undici forwarder, routes.json        [T2]
  config.ts           config load/validate/defaults, ${ENV_VAR} interpolation       [T3]
  jsonpath.ts         minimal JSONPath subset ($, .key, ['key'], [n], [*], ..key)   [T3]
  normalize.ts        timestamp/UUID/host-port normalizers, ignore-path deletion     [T3]
  diff.ts             semantic compare emitting exact changed JSONPaths             [T4]
  replay.ts           undici replay with re-injected credentials and timeout        [T5]
  check.ts            orchestration + last-run.json (shared by CLI and MCP)         [T5]
  accept.ts           baseline ratchet core                                         [T6]
  mcp.ts              stdio MCP server                                              [T7]
  report.ts           pure generateReport + coverage                                [T8]
  report-template.ts  zero-dependency inline HTML/CSS/JS template                   [T8]
.tracepaper/
  sheets/*.json       baselines: sorted keys, LF, 2-space indent — commit these
  routes.json         observed routes + hit counts (coverage / blind spots)
  last-run.json       latest check results, consumed by accept, report and MCP
tests/                vitest suites; helpers spin real origin servers
```

## Invariants

- **stdout is reserved for MCP JSON-RPC.** Core modules log via `src/log.ts` to stderr. Only `src/commands/*` and `src/cli.ts` print to stdout.
- **Sheets are byte-stable.** `canonicalize()` must emit identical bytes for identical input on Windows and POSIX.
- **Scrubbing is one-way.** Credentials never reach a sheet; `config.replay.headers` with `${ENV_VAR}` puts them back at check time.
- **Ignored JSONPaths are deleted from both sides**, never replaced with a sentinel — otherwise present-vs-absent yields a phantom diff.
- **Findings are capped and truncated**: they land straight in an agent's context window.
- **Text bodies (and JSON bodies) are normalized** for timestamps, UUIDs, and host:port to avoid false drifts. **Base64 bodies are compared byte-for-byte** without normalization.

Copy `tracepaper.config.example.json` to `tracepaper.config.json` to override any default.

To add authentication headers for protected apps, set `replay.headers` in your config:

```json
{
  "replay": {
    "headers": {
      "authorization": "Bearer ${TRACEPAPER_TOKEN}"
    }
  }
}
```

Values may reference environment variables using `${ENV_VAR}` syntax. Required variables must be exported before running tracepaper:

```bash
export TRACEPAPER_TOKEN="your-token-here"
npx tracepaper check
```

