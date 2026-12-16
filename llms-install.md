# Install TheRundown Data MCP

There are two ways to connect. Use the hosted server unless you need a local process.

## Hosted server

- URL: `https://mcp.therundown.io/mcp`
- Transport: Streamable HTTP
- Authentication: send your TheRundown API key in the `X-TheRundown-Key` header, or as `Authorization: Bearer <key>`. Send one of the two, not both.
- Initialization and tool listings need no key. Every data tool call needs a key.
- Get a free API key at https://therundown.io/api. No credit card is needed.

Add a remote MCP server in your client with that URL and that header. Do not put the key in the URL, in a prompt or in a committed file.

The hosted server has 87 read-only tools. [COVERAGE.md](COVERAGE.md) lists them.

## Local server over stdio

The same 87 tools run over stdio from a clone of this repository. You need Node.js 22 or later:

```sh
git clone https://github.com/TheRundown/data-mcp
cd data-mcp
npm ci --ignore-scripts
```

Configure the client to run `node /absolute/path/to/data-mcp/server.mjs` with the key in the `THERUNDOWN_API_KEY` environment variable. [README.md](README.md) has the configuration for Claude Desktop and Cursor.

There is no published npm package.
