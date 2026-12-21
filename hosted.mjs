import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createDataServer } from './server.mjs';
import { exchangeOAuthCredential, isJson, OAuthExchangeError, OAUTH_METADATA, OAUTH_METADATA_PATH, OAUTH_RESOURCE, OAUTH_SCOPE } from './oauth.mjs';

const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_CONCURRENCY = 16;
const MAX_CONCURRENCY = 64;
// An agent sends several tool calls at once. One caller still cannot take every slot.
const MAX_PER_CALLER = 8;
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const LOOPBACK_HOSTS = ['127.0.0.1', '::1', 'localhost'];
const PATHS = ['/', '/mcp', '/oauth/mcp', OAUTH_METADATA_PATH];
const CREDENTIAL_ALIASES = [
  'api-key', 'api_key', 'apikey', 'x-api-key', 'x-api-token', 'x-auth-token',
  'x-rundown-key', 'x-therundown-api-key',
];
const DISCOVERY_METHODS = ['initialize', 'notifications/initialized', 'tools/list', 'resources/list', 'ping'];
const MCP_CORS = { methods: 'POST', headers: 'Authorization, Content-Type, Mcp-Protocol-Version, X-TheRundown-Key' };
// ChatGPT's plugin portal reads the public protected-resource metadata from
// these browser origins. They receive CORS on that one read-only document only;
// every MCP endpoint keeps the single configured-origin policy.
const METADATA_CORS_ORIGINS = ['https://chatgpt.com', 'https://platform.openai.com'];
const METADATA_CORS = { methods: 'GET, HEAD, OPTIONS', headers: 'Mcp-Protocol-Version' };

function configError(message) {
  throw new Error(`Invalid hosted MCP configuration: ${message}`);
}

function positiveInteger(value, fallback, label, max) {
  if (value === undefined || value === '') return fallback;
  if (!/^[1-9]\d*$/.test(String(value))) configError(`${label} must be a positive integer.`);
  if (Number(value) > max) configError(`${label} must be at most ${max}.`);
  return Number(value);
}

function booleanFlag(value, label) {
  const text = value === undefined ? '' : String(value).toLowerCase();
  if (!['', '0', 'false', '1', 'true'].includes(text)) configError(`${label} must be true, false, 1, or 0.`);
  return text === '1' || text === 'true';
}

const isLoopback = (url) => LOOPBACK_HOSTS.includes(url.hostname.replace(/^\[|\]$/g, ''));

function publicOriginPolicy(value) {
  if (!value) configError('THERUNDOWN_MCP_PUBLIC_ORIGIN is required.');
  if (!URL.canParse(value)) configError('THERUNDOWN_MCP_PUBLIC_ORIGIN must be an absolute origin.');
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    configError('THERUNDOWN_MCP_PUBLIC_ORIGIN must contain only an origin.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url))) {
    configError('THERUNDOWN_MCP_PUBLIC_ORIGIN must use HTTPS outside loopback tests.');
  }
  return url;
}

function sendJson(res, status, value, headers = {}) {
  const text = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
    ...headers,
  });
  res.end(text);
}

function jsonError(res, status, message, headers = {}, limitReason = null) {
  if (res.headersSent || res.destroyed) return;
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message, data: {
    status, plan: null, missing_entitlement: null, required_plan: null,
    retry_after: headers['retry-after'] ? Number(headers['retry-after']) : null,
    remaining_points: null, monthly_remaining_points: null, limit_reason: limitReason,
  } }, id: null }, headers);
}

const tooBusy = (res) => jsonError(res, 429, 'Request capacity is busy. Retry after one second.', { 'retry-after': '1' }, 'mcp_capacity');

// MCP tool errors must carry the OAuth challenge inside the result for ChatGPT
// to offer account linking. This is an error envelope, never anonymous data.
function oauthToolError(res, body, challenge, message) {
  if (body?.jsonrpc !== '2.0' || body.method !== 'tools/call'
    || !(typeof body.id === 'string' || (typeof body.id === 'number' && Number.isFinite(body.id)))
    || !body.params || typeof body.params.name !== 'string') return false;
  sendJson(res, 200, { jsonrpc: '2.0', id: body.id, result: {
    isError: true,
    content: [{ type: 'text', text: message }],
    _meta: { 'mcp/www_authenticate': [challenge] },
  } }, { 'www-authenticate': challenge });
  return true;
}

// Node joins or drops repeated headers in `req.headers`, so count them in the raw list.
const headerCount = (req, ...names) => (
  req.rawHeaders.filter((name, index) => index % 2 === 0 && names.includes(name.toLowerCase())).length);

const hasCredentialInput = (req) => headerCount(req, 'x-therundown-key', 'authorization', ...CREDENTIAL_ALIASES) > 0;

