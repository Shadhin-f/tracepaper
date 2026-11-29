# Tracepaper
> Freeze your legacy app's real behavior into git-diffable tracing sheets, then let coding agents refactor underneath it without changing a single response.

AI agents are finally being pointed at 40-year-old codebases, and the thing that stops them isn't intelligence — it's that nobody knows what the old code is supposed to do. There are no tests, so every refactor is a coin flip.

Tracepaper is a local-first CLI that captures the answer from reality instead of from documentation. Point it at your running app (`tracepaper record --target http://localhost:3000`) and click around or replay your traffic; it proxies everything and writes each request/response pair as a plain-JSON "tracing sheet" under `.tracepaper/`, secrets scrubbed, ordered deterministically so it reviews like source code in a PR. Now you have a characterization-test suite for an app that never had one, built in five minutes of clicking.

Then `tracepaper check` replays those sheets against the current server and diffs semantically — status, an allowlisted header set, and a deep JSON body compare with normalizers for timestamps, UUIDs, ports, and any JSONPath you declare volatile in `tracepaper.config.json`. Unintended drift fails with a nonzero exit; intended changes get blessed with `tracepaper accept`, which ratchets the new behavior in as the baseline.

The part that makes it agent-native instead of just another golden-master library: `tracepaper mcp` exposes the whole thing over MCP. A coding agent mid-refactor can call `check_all`, get back structured per-sheet diffs with the exact changed JSON paths, fix its own mistake, and re-check — a tight self-verification loop that costs nothing and needs no cloud service. It also reports which recorded routes have zero coverage, so the agent knows where it's refactoring blind.

**Why now:** "AI is forcing us to pay off 40 years of technical debt" is on HN's front page precisely because agents can now attempt legacy refactors they couldn't a year ago — and the missing piece is a safety net, not more codegen. Meanwhile agent-native testing is climbing fast (QA.tech MCP), but it's a hosted product; the self-hosted and LocalLLaMA crowd wants the same self-verification loop as a small local binary with no subscription and no API key.

**Stack:** Node.js 20 + TypeScript; commander CLI; built-in node:http reverse proxy + undici for replay (no native deps, no Docker); file-based JSON tracing sheets (git-diffable, no DB); @modelcontextprotocol/sdk stdio MCP server; vitest; single-file HTML report from a zero-dependency template. Runs on Windows with `npx tracepaper record` / `npx tracepaper check`.

## MVP features
- `tracepaper record --target <url> --port 7777` — reverse proxy that captures every request/response pair into deterministic, git-diffable JSON tracing sheets with auth headers and cookies scrubbed by default
- `tracepaper check` — replays sheets against the live target and semantically diffs status, allowlisted headers, and JSON bodies; nonzero exit on unintended drift for CI and pre-commit hooks
- Volatility normalizers in `tracepaper.config.json` — built-in handling for timestamps, UUIDs, and host/port, plus user-declared JSONPath ignores, so noise doesn't drown real regressions
- `tracepaper accept` — ratchets intentional behavior changes into the baseline, with a diff preview so blessing is a deliberate act
- `tracepaper mcp` — MCP stdio server exposing `list_sheets`, `check_all`, `check_sheet`, `explain_diff`, and `accept_changes` so Claude Code / Codex can self-verify each refactor step and read exact changed JSON paths
- `tracepaper report` — single-file HTML drift report with per-endpoint diffs, plus a coverage summary flagging recorded routes with no tracings (where the agent is refactoring blind)

## Architecture
Tracepaper is a local-first Node 20 + TypeScript CLI that freezes a legacy HTTP app's real behavior into git-diffable JSON "tracing sheets", then replays and semantically diffs them so coding agents can refactor underneath without changing responses.

