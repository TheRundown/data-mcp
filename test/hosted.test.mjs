import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHostedServer } from '../hosted.mjs';
import { OAUTH_EXCHANGE_URL, OAUTH_METADATA_PATH, OAUTH_RESOURCE } from '../oauth.mjs';
import { ALL_TOOL_NAMES, HIDDEN_HEDGE_TOOLS, TOOL_NAMES } from '../server.mjs';
import { streamServer } from './stream-server.mjs';

const ORIGIN = 'http://localhost';
const KEY = 'tenant-alpha';
const OTHER_KEY = 'tenant-bravo';
const TOKEN = 'oauth-alpha';
const SECRET = 'service-secret';
const ACCOUNT = '1234567890abcdef1234567890abcdef';
// Citizen wraps the signed value, colons included, in base64url.
const DELEGATED = `mcp1.${Buffer.from('{"scope":"mcp:read"}:1wABC:signature').toString('base64url')}`;
const CHALLENGE = `Bearer resource_metadata="${ORIGIN}${OAUTH_METADATA_PATH}", scope="mcp:read"`;
const RECONNECT = `${CHALLENGE}, error="invalid_token", error_description="Connect or reconnect your TheRundown account to continue"`;

const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 'call-1', method, params });
const callTool = (name, args = {}) => rpc('tools/call', { name, arguments: args });
const INITIALIZE = rpc('initialize', {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'hosted-test', version: '1.0.0' },
});
const LIST_SPORTS = callTool('list_sports');
const CAPTURE = callTool('capture_market_stream', {
  filters: { event_ids: ['event-1'], market_ids: [1], affiliate_ids: [19] }, duration_ms: 4999,
});
const withKey = (key = KEY) => ({ 'X-TheRundown-Key': key });
const bearer = (token = TOKEN) => ({ Authorization: `Bearer ${token}` });
// The two ways in, each with its own credential.
const ROUTES = [['/mcp', withKey()], ['/oauth/mcp', bearer()]];

const json = (body, { status = 200, headers } = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...headers },
});
const grant = (overrides) => ({
  api_key: DELEGATED, account_id: ACCOUNT, expires_at: new Date(Date.now() + 60_000).toISOString(),
  scope: 'mcp:read', resource: OAUTH_RESOURCE, ...overrides,
});

