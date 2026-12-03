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

## Commands

| Command | What it does | Exit |
| --- | --- | --- |
| `record --target <url>` | Reverse-proxies the app and freezes each request/response pair into a sheet, secrets scrubbed | 0 |
| `check` | Replays sheets against the live target and semantically diffs them | 0 clean / 1 drift / 2 operational |
| `accept` | Ratchets intentional changes into the baseline after a diff preview | 0 / 2 when consent is missing |
| `report` | Writes a single-file HTML drift + coverage report | 0 always |
| `mcp` | stdio MCP server: `list_sheets`, `check_all` (includes coverage), `check_sheet`, `explain_diff`, `accept_changes` | — |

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

Unimplemented module functions throw `… is not implemented yet (see task Tn)`, which the CLI maps to exit code 2.