Architecture is a single core library with thin command wrappers: `sheet` (canonical format + store), `scrub` (secret redaction), `record` (node:http reverse proxy + undici forwarder), `config`/`jsonpath`/`normalize` (volatility handling), `diff` (semantic compare producing exact changed JSONPaths), `replay` + `check` (orchestration + exit codes), `accept` (baseline ratchet), `report` (zero-dep single-file HTML + coverage), `mcp` (stdio server). Every CLI command and every MCP tool calls the same core functions — no subprocess shelling, no duplicated logic.

State lives entirely in `.tracepaper/`: `sheets/*.json` (baselines, sorted keys, LF, 2-space indent so they review like source), `routes.json` (every route the proxy saw, for coverage/blind-spot detection), `last-run.json` (check results feeding accept/report/MCP). No database, no native deps, no cloud.

Three design decisions that drive the task list: (1) scrubbing auth headers breaks replay, so config carries a `replay.headers` block with `${ENV_VAR}` interpolation to re-inject credentials at check time — without it the tool can't touch an authenticated app; (2) user-declared ignore paths are deleted from both sides before compare rather than replaced with a sentinel, otherwise present-vs-absent on an ignored path yields a phantom diff; (3) MCP stdio reserves stdout for JSON-RPC, so all human-facing logging goes to stderr throughout the shared core from task 1.

Exit codes: 0 clean, 1 drift, 2 operational error (bad config, unreachable target, refused non-interactive accept). Assumes the pre-built scaffold provides package.json with `"test": "vitest run"`, tsconfig, commander entry at src/cli.ts, and module stubs.

