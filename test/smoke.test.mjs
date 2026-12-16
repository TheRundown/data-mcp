import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOOL_NAMES } from '../server.mjs';
import { hasExpectedTools, selectEventId, smokeScope } from '../smoke.mjs';

const THERUNDOWN_SMOKE_DATE = '2026-09-06';
const dated = { kind: 'dated', sport_id: 4, date: THERUNDOWN_SMOKE_DATE, offset: 300, affiliate_ids: [19, 23], market_ids: [1, 2, 3] };

test('the smoke check asks for prematch NBA lines, live lines or futures', () => {
  for (const [env, scope] of [
    [{ THERUNDOWN_SMOKE_DATE }, dated],
    [{ THERUNDOWN_SMOKE_DATE, THERUNDOWN_SMOKE_LIVE: '1' }, { ...dated, market_ids: [1, 2, 3, 41, 42, 43] }],
    [{ THERUNDOWN_SMOKE_FUTURES: '1', THERUNDOWN_SMOKE_SPORT_ID: '40' },
      { kind: 'futures', sport_id: 40, affiliate_ids: [19, 23], market_ids: [1141], limit: 50 }],
  ]) assert.deepEqual(smokeScope.parse(env), scope);
  for (const env of [
    { THERUNDOWN_SMOKE_DATE: '2026-02-30' }, { THERUNDOWN_SMOKE_DATE: '2026-09-06/../secret' },
    { THERUNDOWN_SMOKE_SPORT_ID: '0' }, { THERUNDOWN_SMOKE_SPORT_ID: '2147483648' }, { THERUNDOWN_SMOKE_LIVE: 'yes' },
    { THERUNDOWN_SMOKE_FUTURES: 'yes' }, { THERUNDOWN_SMOKE_LIVE: '1', THERUNDOWN_SMOKE_FUTURES: '1' },
  ]) assert.equal(smokeScope.safeParse(env).success, false, JSON.stringify(env));
});

test('the smoke check needs every tool, and no other', () => {
  const tools = TOOL_NAMES.map((name) => ({ name }));
  assert.equal(hasExpectedTools(tools.toReversed()), true);
  const missing = tools.slice(1);
  for (const others of [missing, [...missing, { name: 'other' }], [...tools, tools[0]]]) assert.equal(hasExpectedTools(others), false);
});

test('the smoke check takes the first event that has a requested market', () => {
  const events = [{ event_id: null, market_ids: [1, 41] }, { event_id: 'live', market_ids: [41] },
    { event_id: 'prematch', market_ids: [9, 2] }, { event_id: 'later', market_ids: [1] }];
  assert.equal(selectEventId(events, [1, 2, 3]), 'prematch');
  assert.equal(selectEventId(events, [1, 2, 3, 41]), 'live');
  assert.equal(selectEventId(events, [5]), null);
});
