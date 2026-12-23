import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicProductData } from '../public-response.mjs';

test('private fields are left out, and everything else is kept', () => {
  const kept = {
    source_id: 'player', updated_at: '2026-10-03T00:00:00Z', prices: { 19: { price: 100 }, 27: { price: 105 } }, bets: [{ affiliate_id: 27 }],
    meta: { affiliate_visibility_token: 'enabled-1', next_cursor: 'page-2', affiliate_ids: [19, 27] },
  };
  const payload = { ...kept };
  for (const name of ['api_key', 'apiToken', 'access-token', 'refresh_token', 'Authorization', 'client_secret', 'secret', 'token', 'password',
    'password_hash', 'cookie', 'set-cookie', 'provider_id', 'provider_ids', 'internal_id', 'internal_ids', 'internal', 'debug', 'trace_id',
    'request_id', 'session_id', 'internal_context']) payload[name] = 'private';
  assert.deepEqual(publicProductData(payload), kept);
  // A delta has its event as a string, which stays a string.
  assert.deepEqual(publicProductData({ deltas: [{ data: JSON.stringify(payload) }, { data: 'text' }] }),
    { deltas: [{ data: JSON.stringify(publicProductData(payload)) }, { data: 'text' }] });
});

test('a payload that is nested too deeply is refused', () => {
  const nested = (depth) => (depth ? [{ next: nested(depth - 2) }] : 0);
  assert.deepEqual(publicProductData(nested(80)), nested(80));
  assert.throws(() => publicProductData(nested(82)), /nesting/);
});