// A running adapter. `product` answers for the Product API and `exchange` for the OAuth exchange; `calls` has what
// they were sent. `open` starts a request and leaves its body to the test, `send` sends all of it.
async function hosted(t, { product = () => json({ sports: [] }), exchange = () => json(grant()), ...options } = {}) {
  const calls = { product: [], exchange: [] };
  const server = createHostedServer({ publicOrigin: ORIGIN, exchangeSecret: SECRET, ...options,
    fetchImpl: async (url, init) => {
      const [name, answer] = String(url) === OAUTH_EXCHANGE_URL ? ['exchange', exchange] : ['product', product];
      calls[name].push({ url: String(url), ...init });
      return answer(init);
    } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const open = ({ method = 'POST', path = '/mcp', headers } = {}) => {
    const answer = Promise.withResolvers();
    const req = request({ host: '127.0.0.1', port: server.address().port, method, path, headers: {
      Host: 'localhost', Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...headers,
    } }, async (res) => {
      const chunks = await res.toArray();
      const text = Buffer.concat(chunks).toString('utf8');
      answer.resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    req.on('error', answer.reject);
    answer.promise.catch(() => {});
    return { req, answer: answer.promise };
  };
  const send = ({ body = LIST_SPORTS, ...how } = {}) => {
    const { req, answer } = open(how);
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
    return answer;
  };
  return { server, calls, open, send };
}

// The real MCP client, connected to the adapter.
async function connect(t, service, path, credential) {
  const transport = new StreamableHTTPClientTransport(new URL(path, ORIGIN), {
    fetch: async (_url, { method, headers, body }) => {
      const answer = await service.send({ method, path, body: body ?? '', headers: { ...Object.fromEntries(headers), ...credential } });
      return new Response(answer.text, answer);
    },
  });
  const client = new Client({ name: 'hosted-test', version: '1.0.0' });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

// Sends a request until the server has room for it. A place becomes free a moment after the request that held it ends.
async function whenFree(send) {
  for (let attempt = 1; ; attempt += 1) {
    const answer = await send();
    if (answer.status !== 429 || attempt === 1000) return answer;
  }
}

// Takes over the timers of `ms` milliseconds, and returns their callbacks so that a test can let the time pass.
function heldTimers(t, ms) {
  const { setTimeout: real } = globalThis;
  const held = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => (
    delay === ms ? void held.push(callback) : real(callback, delay, ...args)));
  return held;
}

// A JSON answer whose body never ends. `read` is called when the first part was read, `cancel` when the reader gives up.
const openBody = ({ read, cancel }) => new Response(new ReadableStream({
  start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
  pull() { read(); return new Promise(() => {}); },
  cancel,
}), { headers: { 'content-type': 'application/json' } });

test('a wrong setting stops the start', () => {
  for (const [options, message] of [
    [{ publicOrigin: '' }, /PUBLIC_ORIGIN is required/],
    [{ publicOrigin: 'mcp.example.com' }, /absolute origin/],
    [{ publicOrigin: 'http://example.com' }, /HTTPS outside loopback/],
    [{ publicOrigin: 'https://example.com/path' }, /only an origin/],
    [{ publicOrigin: 'https://example.com?key=placeholder' }, /only an origin/],
    [{ publicOrigin: 'https://example.com#part' }, /only an origin/],
    [{ publicOrigin: 'https://user@example.com' }, /only an origin/],
    [{ publicOrigin: 'https://:secret@example.com' }, /only an origin/],
    [{ maxConcurrent: 65 }, /at most 64/],
    [{ maxConcurrent: '0' }, /positive integer/],
    [{ requestTimeoutMs: 60_001 }, /at most 60000/],
    [{ includeHedgeTools: 'maybe' }, /INCLUDE_HEDGE_TOOLS must be/],
    [{ fetchImpl: null }, /fetchImpl must be a function/],
    [{ exchangeSecret: 'two secrets' }, /single secret/],
    [{ exchangeSecret: 's'.repeat(4097) }, /single secret/],
    [{ publicOrigin: 'https://mcp.example.com', exchangeSecret: SECRET }, /registered/],
  ]) assert.throws(() => createHostedServer({ publicOrigin: ORIGIN, ...options }), message, JSON.stringify(options));
  for (const publicOrigin of ['https://mcp.example.com', 'http://127.0.0.1:3000', 'http://[::1]']) createHostedServer({ publicOrigin });
});

test('the MCP client works on both routes, and no answer has the credential', async (t) => {
  const service = await hosted(t, {
    product: ({ headers }) => json({ sports: [{ sport_id: 3, sport_name: `MLB ${headers['X-TheRundown-Key']}` }] }),
  });
  for (const [path, credential] of [...ROUTES, ['/', bearer(KEY)]]) {
    const client = await connect(t, service, path, credential);
    assert.equal(client.getServerVersion().name, 'therundown-data');
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name), TOOL_NAMES);
    assert.equal((await client.listResources()).resources[0].uri, 'therundown://brief');
    const result = await client.callTool({ name: 'list_sports', arguments: {} });
    assert.equal(result.structuredContent.data.sports[0].sport_name, 'MLB [REDACTED]');
  }
  assert.deepEqual(service.calls.product.map(({ headers }) => headers['X-TheRundown-Key']), [KEY, DELEGATED, KEY]);
  assert.equal(service.calls.exchange.length, 2, 'one for initialize and one for the call');
});

test('without a credential a client can look around, and needs one for everything else', async (t) => {
  const service = await hosted(t);
  for (const [path] of ROUTES) {
    for (const [body, status] of [
      [rpc('tools/list'), 200],
      [rpc('resources/list'), 200],
      [rpc('resources/read', { uri: 'therundown://brief' }), 200],
      [rpc('ping'), 200],
      [{ jsonrpc: '2.0', method: 'notifications/initialized' }, 202],
      [rpc('resources/read', { uri: 'therundown://other' }), 401],
      [rpc('resources/read', ['therundown://brief']), 401],
      [rpc('prompts/list'), 401],
      [{ ...rpc('ping'), jsonrpc: '1.0' }, 401],
      [{ ...rpc('ping'), method: 5 }, 401],
    ]) {
      const answer = await service.send({ path, body });
      assert.equal(answer.status, status, `${path} ${JSON.stringify(body)}`);
      assert.equal(answer.headers['cache-control'], 'no-store');
      assert.equal(answer.headers['www-authenticate'], status === 401 && path === '/oauth/mcp' ? CHALLENGE : undefined);
    }
  }
  assert.equal((await service.send({ body: INITIALIZE })).status, 200);
  assert.equal((await service.send()).status, 401);
  // ChatGPT reads the security of a tool from a field of its own, which the MCP client would drop.
  for (const { securitySchemes, _meta } of (await service.send({ path: '/oauth/mcp', body: rpc('tools/list') })).json().result.tools) {
    assert.deepEqual([securitySchemes, _meta.securitySchemes], Array(2).fill([{ type: 'oauth2', scopes: ['mcp:read'] }]));
  }
  assert.deepEqual(service.calls, { product: [], exchange: [] });
});

test('a credential comes in exactly one header', async (t) => {
  const service = await hosted(t);
  for (const [path, headers] of [
    ['/mcp', { Authorization: 'Basic synthetic' }],
    ['/mcp', { ...withKey(), ...bearer(OTHER_KEY) }],
    ['/mcp', withKey([KEY, KEY])],
    ['/mcp', { Authorization: [`Bearer ${KEY}`, `Bearer ${KEY}`] }],
    ['/mcp', { ...bearer(KEY), 'X-API-Key': OTHER_KEY }],
    ['/mcp', { 'X-Auth-Token': KEY }],
    ['/mcp', withKey(`${KEY},${OTHER_KEY}`)],
    ['/mcp', withKey(`${KEY} ${OTHER_KEY}`)],
    ['/mcp', withKey('')],
    ['/mcp', bearer(`${KEY},${OTHER_KEY}`)],
    ['/oauth/mcp', withKey()],
    ['/oauth/mcp', { ...bearer(), ...withKey() }],
    ['/oauth/mcp', { ...bearer(), 'X-API-Key': KEY }],
    ['/oauth/mcp', { Authorization: 'Basic synthetic' }],
    ['/oauth/mcp', bearer(`${TOKEN},${OTHER_KEY}`)],
    ['/oauth/mcp', bearer('t'.repeat(8192))],
    ['/oauth/mcp', { Authorization: [`Bearer ${TOKEN}`, `Bearer ${TOKEN}`] }],
  ]) {
    // Also for a method that needs no credential.
    for (const body of [LIST_SPORTS, rpc('ping')]) {
      const answer = await service.send({ path, headers, body });
      assert.equal(answer.status, 401, `${path} ${JSON.stringify(headers)}`);
      assert.equal(answer.headers['www-authenticate'], path === '/oauth/mcp' ? CHALLENGE : undefined);
      assert.doesNotMatch(answer.text, /tenant|oauth-alpha/);
    }
  }
  assert.deepEqual(service.calls, { product: [], exchange: [] });
});

test('only JSON-RPC posts to the known paths of this host get through', async (t) => {
  const service = await hosted(t);
  const padded = JSON.stringify(INITIALIZE).padEnd(64 * 1024);
  for (const [how, status, message] of [
    [{ body: padded }, 200],
    [{ body: `${padded} ` }, 413, 'Request body exceeds 64 KiB.'],
    [{ body: '{"jsonrpc":' }, 400, 'Request body must contain valid JSON.'],
    [{ body: [INITIALIZE] }, 400, 'Request must contain one JSON-RPC object.'],
    [{ body: 'null' }, 400, 'Request must contain one JSON-RPC object.'],
    [{ body: '42' }, 400, 'Request must contain one JSON-RPC object.'],
    [{ headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: INITIALIZE }, 200],
    [{ headers: { 'Content-Type': 'text/plain' } }, 415, 'Content-Type must be application/json.'],
    [{ method: 'GET', body: '' }, 405, 'Only POST is supported.'],
    [{ headers: { Host: 'wrong.example' } }, 403, 'Request host or path is not allowed.'],
    [{ headers: { Origin: ORIGIN }, body: INITIALIZE }, 200],
    [{ headers: { Origin: 'https://other.example' } }, 403, 'Request origin is not allowed.'],
    [{ headers: { Origin: [ORIGIN, ORIGIN] } }, 403, 'Request origin is not allowed.'],
    ...['http://other.example/mcp', `/mcp?key=${KEY}`, `/oauth/mcp?token=${TOKEN}`, '/oauth/x/../mcp', '/oauth/%6dcp',
      '/oauth//mcp', '/x/../mcp', '/%6dcp', '//mcp'].map((path) => [{ path }, 403, 'Request host or path is not allowed.']),
  ]) {
    const answer = await service.send({ ...how, headers: { ...withKey(), ...how.headers } });
    assert.equal(answer.status, status, JSON.stringify(how).slice(0, 200));
    if (message) assert.equal(answer.json().error.message, message);
    assert.equal(answer.headers.allow, status === 405 ? 'POST' : undefined);
  }
  // A length over the limit is refused before the upload.
  const large = service.open({ headers: { ...withKey(), 'Content-Length': 64 * 1024 + 1 } });
  large.req.flushHeaders();
  assert.equal((await large.answer).status, 413);
  large.req.destroy();
  assert.deepEqual(service.calls, { product: [], exchange: [] });
});

test('browsers may call the MCP from its own origin, and ChatGPT may read the OAuth metadata', async (t) => {
  const service = await hosted(t);
  const portals = ['https://chatgpt.com', 'https://platform.openai.com'];
  const strangers = ['https://example.com', 'http://chatgpt.com', 'https://chatgpt.com.example.com', 'https://evil.chatgpt.com', 'null'];
  const preflight = (path, origin, method, headers) => service.send({ method: 'OPTIONS', path, body: '', headers: {
    Origin: origin, ...(method && { 'Access-Control-Request-Method': method }),
    ...(headers !== undefined && { 'Access-Control-Request-Headers': headers }),
  } });
  const cors = ({ headers }) => ['origin', 'methods', 'headers'].map((name) => headers[`access-control-allow-${name}`]);

  for (const path of ['/', '/mcp', '/oauth/mcp']) {
    const allowed = await preflight(path, ORIGIN, 'POST', 'authorization, content-type, MCP-Protocol-Version, x-therundown-key');
    assert.equal(allowed.status, 204);
    assert.deepEqual(cors(allowed), [ORIGIN, 'POST', 'Authorization, Content-Type, Mcp-Protocol-Version, X-TheRundown-Key']);
    assert.equal(allowed.headers.vary, 'Origin');
    assert.equal(allowed.headers['cache-control'], 'no-store');
    for (const [origin, method, headers] of [
      [ORIGIN, 'DELETE', 'authorization'], [ORIGIN, undefined, 'authorization'], [ORIGIN, 'POST'], [ORIGIN, 'POST', ''],
      [ORIGIN, 'POST', 'x-other'], [ORIGIN, 'POST', 'authorization, authorization'], [ORIGIN, ['POST', 'POST'], 'authorization'],
      ...[...portals, ...strangers].map((origin) => [origin, 'POST', 'authorization']),
    ]) assert.equal((await preflight(path, origin, method, headers)).status, 403, `${path} ${origin} ${method} ${headers}`);
    for (const Origin of portals) {
      const blocked = await service.send({ path, body: INITIALIZE, headers: { Origin } });
      assert.equal(blocked.status, 403);
      assert.deepEqual(cors(blocked), [undefined, undefined, undefined]);
    }
  }
  assert.equal((await service.send({ method: 'OPTIONS', body: '' })).status, 403, 'no origin');

  const path = OAUTH_METADATA_PATH;
  const read = (method, headers) => service.send({ method, path, headers, body: '' });
  for (const origin of portals) {
    for (const [method, body] of [['GET', { resource: OAUTH_RESOURCE, authorization_servers: ['https://auth.therundown.io'],
      scopes_supported: ['mcp:read'], bearer_methods_supported: ['header'] }], ['HEAD', '']]) {
      const answer = await read(method, { Origin: origin });
      assert.equal(answer.status, 200);
      assert.deepEqual(method === 'GET' ? answer.json() : answer.text, body);
      assert.deepEqual(cors(answer), [origin, 'GET, HEAD, OPTIONS', 'Mcp-Protocol-Version']);
      assert.equal(answer.headers.vary, 'Origin');
      assert.equal(answer.headers['cache-control'], 'no-store');
    }
    for (const [method, headers, status] of [
      ['GET', undefined, 204], ['HEAD', '', 204], ['GET', 'MCP-Protocol-Version', 204], ['POST', undefined, 403],
      [undefined, undefined, 403], ['GET', 'authorization', 403], ['GET', 'mcp-protocol-version, mcp-protocol-version', 403],
    ]) {
      const answer = await preflight(path, origin, method, headers);
      assert.equal(answer.status, status, `${method} ${headers}`);
      assert.equal(answer.headers['access-control-max-age'], status === 204 ? '600' : undefined);
    }
    const write = await read('POST', { Origin: origin });
    assert.equal(write.status, 403);
    assert.deepEqual(cors(write), [undefined, undefined, undefined]);
  }
  for (const Origin of strangers) assert.equal((await read('GET', { Origin })).status, 403);
  assert.deepEqual(cors(await read('GET')), [undefined, undefined, undefined]);
  const write = await read('POST');
  assert.deepEqual([write.status, write.headers.allow], [405, 'GET, HEAD']);
  assert.deepEqual(service.calls, { product: [], exchange: [] });
});

test('without its secret the adapter has no OAuth', async (t) => {
  const service = await hosted(t, { exchangeSecret: undefined });
  assert.equal((await service.send({ method: 'GET', path: OAUTH_METADATA_PATH, body: '' })).status, 404);
  for (const headers of [bearer(), {}]) assert.equal((await service.send({ path: '/oauth/mcp', headers, body: INITIALIZE })).status, 503);
  assert.equal((await service.send({ headers: withKey() })).status, 200);
});

test('an OAuth client without a valid token is told to connect the account', async (t) => {
  const service = await hosted(t, { exchange: () => json({ error: 'invalid_token' }, { status: 401 }) });
  for (const [headers, exchanges] of [[{}, 0], [bearer(), 1]]) {
    const path = '/oauth/mcp';
    const initialize = await service.send({ path, headers, body: INITIALIZE });
    assert.deepEqual([initialize.status, initialize.headers['www-authenticate']], [401, CHALLENGE]);
    assert.equal(service.calls.exchange.length, exchanges);
    // Only ChatGPT can connect an account, so the refusal names the address for every other app.
    if (!exchanges) assert.match(initialize.json().error.message, /ChatGPT only\. Other apps use https:\/\/mcp\.therundown\.io\/mcp with an API key\.$/);
    // ChatGPT looks for the challenge of a tool call inside its result.
    for (const id of ['call-1', 7]) {
      const called = await service.send({ path, headers, body: { ...LIST_SPORTS, id } });
      assert.deepEqual([called.status, called.headers['www-authenticate']], [200, RECONNECT]);
      const { result, ...rest } = called.json();
      assert.deepEqual(rest, { jsonrpc: '2.0', id });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, headers.Authorization ? /Reconnect your TheRundown account/ : /Connect a TheRundown account/);
      assert.deepEqual(result._meta, { 'mcp/www_authenticate': [RECONNECT] });
    }
    for (const body of [{ ...LIST_SPORTS, id: null }, { ...LIST_SPORTS, params: {} }, { ...LIST_SPORTS, params: null }]) {
      assert.equal((await service.send({ path, headers, body })).status, 401, JSON.stringify(body));
    }
  }
  assert.deepEqual(service.calls.product, []);
});

test('every OAuth request is exchanged anew, and Product sees only the delegated key', async (t) => {
  const service = await hosted(t);
  for (let i = 0; i < 2; i += 1) assert.equal((await service.send({ path: '/oauth/mcp', headers: bearer() })).status, 200);
  const { exchange, product } = service.calls;
  assert.deepEqual([exchange.length, product.length], [2, 2]);
  for (const { signal, ...sent } of exchange) {
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(sent, {
      url: OAUTH_EXCHANGE_URL, method: 'POST', redirect: 'error', cache: 'no-store', body: JSON.stringify({ resource: OAUTH_RESOURCE }),
      headers: { ...bearer(), 'X-TheRundown-MCP-Service': SECRET, 'Content-Type': 'application/json', Accept: 'application/json' },
    });
  }
  for (const { url, headers: { 'User-Agent': program, ...headers } } of product) {
    assert.equal(url, 'https://therundown.io/api/v2/sports');
    assert.match(program, /^therundown-data\//);
    assert.deepEqual(headers, { 'X-TheRundown-Key': DELEGATED, Accept: 'application/json' });
  }
});

test('an exchange that fails ends the request with its own status', async (t) => {
  let status;
  const service = await hosted(t, {
    exchange: () => json({ error: `${TOKEN} ${SECRET} ${DELEGATED}` }, { status, headers: { 'retry-after': '7' } }),
  });
  for (const [from, to, message] of [
    [403, 403, /does not have active Product API access/], [429, 429, /rate limited/],
    [500, 503, /temporarily unavailable/], [302, 503, /temporarily unavailable/], [201, 503, /temporarily unavailable/],
  ]) {
    status = from;
    const answer = await service.send({ path: '/oauth/mcp', headers: bearer() });
    assert.equal(answer.status, to);
    assert.match(answer.json().error.message, message);
    assert.equal(answer.json().error.data.limit_reason, null);
    assert.equal(answer.json().error.data.retry_after, from === 429 ? 7 : null);
    assert.equal(answer.headers['retry-after'], from === 429 ? '7' : undefined);
    assert.doesNotMatch(answer.text, /oauth-alpha|service-secret|mcp1/);
  }
  assert.equal(service.calls.exchange.length, 5);
  assert.deepEqual(service.calls.product, []);
});

test('a credential from the exchange is used only when all of it is right', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-03-02T00:00:00Z'));
  let answer;
  const service = await hosted(t, { exchange: () => answer() });
  const right = { expires_at: '2026-03-02T00:00:30Z' };
  const body = (overrides) => () => json(grant({ ...right, ...overrides }));
  const padded = (bytes) => () => new Response(JSON.stringify(grant(right)).padEnd(bytes), { headers: { 'content-type': 'application/json' } });
  for (const [i, [exchange, status]] of [
    [body(), 200],
    [body({ expires_at: '2026-03-02T00:01:05.000Z' }), 200],
    [body({ expires_at: '2026-03-02T00:01:05.001Z' }), 503],
    [body({ expires_at: '2026-03-02T00:00:00Z' }), 503],
    [body({ expires_at: '2026-02-30T00:00:30Z' }), 503], // Date.parse would take it as March 2.
    [body({ expires_at: '2026-03-01T24:00:30Z' }), 503],
    [body({ expires_at: 'invalid' }), 503],
    [body({ expires_at: 1772409630000 }), 503],
    [body({ extra: true }), 503],
    [body({ scope: undefined }), 503],
    [body({ scope: 'mcp:write' }), 503],
    [body({ resource: 'https://other.example/oauth/mcp' }), 503],
    [body({ account_id: 'unknown' }), 503],
    [body({ account_id: 5 }), 503],
    ...[KEY, 'mcp1.two keys', 'mcp1.raw:signed:blob', 'mcp1.a', `mcp1.${'a'.repeat(4096)}`, 5].map((api_key) => [body({ api_key }), 503]),
    [() => json(null), 503],
    [() => json([]), 503],
    [() => new Response('{bad json', { headers: { 'content-type': 'application/json' } }), 503],
    [() => new Response(null, { headers: { 'content-type': 'application/json' } }), 503],
    [() => json(grant(right), { headers: { 'content-type': 'text/plain' } }), 503],
    [() => json(grant(right), { headers: { 'content-type': 'Application/JSON; charset=utf-8' } }), 200],
    [padded(16 * 1024), 200],
    [padded(16 * 1024 + 1), 503],
    [() => json(grant(right), { headers: { 'content-length': '16385' } }), 503],
    [() => json(grant(right), { headers: { 'content-length': 'many' } }), 503],
    [() => { throw new TypeError('fetch failed'); }, 503],
  ].entries()) {
    answer = exchange;
    const { length } = service.calls.product;
    assert.equal((await service.send({ path: '/oauth/mcp', headers: bearer() })).status, status, `answer ${i}`);
    assert.equal(service.calls.product.length - length, status === 200 ? 1 : 0);
  }
});

test('a token that Product refuses also asks to reconnect, after one attempt', async (t) => {
  const service = await hosted(t, { product: () => json({ error: 'revoked' }, { status: 401 }) });
  const { result } = (await service.send({ path: '/oauth/mcp', headers: bearer() })).json();
  assert.deepEqual([result.isError, result.structuredContent.status], [true, 401]);
  assert.deepEqual(result._meta, { 'mcp/www_authenticate': [RECONNECT] });
  assert.deepEqual([service.calls.exchange.length, service.calls.product.length], [1, 1]);
  const { result: withoutOAuth } = (await service.send({ headers: withKey() })).json();
  assert.deepEqual([withoutOAuth.isError, withoutOAuth._meta], [true, undefined]);
});

test('one key or account has eight requests at once, and the others keep their places', async (t) => {
  const other = 'abcdef1234567890abcdef1234567890';
  const oauth = (token) => ({ path: '/oauth/mcp', headers: bearer(token) });
  for (const [first, ninths, stranger] of [
    [{ headers: withKey() }, [{ headers: withKey() }], { headers: withKey(OTHER_KEY) }],
    [oauth(), [oauth(), oauth('another-token')], oauth('stranger')],
  ]) {
    const full = Promise.withResolvers();
    const hold = Promise.withResolvers();
    const service = await hosted(t, {
      exchange: ({ headers }) => json(grant({ account_id: headers.Authorization === 'Bearer stranger' ? other : ACCOUNT })),
      product: async () => {
        if (service.calls.product.length === 8) full.resolve();
        if (service.calls.product.length <= 8) await hold.promise;
        return json({ sports: [] });
      },
    });
    const running = Array.from({ length: 8 }, () => service.send(first));
    await full.promise;
    for (const ninth of ninths) {
      const busy = await service.send(ninth);
      assert.deepEqual([busy.status, busy.headers['retry-after']], [429, '1']);
      assert.deepEqual(busy.json().error.data, { status: 429, plan: null, missing_entitlement: null, required_plan: null, retry_after: 1,
        remaining_points: null, monthly_remaining_points: null, limit_reason: 'mcp_capacity' });
    }
    assert.equal(service.calls.product.length, 8);
    assert.equal((await service.send(stranger)).status, 200);
    hold.resolve();
    for (const answer of await Promise.all(running)) assert.equal(answer.status, 200);
    for (const ninth of ninths) assert.equal((await service.send(ninth)).status, 200);
  }
});

test('an unfinished upload holds its place until the client leaves or the time is up', async (t) => {
  const deadlines = heldTimers(t, 4321);
  const service = await hosted(t, { maxConcurrent: 1, requestTimeoutMs: 4321 });
  for (const headers of [withKey(), {}]) {
    for (const end of [({ req }) => req.destroy(), async ({ answer }) => {
      deadlines.at(-1)();
      assert.equal((await answer).status, 408);
    }]) {
      const arrived = once(service.server, 'request');
      const upload = service.open({ headers: { ...headers, 'Content-Length': 4096 } });
      upload.req.write('{"jsonrpc":');
      await arrived;
      for (const others of [withKey(OTHER_KEY), {}]) assert.equal((await service.send({ headers: others, body: INITIALIZE })).status, 429);
      await end(upload);
      assert.equal((await whenFree(() => service.send({ body: INITIALIZE }))).status, 200);
      upload.req.destroy();
    }
  }
  assert.deepEqual(service.calls, { product: [], exchange: [] });
});

// The first upstream request is the Product call on /mcp and the token exchange on /oauth/mcp.
for (const [[path, headers], timedOut] of [[ROUTES[0], 200], [ROUTES[1], 408]]) {
  const hostedOnce = (t, first, options) => {
    const answers = [first];
    const answer = (usual) => (init) => (answers.pop() ?? usual)(init);
    return hosted(t, { exchange: answer(() => json(grant())), product: answer(() => json({ sports: [] })), maxConcurrent: 1, ...options });
  };

  test(`${path}: a client that leaves aborts the upstream request, and its place stays taken until the abort settles`, async (t) => {
    const started = Promise.withResolvers();
    const aborted = Promise.withResolvers();
    const service = await hostedOnce(t, ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => aborted.resolve(reject), { once: true });
      started.resolve();
    }));
    const { req } = service.open({ path, headers });
    req.end(JSON.stringify(LIST_SPORTS));
    await started.promise;
    req.destroy();
    const settle = await aborted.promise;
    assert.equal((await service.send({ path, headers })).status, 429);
    settle(new DOMException('Aborted', 'AbortError'));
    assert.equal((await whenFree(() => service.send({ path, headers }))).status, 200);
  });

  test(`${path}: the deadline cancels an open upstream body, and its place stays taken until the cancellation settles`, async (t) => {
    const deadlines = heldTimers(t, 4321);
    const reading = Promise.withResolvers();
    const cancelled = Promise.withResolvers();
    const settled = Promise.withResolvers();
    const service = await hostedOnce(t, () => openBody({
      read: reading.resolve, cancel: () => { cancelled.resolve(); return settled.promise; },
    }), { requestTimeoutMs: 4321 });
    const first = service.send({ path, headers });
    await reading.promise;
    deadlines[0]();
    await cancelled.promise;
    assert.equal((await service.send({ path, headers })).status, 429);
    settled.resolve();
    assert.equal((await first).status, timedOut);
    assert.equal((await whenFree(() => service.send({ path, headers }))).status, 200);
  });
}

