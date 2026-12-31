# Official TheRundown Data MCP

> This is the official TheRundown source repository. `aigeon-ai/therundown` is unofficial.

This server gives AI assistants read-only access to TheRundown's Product API. It has 90 tools: 81 for public REST operations, three that record a few seconds of a live WebSocket stream, and six shortcuts for common questions. [COVERAGE.md](COVERAGE.md) lists them.

Listing the tools needs no key and makes no Product API call. Every data tool needs your API key or a connected account. Keep credentials out of prompts, URLs, source code and logs.

For **+EV (positive expected value)**, use `v2GetEV` or `v2GetEventEV` for one event and `v2GetEVBySportAndDate` for a day. For a short +EV stream capture, connect with an eligible API key and use `capture_live_stream` with channel `ev`. With a connected account, use the REST tools for +EV. The three `Dislocations` tools and the `dislocations` channel still work.

## Hosted server

- `https://mcp.therundown.io/mcp` takes your API key in the `X-TheRundown-Key` header.
- `https://mcp.therundown.io/oauth/mcp` takes a connected TheRundown account and works in ChatGPT only. Cursor, VS Code, Codex, Claude Code and every other app use the `/mcp` address with an API key.

The [setup guide](https://docs.therundown.io/data-mcp) has the steps for each client. [HOSTED.md](HOSTED.md) is for running the HTTP adapter yourself. The documentation MCP at `https://docs.therundown.io/mcp` is a separate server and cannot return prices.

## Local server

The same tools run on your computer over stdio. You need Node.js 22 or later:

```sh
git clone https://github.com/TheRundown/data-mcp
cd data-mcp
npm ci --ignore-scripts
```

Without git, download the [source as a ZIP](https://github.com/TheRundown/data-mcp/archive/refs/heads/main.zip). To update, pull or download again and repeat `npm ci`. There is no npm package, and this is not a `.mcpb` desktop extension.

For Claude Desktop, add this to `claude_desktop_config.json` and restart it. Use absolute paths:

```json
{
  "mcpServers": {
    "therundown-data": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/data-mcp/server.mjs"],
      "env": { "THERUNDOWN_API_KEY": "YOUR_API_KEY" }
    }
  }
}
```

For Cursor, use the global `~/.cursor/mcp.json` and make the key available in the environment that launches Cursor:

```json
{
  "mcpServers": {
    "therundown-data": {
      "type": "stdio",
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/data-mcp/server.mjs"],
      "env": { "THERUNDOWN_API_KEY": "${env:THERUNDOWN_API_KEY}" }
    }
  }
}
```

Client references: [local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers), [Cursor](https://cursor.com/docs/mcp).

Replace the path and key locally. Use your client's secret storage or inherited environment when available. Do not commit a filled-in client config. The server reads `THERUNDOWN_API_KEY` from its process environment and sends it only as `X-TheRundown-Key`; keys are never accepted as tool arguments. `stdout` contains only MCP protocol messages. Without a key, the process stays available for MCP metadata discovery and returns a sanitized `missing_credentials` error for Product tool calls without making a network request.

The six shortcuts are:

| Tool | What it does | When not to use it for discovery |
| --- | --- | --- |
| `list_sports` | Lists current public sport IDs and names. | Do not infer that a sport has events or price coverage from its catalog row. |
| `list_affiliates` | Lists current public affiliate IDs and names. | Do not use it as proof that a book offers a requested sport or market. |
| `list_markets` | Lists market definitions, or date-scoped markets for a sport. | Do not treat definitions as open prices; date-scoped discovery rejects `live`. |
| `list_events` | Finds dated event summaries and available market IDs for one sport, or for several in one call. | Do not select an event from memory or a similarly named result; resolve the exact participant, date, and timezone first. |
| `get_main_lines` | Fetches open per-affiliate main lines for one exact event ID. | Do not call it before `list_events`, or use it to search for an event; it requires the exact returned ID. |
| `list_futures` | Lists scoped futures competition boards with public schedule, settlement, and open main-line fields. | Do not use it for ordinary dated event discovery or assume a catalog/settlement status alone proves the board is fully settled. |

`list_markets` keeps catalog discovery and can also discover markets available for one `sport_id` and `date`; date-based discovery rejects `live` because that endpoint does not classify live markets. Event queries always use `main_line=true`, which also leaves out closed prices. Prematch prices close when a game starts; `v2GetEventByID` with `line_scope=main` and `include_live=false` returns the last ones. First halves and other periods have market IDs of their own; `list_markets` shows them with their `period_id`. `list_futures` is an Ultra+ competition endpoint with scoped defaults `[1141]` and `[19,23]`, opaque cursor pagination, public schedule/settlement fields, and open per-affiliate main lines without line IDs. Defaults for dated event tools remain markets `[1,2,3]` and affiliates `[19,23]`. Pass live markets `[41,42,43]` explicitly.

## First conversation

```text
Use TheRundown to list current sports and affiliates. Find NBA (sport 4).
For today's US Eastern date and offset 300, list events with market_ids [1,2,3]
and affiliate_ids [19,23]. Select an event ID from that response and
call get_main_lines with the same filters.
Show the source URL, each book's line value and price updated_at,
and the returned usage headers. Explain empty results without inventing odds.
```

`npm test` runs offline. To check actual Product API data, privately set `THERUNDOWN_API_KEY` and run `npm run smoke`. The default checks pre-match `[1,2,3]` and affiliates `[19,23]` for the NBA on today's US Eastern date. Free includes delayed pre-match odds and excludes live odds, props/alternates, and history; a source catalog row does not grant access to it.

With an eligible key, `THERUNDOWN_SMOKE_LIVE=1 npm run smoke` also requests live `[41,42,43]`. `THERUNDOWN_SMOKE_DATE=YYYY-MM-DD` and `THERUNDOWN_SMOKE_SPORT_ID` select the dated scope. For a bounded Ultra+ competition check, set `THERUNDOWN_SMOKE_FUTURES=1` and a sport such as `40` (PGA) or `41` (Formula 1); it requests only market `1141` and affiliates `19,23`. The check has a 60-second deadline, verifies the reviewed source tool manifest, and reports its UTC check time, scope, selected event ID, source URLs, usage, and counts. Require `status: "ok"`, the full source tool manifest, and positive event/main-line counts. Empty data is inconclusive and exits 2. These requests are opt-in and metered.

Usage, API plan delays, and entitlements apply to every request. A plan can leave out periods, props, live odds, books and alternate lines without an error: `x-periods`, `x-live-odds-access`, `x-bookmakers` and `x-line-scope` in `usage` show it. Catalog, date-market, event, and main-line pages paginate locally, so each page refetches a snapshot and is separately metered. `list_futures` uses the API's upstream opaque cursor and page limit; each cursor page is still a metered request and is only a partial competition listing when `has_more` is true. Results expose safe source URLs, retrieval timestamps, API usage headers, and per-price `updated_at`; a retrieval timestamp is not evidence that a price is fresh.

## Agent brief and errors

Read `therundown://brief` through MCP resources for the current Build with AI
rules and first conversation. Initialization returns the same instructions;
neither operation calls the Product API.

HTTP failures return `status`, `plan`, `missing_entitlement`, `required_plan`,
`retry_after` (seconds), `remaining_points`, `monthly_remaining_points`, and
`limit_reason`, alongside the safe source URL, retrieval time, and usage headers.
Fields stay `null` when the API does not supply a recognized value. The server
does not guess the current plan from a denied feature. Raw upstream error bodies
are never returned, and errors do not trigger automatic retries.

An empty successful result retains its normal `data` shape and adds `empty`
with a code, explanation, and request scope. Dated results report the sport,
date, and date-boundary offset (UTC at zero); a page beyond existing results is
identified separately from an empty slate. Empty odds do not establish absent
coverage.

See [the setup guide](https://docs.therundown.io/data-mcp), [authentication](https://docs.therundown.io/authentication), and [billing](https://docs.therundown.io/rate-limits). Read the [OpenAPI specification](https://docs.therundown.io/openapi.yaml), [sports catalog](https://therundown.io/api/v2/sports), [markets catalog](https://therundown.io/api/v2/markets), [affiliates catalog](https://therundown.io/api/v2/affiliates), [TheRundown llms.txt](https://therundown.io/llms.txt), and [documentation llms.txt](https://docs.therundown.io/llms.txt) for current public contracts and IDs.