## Structure
- src/cli.ts — commander entry; registers record/check/accept/report/mcp subcommands, maps thrown errors to exit code 2
- src/commands/record.ts — flag parsing + lifecycle for the record proxy (SIGINT flush, capture summary)
- src/commands/check.ts — loads sheets, runs replay+diff with concurrency, prints results, writes last-run.json, sets exit code
- src/commands/accept.ts — diff preview, --yes/TTY confirmation gate, rewrites baselines
- src/commands/report.ts — renders HTML report to .tracepaper/report.html
- src/commands/mcp.ts — boots the stdio MCP server
- src/sheet.ts — TracingSheet type, deterministic canonical JSON serializer, sheet id/filename derivation, read/write store
- src/scrub.ts — default + configured header denylist and body-key redaction, applied before anything hits disk
- src/record.ts — node:http reverse proxy, undici forwarder, pair capture, routes.json maintenance
- src/config.ts — tracepaper.config.json load/validate/defaults, ${ENV_VAR} interpolation for replay headers
- src/jsonpath.ts — minimal JSONPath subset matcher ($, .key, ['key'], [n], [*], ..key)
- src/normalize.ts — timestamp/UUID/host-port normalizers + deletion of ignored paths, applied to both sides
- src/diff.ts — semantic compare of status, allowlisted headers, deep JSON body; emits sorted, capped findings with exact paths
- src/replay.ts — undici replay of a sheet against the live target with injected auth and timeout
- src/report-template.ts — zero-dependency HTML template with inline CSS/JS and HTML escaping
- src/log.ts — stderr-only logger (stdout stays clean for MCP JSON-RPC)
- .tracepaper/sheets/*.json — git-diffable baselines
- .tracepaper/routes.json — observed routes + hit counts for coverage/blind-spot reporting
- .tracepaper/last-run.json — latest check results consumed by accept, report, and MCP
- tests/ — vitest suites; helpers spin real node:http origin servers on ephemeral ports

- Run: `npx tsx src/cli.ts record --target http://localhost:3000 --port 7777`
- Test: `npm test`

## Tasks
- [T1] (d3) Tracing sheet format, deterministic store, and secret scrubbing — Implement src/sheet.ts, src/scrub.ts and src/log.ts.

sheet.ts: export the TracingSheet type `{ version: 1, id, request: { method, path, query, headers, body, bodyEncoding }, response: { status, headers, body, bodyEncoding }, meta: { recordedAt, acceptedAt?, targetOrigin } }`. Body is a parsed object for JSON, a string for text/*, base64 with `bodyEncoding:"base64"` otherwise, `null` when empty. Provide `canonicalize(sheet): string` that recursively sorts object keys, lowercases header names, sorts query params by key then value, uses 2-space indent, LF line endings only, and one trailing newline — identical input must always produce byte-identical output on Windows. Provide `sheetId(request)` = first 8 hex chars of sha256 over `method + path + canonical query + sha256(body)`, and `sheetFilename()` = `<method-lowercase>__<slug>__<id>.json` where slug replaces `/` with `_`, strips characters illegal on Windows (`:*?"<>|`), lowercases, and truncates to 60 chars. Provide `readAllSheets(dir)`, `readSheet(dir, id)`, `writeSheet(dir, sheet)` creating `.tracepaper/sheets` as needed; readAllSheets returns sheets sorted by id and must not throw on a single malformed file (skip it, warn to stderr).

scrub.ts: `scrubHeaders(headers, config)` replaces values of a default denylist (authorization, proxy-authorization, cookie, set-cookie, x-api-key, x-auth-token, x-csrf-token) plus any configured extras with the literal `"<scrubbed>"`, case-insensitively. `scrubBody(body, config)` walks JSON and replaces values whose key matches /password|passwd|secret|token|api[-_]?key|credential/i with `"<scrubbed>"`. Also drop hop-by-hop headers entirely (connection, keep-alive, transfer-encoding, upgrade, proxy-connection, te, trailer) — they are never stored or compared.

log.ts: `info/warn/error` writing to process.stderr only.
- [T2] (d4) `tracepaper record` reverse proxy with route capture — Implement src/record.ts and src/commands/record.ts.

Start a `node:http` server on `--port` (default 7777) that forwards every request to `--target` via `undici.request`: same method, path, query, and fully buffered body. On forward, strip hop-by-hop headers, strip `accept-encoding` (so responses arrive uncompressed and sheets stay readable/diffable), and rewrite `host` to the target's host. Buffer the full response, write it back to the client with the origin's status and headers unchanged, then capture the pair: classify request/response bodies by content-type into object/string/base64 per T1, scrub, build the sheet, and `writeSheet` it. Record all statuses including 4xx/5xx and empty bodies.

Maintain `.tracepaper/routes.json`: for each request derive a route template by replacing path segments that are all digits or match a UUID with `:id`, and upsert `{ method, template, hits, lastSeen, sheetIds: [] }`. This is the coverage source in T8.

Flags: `--target <url>` (required), `--port <n>`, `--sheets <dir>`, `--skip <glob,...>` merged with config `record.skipPaths`; default-skip common static assets (`*.css`, `*.js`, `*.map`, `*.ico`, `*.png`, `*.jpg`, `*.svg`, `*.woff*`) — skipped requests still proxy through and still count in routes.json, they just produce no sheet. Log one line per captured sheet to stderr. On SIGINT, stop accepting, finish in-flight requests, print a summary (`N sheets, M routes`), exit 0. If the target is unreachable, return 502 to the client and log a warning rather than crashing the proxy.
- [T3] (d4) Config schema, mini-JSONPath, and volatility normalizers — Implement src/config.ts, src/jsonpath.ts, src/normalize.ts.

config.ts: load `tracepaper.config.json` from cwd (absent = all defaults). Schema: `{ version, target, port, sheetsDir, headers: { compare: string[] }, scrub: { headers: string[], bodyKeys: string[] }, normalize: { timestamps: bool, uuids: bool, hostPort: bool }, ignore: string[], replay: { headers: Record<string,string>, timeoutMs: number }, record: { skipPaths: string[] } }`. Defaults: `headers.compare = ["content-type", "location", "cache-control"]`, all normalizers on, timeoutMs 10000. Hand-rolled validation that reports the offending key path and the expected type, and rejects unknown top-level keys. Interpolate `${ENV_VAR}` in `replay.headers` values from process.env, failing with a clear message when a referenced variable is unset — this is how scrubbed credentials get re-injected at replay time, so it must be first-class.

jsonpath.ts: support `$`, `.key`, `['key']`, `[n]`, `[*]`, and recursive descent `..key`. Export `select(root, expr): Array<{path, value, parent, key}>` where `path` is the concrete normalized JSONPath, and `remove(root, expr)` deleting every match (splicing arrays back-to-front). Invalid expressions throw with the character offset.

normalize.ts: `normalizeForCompare(value, config, ctx)` returns a deep clone where ISO-8601/RFC-1123 date strings and epoch-millisecond numbers under date-ish keys (`*at`, `*_time`, `timestamp`, `date`) become `"<ts>"`, UUID v1–v5 strings become `"<uuid>"`, occurrences of the target `host:port` and `http(s)://host:port` inside strings become `"<origin>"`, and every `config.ignore` JSONPath is DELETED (not replaced). Apply to both baseline and actual.
- [T4] (d4) Semantic diff engine emitting exact changed JSONPaths — Implement src/diff.ts. Export `compareSheet(baseline, actual, config): DiffResult` where `DiffResult = { ok, findings: Finding[], truncated }` and `Finding = { area: 'status'|'header'|'body', path, kind: 'changed'|'added'|'removed'|'type', expected, actual }`.

Status: exact integer compare, path `$.status`. Headers: compare only `config.headers.compare`, case-insensitively, and for `content-type` compare just the media type (drop `;charset=...`/`;boundary=...`); a change in any non-allowlisted header is not a finding. Body: if both sides are JSON, deep-walk the normalized values producing one finding per differing leaf with a concrete JSONPath (`$.user.roles[1]`); report a type mismatch as `kind:'type'` and do not recurse into it; for arrays, emit `{ path: '$.items.length', kind: 'changed' }` on length mismatch then compare index-wise over the shared prefix. For non-JSON bodies, compare byte-equality and on mismatch emit a single finding with truncated previews (first 200 chars of each) rather than a line-by-line diff.

Findings are sorted deterministically by area then path, capped at 50 (configurable) with `truncated: true` when exceeded — the cap exists because these go straight into an agent's context window. `ok` is `findings.length === 0`. Values embedded in findings must be truncated to a few hundred chars so a giant payload can't blow up the result.
- [T5] (d3) `tracepaper check` — replay against the live target with CI exit codes — Implement src/replay.ts and src/commands/check.ts.

replay.ts: `replaySheet(sheet, config)` issues the recorded request to `config.target` via undici — recorded method, path, query, and body; recorded request headers minus scrubbed placeholders and hop-by-hop; then merge `config.replay.headers` (post-env-interpolation) on top so credentials are restored; strip `accept-encoding`; abort at `config.replay.timeoutMs`. Return an object shaped exactly like `sheet.response` (status, headers, classified body) so it can be fed straight to compareSheet. Distinguish transport failure (ECONNREFUSED, timeout, DNS) from an HTTP error response by throwing a typed `ReplayError`.

commands/check.ts: load config, load sheets (optional `--sheet <id>` and `--grep <substring-of-path>` filters), replay with a concurrency limit (default 4, `--serial` for ordered legacy apps), compare each, and print one line per sheet — `PASS <method> <path>` or `DRIFT <method> <path>` followed by indented `  <path>: <expected> -> <actual>` findings — then a summary `N passed, M drifted, K errored`. Write `.tracepaper/last-run.json` with `{ startedAt, target, results: [{ id, method, path, ok, error?, findings }] }` for accept/report/MCP to consume. Exit 0 when all pass, 1 when any sheet drifts, 2 on operational failure (no sheets found, invalid config, every replay failing transport-level). `--json` prints the last-run payload to stdout instead of human output.
- [T6] (d3) `tracepaper accept` — deliberate baseline ratchet — Implement src/commands/accept.ts plus the reusable `acceptSheets(ids, config)` core used by the MCP tool.

Read `.tracepaper/last-run.json`; if it is missing or older than `--max-age` (default 5 minutes) re-run check first so nobody blesses stale observations. Print a preview for each drifting sheet: method, path, and every finding as `  <path>: <expected> -> <actual>`. Then gate: proceed if `--yes` is passed; if stdin is a TTY, prompt `Accept N change(s)? [y/N]` via node:readline; if stdin is not a TTY and `--yes` was not passed, print the preview, state that `--yes` is required, change nothing, and exit 2. `--sheet <id>` (repeatable) blesses a subset; `--all` is an explicit alias for everything that drifted.

Accepting a sheet rewrites its baseline file with the freshly observed response — re-scrubbed and re-canonicalized via T1 — while preserving the request block, `id`, and filename, and setting `meta.acceptedAt`. Sheets that errored at transport level are never accepted. Print `accepted N sheet(s)` and exit 0; exit 0 with `nothing to accept` when there was no drift.
- [T7] (d3) `tracepaper mcp` — stdio MCP server for the agent self-verification loop — Implement src/mcp.ts and src/commands/mcp.ts using `@modelcontextprotocol/sdk` with StdioServerTransport, calling the same core functions as the CLI (never spawning a subprocess).

Tools:
- `list_sheets` — optional `{ grep }`; returns `[{ id, method, path, status, acceptedAt }]`.
- `check_all` — optional `{ concurrency, grep }`; returns `{ ok, summary: { passed, drifted, errored }, sheets: [{ id, method, path, ok, error?, findings, truncated }] }`.
- `check_sheet` — `{ id }`; same per-sheet shape, full findings up to the cap.
- `explain_diff` — `{ id }`; returns a short prose explanation, the list of exact changed JSONPaths, and a ready-to-paste `tracepaper.config.json` `ignore` snippet for any finding that looks volatility-driven (matched a date-ish key or UUID-shaped value).
- `accept_changes` — `{ ids?: string[], all?: boolean }`; calls the T6 core with consent implied by the tool call, returns which sheets were blessed and their findings.

All results are returned as a single JSON `text` content block. Declare input schemas so agents get argument validation. Wrap every handler so an internal error becomes `isError: true` with a readable message instead of killing the server.

Critical: stdout carries JSON-RPC only. Audit the shared core for any `console.log`/`process.stdout.write` reachable from these paths and route it through log.ts to stderr; a lint-style unit test asserting the server's stdout contains only parseable JSON-RPC frames is part of this task.
- [T8] (d3) `tracepaper report` — single-file HTML drift + coverage report — Implement src/report.ts, src/report-template.ts, src/commands/report.ts.

Build a self-contained HTML document with inline CSS and inline JS only — no CDN links, no external fonts, no build step — so it opens from the filesystem and can be attached to a PR. Sections: (1) header summary with target, run timestamp, and passed/drifted/errored counts; (2) per-sheet collapsible cards, drifted first, each showing the request line, expected vs actual status, and a findings table of path / expected / actual, plus a distinct style for transport-errored sheets; (3) a coverage section built from `.tracepaper/routes.json` listing every observed route whose `sheetIds` is empty or that has no matching sheet file (`refactoring blind` — these got proxied but never frozen), and separately any sheet not exercised in the last run (filtered out by `--grep`/`--sheet`).

`generateReport(lastRun, routes, config): string` is pure so it can be unit-tested, and every interpolated value passes through an HTML escaper covering `& < > " '`. commands/report.ts reads last-run.json (running check first when missing or when `--run` is passed), writes `.tracepaper/report.html` or `--out <path>`, prints the absolute path, and exits 0 even when drift exists (reporting is not a gate). `--open` best-effort launches the default handler.