// Exactly one credential header. A key or token is one value: reject whitespace and comma lists,
// so clients and proxies cannot interpret the credential differently.
function credentialFrom(req, isOAuth) {
  const keys = headerCount(req, 'x-therundown-key');
  if (headerCount(req, ...CREDENTIAL_ALIASES) || keys + headerCount(req, 'authorization') !== 1 || (isOAuth && keys)) return undefined;
  const raw = req.headers[keys ? 'x-therundown-key' : 'authorization'];
  if (isOAuth && raw.length > 8192) return undefined;
  return (keys ? /^([^\s,]+)$/ : /^Bearer ([^\s,]+)$/).exec(raw)?.[1];
}

// Metadata discovery is deliberately narrow: it can tell a client what this
// server is and how to use it, but can never reach the Product API. Every
// other JSON-RPC method still needs the route's credential at the HTTP boundary.
const isAnonymousDiscoveryRequest = ({ jsonrpc, method, params }) => jsonrpc === '2.0'
  && (DISCOVERY_METHODS.includes(method) || (method === 'resources/read' && params?.uri === 'therundown://brief'));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(req, signal) {
  const tooLarge = () => new RequestError(413, 'Request body exceeds 64 KiB.');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw tooLarge();
  const chunks = [];
  let size = 0;
  const overflow = new Promise((_, reject) => {
    req.on('data', (chunk) => {
      size += chunk.length;
      chunks.push(chunk);
      if (size <= MAX_BODY_BYTES) return;
      req.pause();
      reject(tooLarge());
    });
  });
  await Promise.race([once(req, 'end', { signal }), overflow]);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Request body must contain valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Request must contain one JSON-RPC object.');
  return body;
}

// The CORS rules for the one Origin header of a request, if that origin may call this path.
function corsFor(req, policy) {
  const { origin } = req.headers;
  if (headerCount(req, 'origin') !== 1) return undefined;
  if (req.url === OAUTH_METADATA_PATH && METADATA_CORS_ORIGINS.includes(origin)
    && METADATA_CORS.methods.split(', ').includes(req.method)) return METADATA_CORS;
  return origin === policy.origin ? MCP_CORS : undefined;
}

function answerPreflight(req, res, cors) {
  const isMetadata = cors === METADATA_CORS;
  const method = headerCount(req, 'access-control-request-method') === 1 && req.headers['access-control-request-method'];
  const lists = headerCount(req, 'access-control-request-headers');
  const names = (req.headers['access-control-request-headers'] ?? '').toLowerCase().split(',').map((name) => name.trim());
  const allowed = cors?.headers.toLowerCase().split(', ');
  // Only a request for the metadata document may name no header.
  if (!cors || !(isMetadata ? ['GET', 'HEAD'] : ['POST']).includes(method) || lists > 1 || new Set(names).size !== names.length
    || !(names.every((name) => allowed.includes(name)) || (isMetadata && names.join() === ''))) {
    jsonError(res, 403, 'CORS preflight is not allowed.');
    return;
  }
  res.writeHead(204, { 'cache-control': 'no-store', ...(isMetadata ? { 'access-control-max-age': '600' } : {}) });
  res.end();
}

function abortableResponse(response, signal) {
  if (!response?.body) return { response, bodyDone: Promise.resolve() };
  const reader = response.body.getReader();
  let finish;
  const bodyDone = new Promise((resolve) => { finish = resolve; });
  let finished = false;
  let aborting = false;
  const close = () => {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', abort);
    finish();
  };
  const abort = () => {
    // Cancel the original reader, including after the wrapper is locked by the
    // JSON parser. This stops native response bodies instead of merely ending
    // a local wrapper stream.
    aborting = true;
    reader.cancel().catch(() => {}).finally(close);
  };
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          if (!aborting) close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
        if (!aborting) close();
      }
    },
    cancel() {
      aborting = true;
      return reader.cancel().catch(() => {}).finally(close);
    },
  });
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  return {
    response: new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }),
    bodyDone,
  };
}

/**
 * Make the Streamable HTTP adapter. It is intentionally not started by
 * import, and does not assert that any public hostname is currently deployed.
 */
