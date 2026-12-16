import { z } from 'zod';
import { readBoundedJson } from './server.mjs';

export const OAUTH_RESOURCE = 'https://mcp.therundown.io/oauth/mcp';
export const OAUTH_ISSUER = 'https://auth.therundown.io';
export const OAUTH_SCOPE = 'mcp:read';
export const OAUTH_METADATA_PATH = '/.well-known/oauth-protected-resource/oauth/mcp';
export const OAUTH_EXCHANGE_URL = `${OAUTH_ISSUER}/mcp/exchange/`;
const MAX_EXCHANGE_BYTES = 16 * 1024;

export const OAUTH_METADATA = Object.freeze({
  resource: OAUTH_RESOURCE,
  authorization_servers: [OAUTH_ISSUER],
  scopes_supported: [OAUTH_SCOPE],
  bearer_methods_supported: ['header'],
});

const MESSAGES = {
  401: 'OAuth access was rejected. Reconnect your TheRundown account.',
  403: 'The connected account does not have active Product API access.',
  429: 'Account access is rate limited. Do not automatically retry.',
  503: 'OAuth account access is temporarily unavailable.',
};

export class OAuthExchangeError extends Error {
  constructor(status, retryAfter = null) {
    super(MESSAGES[status]);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export const isJson = (contentType) => contentType?.split(';', 1)[0].trim().toLowerCase() === 'application/json';

// Citizen emits UTC seconds. Also accept canonical millisecond ISO output;
// reject Date.parse's calendar normalization (e.g. February 30 or 24:00).
const expiryTime = (value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(?<=:\d{2})Z$/, '.000Z') ? time : NaN;
};
const grant = z.strictObject({
  api_key: z.string().max(4096).regex(/^mcp1\.[A-Za-z0-9_-]+$/)
    .refine((key) => Buffer.from(key.slice(5), 'base64url').toString('base64url') === key.slice(5)),
  account_id: z.string().regex(/^[a-f0-9]{32}$/),
  expires_at: z.string().transform(expiryTime).refine((time) => time > Date.now() && time <= Date.now() + 65_000),
  scope: z.literal(OAUTH_SCOPE),
  resource: z.literal(OAUTH_RESOURCE),
});

// No token or credential cache. Every protected request checks the live grant
// and selected account through the fixed Citizen endpoint before Product work.
export async function exchangeOAuthCredential(token, secret, fetchImpl, signal) {
  try {
    const response = await fetchImpl(OAUTH_EXCHANGE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-TheRundown-MCP-Service': secret,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ resource: OAUTH_RESOURCE }),
      redirect: 'error',
      cache: 'no-store',
      signal,
    });
    const length = response.headers.get('content-length') ?? '0';
    if (response.status !== 200 || !isJson(response.headers.get('content-type'))
      || !/^\d+$/.test(length) || Number(length) > MAX_EXCHANGE_BYTES) {
      await response.body?.cancel();
      const status = [401, 403, 429].includes(response.status) ? response.status : 503;
      const retry = response.headers.get('retry-after');
      throw new OAuthExchangeError(status, status === 429 && /^\d{1,6}$/.test(retry) ? Number(retry) : null);
    }
    const value = grant.parse(await readBoundedJson(response, MAX_EXCHANGE_BYTES));
    return { apiKey: value.api_key, accountId: value.account_id, expiresAt: value.expires_at };
  } catch (error) {
    if (signal.aborted) throw error;
    throw error instanceof OAuthExchangeError ? error : new OAuthExchangeError(503);
  }
}