test('a slow upload, the OAuth exchange and the Product call share one deadline', async (t) => {
  const deadlines = heldTimers(t, 4321);
  const product = Promise.withResolvers();
  const service = await hosted(t, { requestTimeoutMs: 4321, product: ({ signal }) => {
    product.resolve(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const body = JSON.stringify(LIST_SPORTS);
  const arrived = once(service.server, 'request');
  const { req, answer } = service.open({ path: '/oauth/mcp', headers: { ...bearer(), 'Content-Length': Buffer.byteLength(body) } });
  req.write(body.slice(0, 1));
  await arrived;
  req.end(body.slice(1));
  const signal = await product.promise;
  assert.equal(signal.aborted, false);
  assert.equal(deadlines.length, 1);
  deadlines[0]();
  assert.equal(signal.aborted, true);
  assert.equal((await answer).json().result.structuredContent.error, 'request_failed');
});

test('a client that hangs up stops its call to Product', { timeout: 10_000 }, async (t) => {
  const called = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const service = await hosted(t, { product: ({ signal }) => {
    signal.addEventListener('abort', stopped.resolve);
    called.resolve();
    return stopped.promise.then(() => { throw signal.reason; });
  } });
  const { req } = service.open({ headers: withKey() });
  req.end(JSON.stringify(LIST_SPORTS));
  await called.promise;
  req.destroy();
  await stopped.promise;
});

test("a tool's own deadline also cancels an open Product body", { timeout: 10_000 }, async (t) => {
  const tool = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => tool.signal);
  const cancelled = Promise.withResolvers();
  const service = await hosted(t, { product: () => openBody({ read: () => tool.abort(), cancel: cancelled.resolve }) });
  assert.equal((await service.send({ headers: withKey() })).json().result.isError, true);
  await cancelled.promise;
});

test('a live capture over OAuth uses the delegated key and has closed its socket before it answers', async (t) => {
  const durations = heldTimers(t, 4999);
  const captures = [];
  const { WebSocketImpl, seen } = await streamServer(t, (peer, { headers }) => {
    captures.push({ peer, headers });
    peer.send(JSON.stringify({ type: 'delta', affiliate_id: 19, price: 110, label: DELEGATED, api_key: 'private' }));
  }, { quiet: () => durations[0]() });
  const service = await hosted(t, { WebSocketImpl });
  const capture = (headers) => service.send({ path: '/oauth/mcp', headers, body: CAPTURE });
  assert.equal((await capture({})).json().result.isError, true);
  assert.equal(seen.length, 0);

  const { isError, structuredContent } = (await capture(bearer())).json().result;
  assert.equal(isError, undefined);
  assert.equal(structuredContent.stop_reason, 'duration_limit');
  assert.deepEqual(structuredContent.frames, [{ type: 'delta', affiliate_id: 19, price: 110, label: '[redacted]' }]);
  const [{ peer, headers }] = captures;
  assert.equal(captures.length, 1);
  assert.equal(headers['x-therundown-key'], DELEGATED);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers['x-therundown-mcp-service'], undefined);
  assert.notEqual(peer.readyState, peer.OPEN);
});

test('the request deadline ends a live capture and frees its place', async (t) => {
  const deadlines = heldTimers(t, 4321);
  const closed = [];
  const { WebSocketImpl } = await streamServer(t, (peer) => closed.push(once(peer, 'close')), { quiet: () => deadlines.at(-1)() });
  const service = await hosted(t, { WebSocketImpl, maxConcurrent: 1, requestTimeoutMs: 4321 });
  for (let run = 0; run < 2; run += 1) {
    const { result } = (await whenFree(() => service.send({ path: '/oauth/mcp', headers: bearer(), body: CAPTURE }))).json();
    assert.deepEqual([result.isError, result.structuredContent.error], [true, 'request_aborted']);
    await closed[run];
  }
});

test('the hedge tools are there only when they are switched on', async (t) => {
  for (const [includeHedgeTools, names] of [[undefined, TOOL_NAMES], ['', TOOL_NAMES], ['FALSE', TOOL_NAMES], ['0', TOOL_NAMES],
    ['1', ALL_TOOL_NAMES], ['True', ALL_TOOL_NAMES], [true, ALL_TOOL_NAMES]]) {
    const service = await hosted(t, { includeHedgeTools });
    const { tools } = (await service.send({ body: rpc('tools/list') })).json().result;
    assert.deepEqual(tools.map(({ name }) => name), names);
    const called = (await service.send({ headers: withKey(), body: callTool(HIDDEN_HEDGE_TOOLS[0]) })).json();
    assert.equal(Boolean(called.error ?? called.result.isError), names === TOOL_NAMES);
  }
});
