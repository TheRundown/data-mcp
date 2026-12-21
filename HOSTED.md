# Run the hosted adapter yourself

`hosted.mjs` serves the tools of `server.mjs` over Streamable HTTP. TheRundown runs it at `https://mcp.therundown.io/mcp`. You need this page only to run a copy; for one person, the local server in [README.md](README.md) is simpler.

```sh
THERUNDOWN_MCP_PUBLIC_ORIGIN=https://mcp.example.com node hosted.mjs
```

The adapter listens on loopback. Put an HTTPS proxy in front of it that keeps the `Host` header.

| Setting | Default | Meaning |
| --- | --- | --- |
| `THERUNDOWN_MCP_PUBLIC_ORIGIN` | required | The HTTPS origin that clients use, without a path. HTTP works only for loopback tests. |
| `THERUNDOWN_MCP_PORT` | `3000` | The port to listen on. |
| `THERUNDOWN_MCP_BIND_HOST` | `127.0.0.1` | The loopback address to listen on. |
| `THERUNDOWN_MCP_MAX_CONCURRENT` | `16` | Active requests at the same time, at most 64. |
| `THERUNDOWN_MCP_REQUEST_TIMEOUT_MS` | `20000` | The deadline of one request, at most 60000. |
| `THERUNDOWN_MCP_EXCHANGE_SECRET` | none | Switches on `/oauth/mcp`. Works only for the origin that is registered for OAuth. |
| `THERUNDOWN_MCP_INCLUDE_HEDGE_TOOLS` | `false` | Adds the five hedge tools. |

## Requests

- `POST /` and `POST /mcp` take JSON-RPC and answer with JSON. There are no sessions and no SSE streams, so `GET` returns `405`.
- Send the API key in exactly one header: `X-TheRundown-Key: <key>` or `Authorization: Bearer <key>`. Two credentials, a repeated header or another key header return `401`. Never put a key in a URL.
- Without a key, a client can initialize, list tools and resources, ping, and read `therundown://brief`. None of these calls the Product API. Every other method returns `401`.
- Browsers may call the adapter only from its own origin. ChatGPT's pages may also read the OAuth metadata.
- A key has at most eight active requests, and all requests without a key count as one. Past that, or past the limit of the process, the answer is `429` with `Retry-After: 1` and `limit_reason: "mcp_capacity"`. It says nothing about your API quota. Requests are never queued or repeated. The limits count for one process, so several copies need a shared limit in front.
- A request body is at most 64 KiB. When the client hangs up or the time is over, the call to the Product API stops too.
- Keys, tokens and bodies are never logged or stored.

## Connected accounts

`POST /oauth/mcp` connects a TheRundown account and works in ChatGPT only. Cursor, VS Code, Codex, Claude Code and every other client use `/mcp` with an API key. The authorization server is `https://auth.therundown.io` and the scope is `mcp:read`. The metadata is at `GET /.well-known/oauth-protected-resource/oauth/mcp`. ChatGPT registers itself with the authorization server, which accepts only ChatGPT's return address and refuses every other client.

- Send one `Authorization: Bearer <token>` header. This route refuses API keys.
- Listing tools and resources, `ping` and the brief need no token. Everything else does, also `initialize`.
- For each request that needs the account, the adapter sends the token and its secret to `https://auth.therundown.io/mcp/exchange/`. It gets a credential for that account that is valid for at most a minute. Only this credential goes to the Product API, and nothing is cached. An account has at most eight active requests, across all its tokens.
- A missing or refused token returns `401` with a `WWW-Authenticate` header that points to the metadata. A tool call gets the same challenge inside an error result with status `200`, so that the client can offer to connect the account.
- `401`, `403` and `429` from the exchange keep their status. Every other failure there is a `503`.
- Without the secret, `/oauth/mcp` returns `503` and the metadata `404`.

## Container

```sh
docker build -t therundown-data-mcp-hosted .
docker run --rm -e THERUNDOWN_MCP_PUBLIC_ORIGIN=https://mcp.example.com therundown-data-mcp-hosted
```

The adapter listens on loopback inside the container too, so the proxy must share its network, for example as a second container of the same task. The health check sends `GET /mcp` and expects `405`; it makes no API call. `glama/Dockerfile` is something else: it runs the local stdio server for Glama's directory checks.