export function createHostedServer({
  publicOrigin = process.env.THERUNDOWN_MCP_PUBLIC_ORIGIN,
  fetchImpl = fetch,
  maxConcurrent = process.env.THERUNDOWN_MCP_MAX_CONCURRENT,
  requestTimeoutMs = process.env.THERUNDOWN_MCP_REQUEST_TIMEOUT_MS,
  exchangeSecret = process.env.THERUNDOWN_MCP_EXCHANGE_SECRET,
  includeHedgeTools = process.env.THERUNDOWN_MCP_INCLUDE_HEDGE_TOOLS,
  WebSocketImpl,
} = {}) {
  const policy = publicOriginPolicy(publicOrigin);
  const concurrencyCap = positiveInteger(maxConcurrent, DEFAULT_CONCURRENCY, 'THERUNDOWN_MCP_MAX_CONCURRENT', MAX_CONCURRENCY);
  const timeoutMs = positiveInteger(requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, 'THERUNDOWN_MCP_REQUEST_TIMEOUT_MS', 60_000);
  const exposeHedgeTools = booleanFlag(includeHedgeTools, 'THERUNDOWN_MCP_INCLUDE_HEDGE_TOOLS');
  if (typeof fetchImpl !== 'function') configError('fetchImpl must be a function.');
  if (exchangeSecret !== undefined && (typeof exchangeSecret !== 'string'
    || !exchangeSecret || exchangeSecret.length > 4096 || /[\s,]/.test(exchangeSecret))) {
    configError('THERUNDOWN_MCP_EXCHANGE_SECRET must be a single secret header value.');
  }
  if (exchangeSecret && policy.origin !== new URL(OAUTH_RESOURCE).origin && !isLoopback(policy)) {
    configError('OAuth requires the registered mcp.therundown.io resource origin.');
  }
  const oauthChallenge = { 'www-authenticate': `Bearer resource_metadata="${policy.origin}${OAUTH_METADATA_PATH}", scope="${OAUTH_SCOPE}"` };
  const linkingChallenge = `${oauthChallenge['www-authenticate']}, error="invalid_token", error_description="Connect or reconnect your TheRundown account to continue"`;

  let activeTotal = 0;
  const activeByCaller = new Map(); // digest of a key, token or account: its active requests
  const enter = (digest) => {
    const count = activeByCaller.get(digest) ?? 0;
    if (count === MAX_PER_CALLER) return false;
    activeByCaller.set(digest, count + 1);
    return true;
  };
  const leave = (digest) => {
    const count = activeByCaller.get(digest) - 1;
    if (count) activeByCaller.set(digest, count);
    else activeByCaller.delete(digest);
  };

  const httpServer = createServer(async (req, res) => {
    const cors = corsFor(req, policy);
    if (cors) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      res.setHeader('access-control-allow-headers', cors.headers);
      res.setHeader('access-control-allow-methods', cors.methods);
      res.setHeader('vary', 'Origin');
    } else if (headerCount(req, 'origin')) {
      jsonError(res, 403, 'Request origin is not allowed.');
      return;
    }
    if (headerCount(req, 'host') !== 1 || req.headers.host !== policy.host || !PATHS.includes(req.url)) {
      jsonError(res, 403, 'Request host or path is not allowed.');
      return;
    }
    if (req.url === OAUTH_METADATA_PATH) {
      if (!exchangeSecret) jsonError(res, 404, 'OAuth account linking is unavailable.');
      else if (req.method === 'OPTIONS' && cors === METADATA_CORS) answerPreflight(req, res, cors);
      else if (req.method !== 'GET' && req.method !== 'HEAD') jsonError(res, 405, 'Only GET is supported.', { allow: 'GET, HEAD' });
      else sendJson(res, 200, OAUTH_METADATA);
      return;
    }
    if (req.method === 'OPTIONS') {
      answerPreflight(req, res, cors);
      return;
    }
    if (req.method !== 'POST') {
      jsonError(res, 405, 'Only POST is supported.', { allow: 'POST' });
      return;
    }
    if (!isJson(req.headers['content-type'])) {
      jsonError(res, 415, 'Content-Type must be application/json.');
      return;
    }
    const isOAuth = req.url === '/oauth/mcp';
    if (isOAuth && !exchangeSecret) {
      jsonError(res, 503, 'OAuth account linking is unavailable.');
      return;
    }
    const credential = credentialFrom(req, isOAuth);
    if (!credential && hasCredentialInput(req)) {
      jsonError(res, 401, isOAuth ? 'Send one OAuth access token in Authorization: Bearer.'
        : 'Send a Product API key in exactly one header: X-TheRundown-Key or Authorization: Bearer.', isOAuth ? oauthChallenge : {});
      return;
    }
    // Admission happens before reading a body, including for the one shared
    // anonymous identity. Slow uploads cannot bypass the existing process cap.
    // The map contains only namespaced digests, never customer credentials.
    const keyDigest = createHash('sha256')
      .update(JSON.stringify([credential ? (isOAuth ? 'oauth' : 'authenticated') : 'anonymous', credential ?? '']))
      .digest('base64url');
    if (activeTotal >= concurrencyCap || !enter(keyDigest)) {
      tooBusy(res);
      return;
    }
    activeTotal += 1;

    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    const pendingFetches = new Set();
    let accountDigest;
    let body;
    const track = (promise) => {
      pendingFetches.add(promise);
      promise.finally(() => pendingFetches.delete(promise)).catch(() => {});
      return promise;
    };
    // The signal of every upstream call includes this request's own signal.
    const trackedFetch = (url, init) => track((async () => {
      const { response, bodyDone } = abortableResponse(await fetchImpl(url, init), init.signal);
      track(bodyDone);
      return response;
    })());
    // `aborted` catches a client that stops while sending a body. `close` only
    // aborts a response that has not finished, so normal JSON response cleanup
    // does not cancel a completed call.
    req.once('aborted', abort);
    res.once('close', () => {
      if (!res.writableEnded) abort();
    });

    try {
      body = await readJsonBody(req, controller.signal);
      controller.signal.throwIfAborted();
      // OAuth initialization must challenge before protocol negotiation;
      // authenticated initialization uses the same fresh exchange as tool calls.
      const discovery = isAnonymousDiscoveryRequest(body)
        && !(isOAuth && body.method === 'initialize');
      if (!credential && !discovery) {
        if (isOAuth && oauthToolError(res, body, linkingChallenge,
          'Connect a TheRundown account with OAuth before calling this tool.')) return;
        jsonError(res, 401, isOAuth ? 'Connect a TheRundown account with OAuth before calling this method. This address works in ChatGPT only. Other apps use https://mcp.therundown.io/mcp with an API key.'
          : 'Send a Product API key in exactly one header: X-TheRundown-Key or Authorization: Bearer.', isOAuth ? oauthChallenge : {});
        return;
      }
      let apiKey = isOAuth ? null : credential;
      let expiresAt;
      if (isOAuth && !discovery) {
        const resolved = await exchangeOAuthCredential(credential, exchangeSecret, trackedFetch, controller.signal);
        controller.signal.throwIfAborted();
        const digest = createHash('sha256').update(resolved.accountId).digest('base64url');
        if (!enter(digest)) {
          tooBusy(res);
          return;
        }
        accountDigest = digest;
        apiKey = resolved.apiKey;
        expiresAt = resolved.expiresAt;
      }
      const server = createDataServer({ apiKey: apiKey ?? null, fetchImpl: trackedFetch, oauthSecurity: isOAuth,
        signal: controller.signal, expiresAt, WebSocketImpl, includeHedgeTools: exposeHedgeTools, oauthChallenge: linkingChallenge });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        enableDnsRebindingProtection: true,
        allowedHosts: [policy.host],
        allowedOrigins: [policy.origin],
      });
      try {
        // Hono's Node bridge preserves this pre-set header when it writes the
        // transport's JSON response. Error responses set it independently.
        res.setHeader('cache-control', 'no-store');
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } finally {
        await Promise.allSettled([...pendingFetches]);
        await Promise.allSettled([transport.close(), server.close()]);
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      const { status, message } = controller.signal.aborted ? { status: 408, message: 'Request timed out or was cancelled.' }
        : error instanceof OAuthExchangeError || error instanceof RequestError ? error
        : { status: 500, message: 'Unable to process the request.' };
      if (status === 401 && oauthToolError(res, body, linkingChallenge, message)) return;
      jsonError(res, status, message, status === 401 ? oauthChallenge
        : Number.isInteger(error.retryAfter) ? { 'retry-after': String(error.retryAfter) } : {});
    } finally {
      await Promise.allSettled([...pendingFetches]);
      clearTimeout(timer);
      req.off('aborted', abort);
      leave(keyDigest);
      if (accountDigest) leave(accountDigest);
      activeTotal -= 1;
    }
  });
  httpServer.maxConnections = concurrencyCap * 8;
  httpServer.headersTimeout = Math.min(timeoutMs, 10_000);
  httpServer.requestTimeout = timeoutMs;
  httpServer.keepAliveTimeout = 5_000;
  httpServer.maxRequestsPerSocket = 100;
  return httpServer;
}

export async function listenHostedServer(options = {}) {
  const server = createHostedServer(options);
  const bindHost = options.bindHost ?? process.env.THERUNDOWN_MCP_BIND_HOST ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.includes(bindHost)) configError('THERUNDOWN_MCP_BIND_HOST must be loopback.');
  const port = positiveInteger(options.port ?? process.env.THERUNDOWN_MCP_PORT, 3000, 'THERUNDOWN_MCP_PORT', 65535);
  server.listen(port, bindHost);
  await once(server, 'listening');
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await listenHostedServer();
    process.stderr.write('TheRundown hosted MCP adapter is listening on loopback. Public rollout is operator-managed.\n');
  } catch {
    process.stderr.write('Unable to start the hosted MCP adapter. Check loopback bind and public-origin configuration.\n');
    process.exitCode = 1;
  }
}
