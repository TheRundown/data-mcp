import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicProductData } from '../public-response.mjs';

test('private fields and the retired affiliate 27 are left out, and everything else is kept', () => {
  const quote = { price: 100 };
  const books = { 19: quote, 23: quote };
  const maps = (value) => Object.fromEntries(['prices', 'lines', 'line_periods', 'affiliates', 'sportsbooks', 'affiliate_source_ids',
    'affiliate_deep_links', 'affiliate_deep_link_types'].map((name) => [name, value]));
  const kept = {
    source_id: 'player', updated_at: '2026-10-03T00:00:00Z', new_field: { 27: 'not a book' }, participants: [{ id: 27 }],
    meta: { affiliate_visibility_token: 'enabled-1', next_cursor: 'page-2', affiliate_ids: [19] }, event_ids: [27],
    best_total: { best_affiliate_over: { affiliate_id: 19 } }, bets: [{ affiliate_id: 19 }, { affiliate: { id: 23 } }],
  };
  const payload = { ...kept, ...maps({ ...books, 27: quote }) };
  payload.meta = { ...kept.meta, affiliate_ids: [19, 27, '27'] };
  for (const name of ['api_key', 'apiToken', 'access-token', 'refresh_token', 'Authorization', 'client_secret', 'secret', 'token', 'password',
    'password_hash', 'cookie', 'set-cookie', 'provider_id', 'provider_ids', 'internal_id', 'internal_ids', 'internal', 'debug', 'trace_id',
    'request_id', 'session_id', 'internal_context']) payload[name] = 'private';
  assert.deepEqual(publicProductData(payload), { ...kept, ...maps(books) });
  // A delta has its event as a string, which stays a string.
  assert.deepEqual(publicProductData({ deltas: [{ data: JSON.stringify(payload) }, { data: 'text' }] }),
    { deltas: [{ data: JSON.stringify(publicProductData(payload)) }, { data: 'text' }] });
});

test('a quote of the retired affiliate goes as a whole, with every calculation that uses it', () => {
  const other = { affiliate_id: 19, price: 100 };
  for (const quote of [
    { affiliate_id: 27 }, { affiliate_id: '27' }, { sportsbookId: 27 }, { affiliate: { id: 27 } },
    { best_affiliate_home: { affiliate_id: 27 }, best_affiliate_away: { affiliate_id: 19 } }, { best_affiliate: { id: 27 } },
  ]) {
    const hedges = [{ bets: [other, quote] }, { legs: [quote] }, { legs: [other] }];
    const expected = { rows: [other], hedges: [{ legs: [other] }] };
    assert.deepEqual(publicProductData({ rows: [quote, other], best: quote, hedges }), expected, JSON.stringify(quote));
  }
  const books = { affiliates: [{ id: 27 }, { id: 19 }], sportsbooks: [{ id: 27 }] };
  assert.deepEqual(publicProductData(books), { affiliates: [{ id: 19 }], sportsbooks: [] });
});

test('a payload that is nested too deeply is refused', () => {
  const nested = (depth) => (depth ? [{ next: nested(depth - 2) }] : 0);
  assert.deepEqual(publicProductData(nested(80)), nested(80));
  assert.throws(() => publicProductData(nested(82)), /nesting/);
});
