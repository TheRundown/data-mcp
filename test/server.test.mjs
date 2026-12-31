import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import packageJson from '../package.json' with { type: 'json' };
import catalog from '../product-operations.json' with { type: 'json' };
import { AGENT_BRIEF, ALL_TOOL_NAMES, FIRST_CONVERSATION, HIDDEN_HEDGE_TOOLS, TOOL_NAMES, createDataServer } from '../server.mjs';

const KEY = 'offline-test-key';
const API = 'https://therundown.io/api/v2';
const MISSING_CREDENTIALS = { error: 'missing_credentials', message: 'Configure a Product API key before calling this tool.' };
const json = (body, init) => new Response(JSON.stringify(body), init);

// A client connected to a server whose Product API is `product`. `calls` has what Product was sent, and `call` calls a
// tool and returns the value of its answer.
async function serve(t, product = () => json({ sports: [] }), options) {
  const calls = [];
  const server = createDataServer({ apiKey: KEY, ...options, fetchImpl: async (url, init) => {
    calls.push({ url: String(url), ...init });
    return product(init);
  } });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'server-test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  t.after(() => client.close());
  const call = async (name, args = {}, isError = undefined) => {
    const result = await client.callTool({ name, arguments: args });
    const { text } = result.content[0];
    assert.equal(result.isError, isError, text);
    if (!result.structuredContent) return text;
    assert.deepEqual(JSON.parse(text), result.structuredContent);
    return result.structuredContent;
  };
  return { client, calls, call };
}

const open = { price: -110, is_main_line: true, updated_at: '2026-09-06T18:00:00Z' };
const AFFILIATES = [19, 23, 2, 3, 4, 5, 6, 7, 8, 9];
// Market rows with two open main lines, one that has only wrong types, and every reason to leave a line out.
const marketRows = (market_id) => [null, { market_id: 999, participants: [{ lines: [{ prices: { 19: open } }] }] }, {
  market_id, name: 'Moneyline', period_id: 1, private: 'x', participants: [null, { id: 5 }, {
    id: 'away', type: 'team', name: 'Away', private: 'x', lines: [null, { id: 'no-prices' }, { id: 'line-1', value: -1.5, prices: {
      19: { ...open, closed_at: null }, 23: { ...open, price: 105, closed_at: '', affiliate_id: 23 },
      2: { ...open, closed_at: '2026-09-06T18:00:01Z' }, 3: { ...open, is_main_line: false }, 4: { ...open, price: 0 },
      5: { ...open, price: 0.0001 }, 6: { ...open, price: '-110' }, 7: { ...open, affiliate_id: 19 }, 8: null, 9: [open],
      21: open,
    } }],
  }],
}, { market_id, name: 5, period_id: '1', participants: [{ id: {}, type: false, name: 3, lines: [
  { id: {}, value: {}, prices: { 19: { ...open, updated_at: 5 } } },
] }] }];
const lineRows = (market_id) => [[19, -110], [23, 105]].map(([affiliate_id, price]) => ({
  market_id, market_name: 'Moneyline', period_id: 1, participant: { id: 'away', type: 'team', name: 'Away' },
  line_id: 'line-1', line_value: -1.5, affiliate_id, price, is_main_line: true, updated_at: open.updated_at,
})).concat({ market_id, participant: {}, line_value: null, affiliate_id: 19, price: -110, is_main_line: true });
const page = (items, rest) => ({ items, total: items.length, page: 1, limit: 50, next_page: null, ...rest });

const EVENT = { event_id: 'evt-1', sport_id: 3, event_date: '2026-09-06T18:00:00Z' };
const TEAM = { team_id: 10, name: 'Away', mascot: 'Birds', is_home: false, is_away: true };
const SCORE = { event_status: 'STATUS_FINAL', score_away: 1, score_home: 0, game_clock: 0, display_clock: '0:00', game_period: 9,
  event_status_detail: 'Final', updated_at: '2026-09-06T21:00:00Z' };
const nulls = (row) => Object.fromEntries(Object.keys(row).map((key) => [key, null]));
const FUTURE = { event_id: 'future-1', sport_id: 40, event_date: '2026-09-07T00:00:00Z', settle_by: '2026-12-31T00:00:00Z',
  event_status: 'STATUS_SCHEDULED' };
const SCHEDULE = { event_name: 'Open', league_name: 'PGA', season_year: 2026 };
const SETTLEMENT = { status: 'settled', settled_at: '2026-12-31T00:00:00Z', winning_line: 1.5, winning_participant_id: 7 };
const META = { count: 1, total: 3, has_more: true, next_cursor: 'next' };
const MARKET = { id: 41, name: 'Live Moneyline', description: 'Who wins', period_id: 1, live: true, live_variant_id: 1 };
const USAGE = Object.fromEntries(['x-data-delay-seconds', 'x-websocket-access', 'x-tier', 'x-periods', 'x-live-odds-access',
  'x-bookmakers', 'x-line-scope', 'x-datapoints', 'x-datapoints-used', 'x-datapoints-remaining', 'x-datapoints-limit', 'x-datapoints-period',
  'x-datapoints-reset', 'x-datapoints-monthly-remaining', 'x-datapoints-monthly-reset'].map((name, i) => [name, `${i}`]));

test('the six curated tools send their filters, and answer with nothing but the promised fields and types', async (t) => {
  let body;
  const { client, calls, call } = await serve(t, () => json(body, { headers: { ...USAGE, 'x-other': 'x' } }));
  await client.listTools(); // From here on the client checks every answer against the output schema of its tool.
  for (const [name, args, url, product, data] of [
    ['list_sports', {}, '/sports',
      { sports: [{ sport_id: 41, sport_name: 'F1', private: 'x' }, { sport_id: '3', sport_name: false },
        { sport_id: null, sport_name: null }] },
      { sports: [{ sport_id: 41, sport_name: 'F1' }, {}, { sport_id: null, sport_name: null }] }],
    ['list_affiliates', {}, '/affiliates',
      { affiliates: [{ affiliate_id: 27, affiliate_name: 'Bet365', private: 'x' }, { affiliate_id: 19, affiliate_name: 5 },
        { affiliate_id: '27' }, { affiliate_id: 0 }, null] },
      { affiliates: [{ affiliate_id: 27, affiliate_name: 'Bet365' }, { affiliate_id: 19 }] }],
    ['list_markets', { sport_id: 3, live: true, limit: 1 }, '/markets',
      [{ ...MARKET, live: false, sports: [3] }, { ...MARKET, sports: [4] }, MARKET, { ...MARKET, sports: [3, '3', {}, 0], private: 'x' },
        { ...MARKET, sports: [3] }],
      page([{ ...MARKET, sports: [3] }], { total: 2, limit: 1, next_page: 2 })],
    ['list_markets', { page: 2, limit: 2 }, '/markets',
      [MARKET, MARKET, { id: '1', name: false, description: 3, period_id: '1', live: 'false', live_variant_id: '41', sports: 3 },
        nulls(MARKET)],
      page([{}, nulls(MARKET)], { total: 4, page: 2, limit: 2 })],
    ['list_markets', { sport_id: 40, date: '2026-09-07', offset: 60 }, '/sports/40/markets/2026-09-07?hide_closed_markets=1&offset=60',
      { 40: [{ ...MARKET, private: 'x' }] }, page([MARKET])],
    ['list_events', { sport_id: 3, date: '2026-09-06', offset: 60, market_ids: [1, 41] },
      '/sports/3/events/2026-09-06?market_ids=1,41&affiliate_ids=19,23&main_line=true&offset=60',
      { events: [
        { ...EVENT, private: 'x', score: { ...SCORE, private: 'x' }, teams_normalized: [{ ...TEAM, private: 'x' }], teams: [],
          markets: [{ market_id: 1 }, { market_id: '2' }, null] },
        { event_id: 3, sport_id: '3', event_date: false, score: { score_away: {} }, teams_normalized: {},
          teams: [{ team_id: '10', name: false, mascot: 3, is_home: 'true', is_away: 0 }], markets: {} },
        { ...nulls(EVENT), score: nulls(SCORE), teams: [nulls(TEAM)] },
        { ...EVENT, score: null, teams: {} },
        { ...EVENT, score: 'x' },
      ] },
      page([
        { ...EVENT, score: SCORE, teams: [TEAM], market_ids: [1] },
        { score: {}, teams: [{}], market_ids: [] },
        { ...nulls(EVENT), score: nulls(SCORE), teams: [nulls(TEAM)], market_ids: [] },
        { ...EVENT, score: null, teams: [], market_ids: [] },
        { ...EVENT, teams: [], market_ids: [] },
      ])],
    ['list_events', { sport_id: 3, sport_ids: [4, 3], date: '2026-09-06', offset: 60 },
      '/sports/events/2026-09-06?sport_ids=3,4&market_ids=1,2,3&affiliate_ids=19,23&main_line=true&offset=60',
      { events: [{ ...EVENT, score: null }] }, page([{ ...EVENT, score: null, teams: [], market_ids: [] }])],
    ['list_events', { sport_ids: [4], date: '2026-09-06', affiliate_ids: [19, 27] },
      '/sports/4/events/2026-09-06?market_ids=1,2,3&affiliate_ids=19,27&main_line=true&offset=0',
      { events: [{ ...EVENT, score: null }] }, page([{ ...EVENT, score: null, teams: [], market_ids: [] }])],
    ['get_main_lines', { event_id: 'evt-1', affiliate_ids: AFFILIATES },
      `/events/evt-1?market_ids=1,2,3&affiliate_ids=${AFFILIATES}&main_line=true&include_live=false`,
      { events: [{ event_id: 'evt-2' }, { ...EVENT, markets: marketRows(1) }] },
      { event: { ...EVENT, teams: [], market_ids: [999, 1, 1] }, ...page(lineRows(1)) }],
    ['list_futures', { sport_id: 40, market_ids: [1141], affiliate_ids: AFFILIATES, limit: 3, cursor: 'this', include_settled: true },
      `/sports/40/futures?market_ids=1141&affiliate_ids=${AFFILIATES}&limit=3&cursor=this&include_settled=true`,
      { meta: { ...META, private: 'x' }, events: [
        { ...FUTURE, private: 'x', schedule: { ...SCHEDULE, private: 'x' }, markets: marketRows(1141),
          settlement: { 1141: { ...SETTLEMENT, private: 'x' }, 999: SETTLEMENT } },
        { event_id: 40, sport_id: 40, event_date: false, settle_by: 2026, event_status: {},
          schedule: { event_name: 5, league_name: 3, season_year: {} },
          settlement: { 1141: { status: {}, settled_at: [], winning_line: {}, winning_participant_id: {} } } },
        { sport_id: 40, schedule: [], settlement: 'x', markets: {} },
      ] },
      { meta: META, events: [
        { ...FUTURE, schedule: SCHEDULE, settlement: { 1141: SETTLEMENT }, market_ids: [1141, 1141],
          main_lines: lineRows(1141).map(({ line_id, ...line }) => line) },
        { sport_id: 40, schedule: {}, settlement: { 1141: {} }, market_ids: [], main_lines: [] },
        { sport_id: 40, market_ids: [], main_lines: [] },
      ] }],
    ['list_futures', { sport_id: 2 }, '/sports/2/futures?market_ids=1141&affiliate_ids=19,23&limit=50',
      { meta: nulls(META), events: [{ sport_id: 2 }] }, { meta: nulls(META), events: [{ sport_id: 2, market_ids: [], main_lines: [] }] }],
  ]) {
    body = product;
    const { source_url, retrieved_at, ...value } = await call(name, args);
    assert.deepEqual(value, { usage: USAGE, data }, name);
    const sent = calls.at(-1);
    assert.equal(decodeURIComponent(sent.url), `${API}${url}`);
    // The gateway refuses a connected account's request when its operation in the catalog lacks a parameter.
    const { pathname, searchParams } = new URL(sent.url);
    const { parameters } = catalog.operations.find(({ path }) => new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`).test(pathname));
    for (const key of searchParams.keys()) assert.ok(parameters.some((parameter) => parameter.name === key), `${name} sends ${key}`);
    assert.equal(source_url, sent.url);
    assert.ok(Date.parse(retrieved_at) <= Date.now());
    assert.deepEqual([sent.method, sent.redirect, sent.headers], ['GET', 'error', { 'X-TheRundown-Key': KEY, Accept: 'application/json',
      'User-Agent': `therundown-data/${packageJson.version}` }]);
  }
});

test('an empty answer says what was asked for', async (t) => {
  let body;
  const { call } = await serve(t, () => json(body));
  const filters = { market_ids: [1, 2, 3], affiliate_ids: [19, 23] };
  const day = { sport_id: 3, date: '2026-09-09' };
  const utc = { ...day, date_boundary_offset_minutes: 0, timezone: 'UTC' };
  const eastern = { ...day, date_boundary_offset_minutes: 300 };
  for (const [name, args, product, message, scope, code = 'no_results'] of [
    ['list_sports', {}, { sports: [] }, /no rows/, {}],
    ['list_affiliates', {}, { affiliates: [] }, /no active canonical rows/, {}],
    ['list_markets', { sport_id: 3, live: true }, [], /No market definitions/, { sport_id: 3, live: true }],
    ['list_markets', {}, [], /No market definitions/, {}],
    ['list_markets', day, {}, /sport 3 on 2026-09-09 .* 0 minutes \(UTC\)/, utc],
    ['list_markets', { ...day, offset: 300 }, { 3: [] }, /sport 3 on 2026-09-09 .* 300 minutes\./, eastern],
    ['list_events', day, { events: [] }, /sport 3 on 2026-09-09 .* 0 minutes \(UTC\)/, { ...utc, ...filters }],
    ['list_events', { ...day, offset: 300 }, { events: [] }, /sport 3 on 2026-09-09 .* 300 minutes within/, { ...eastern, ...filters }],
    ['list_events', { sport_ids: [3, 4], date: day.date }, { events: [] }, /sport 3, 4 on 2026-09-09 /,
      { sport_ids: [3, 4], date: day.date, date_boundary_offset_minutes: 0, timezone: 'UTC', ...filters }],
    ['list_events', { ...day, page: 2 }, { events: [EVENT] }, /^Page 2 is beyond the 1 returned results/, { ...utc, ...filters },
      'page_out_of_range'],
    ...[
      [{}, /filters\. usage shows/],
      [{ event_date: '2099-01-01T00:00:00Z', score: { event_status: 'STATUS_SCHEDULED' } }, /filters\. usage shows/],
      [{ event_date: '2026-09-06T17:00:00Z', score: { event_status: 'STATUS_FINAL' } }, /start has passed \(event_status: STATUS_FINAL\)\. .* call v2GetEventByID with line_scope main/],
      [{ event_date: '2026-09-06T17:00:00Z' }, /start has passed \(event_status: unknown\)/],
    ].map(([game, message]) => ['get_main_lines', { event_id: 'evt-1' }, { events: [{ event_id: 'evt-1', ...game }] },
      message, { event_id: 'evt-1', ...filters }]),
    ['list_futures', { sport_id: 3, cursor: 'this' }, { events: [] }, /No futures competitions/,
      { sport_id: 3, ...filters, market_ids: [1141], include_settled: false, cursor_provided: true }],
  ]) {
    body = product;
    const { empty } = await call(name, args);
    assert.match(empty.message, message);
    assert.deepEqual({ code: empty.code, scope: empty.scope }, { code, scope }, name);
  }
});

test('an answer that is too large or has the wrong shape is an error', async (t) => {
  let answer;
  const { call } = await serve(t, () => answer());
  const day = { sport_id: 40, date: '2026-09-07' };
  const LIMIT = 4 * 1024 * 1024;
  const bytes = (...sizes) => () => new Response(new ReadableStream({ start(controller) {
    for (const size of sizes) controller.enqueue(new Uint8Array(size));
    controller.close();
  } }));
  for (const [name, args, error, ...answers] of [
    ['list_sports', {}, 'invalid_response', null, [], {}, { sports: {} }, () => new Response(null), () => new Response('{bad json'),
      bytes(LIMIT)],
    ['list_markets', {}, 'invalid_response', null, { markets: [] }],
    ['list_markets', day, 'invalid_response', null, [], 5, { 41: [] }, { 40: {} }, { 40: [], 41: [] }, { 40: [null] }, { 40: [1] },
      { 40: [[]] }, { 40: [{ id: '1141' }] }],
    ['list_markets', { date: day.date }, 'invalid_input', {}],
    ['list_markets', { ...day, live: true }, 'invalid_input', {}],
    ['list_events', { date: day.date }, 'invalid_input', {}],
    ['list_events', day, 'invalid_response', { events: {} }],
    ['get_main_lines', { event_id: 'evt-1' }, 'event_not_found', { events: [{ event_id: 'evt-2' }] }],
    ['list_futures', { sport_id: 40 }, 'invalid_response', ...[{}, [null], [[]], [{ sport_id: 41 }]].map((events) => ({ events }))],
  ]) {
    for (const one of answers) {
      answer = typeof one === 'function' ? one : () => json(one);
      assert.equal((await call(name, args, true)).error, error, `${name} ${one}`);
    }
  }
  answer = bytes(LIMIT, 1);
  assert.deepEqual(await call('list_sports', {}, true), {
    error: 'response_too_large', message: 'Response exceeds 4 MiB. Request fewer markets or affiliates.',
  });
});

test('wrong input is refused before a request', async (t) => {
  const { calls, call } = await serve(t);
  const day = { sport_id: 3, date: '2026-09-06' };
  const count = (length) => Array.from({ length }, (_, i) => i + 1);
  for (const [name, ...inputs] of [
    ['list_events', { ...day, date: '2026-02-30' }, { ...day, date: '2026-9-06' }, { ...day, extra: true }, { ...day, sport_id: 0 },
      { ...day, market_ids: count(13) }, { ...day, market_ids: [] }, { ...day, affiliate_ids: count(11) }, { ...day, affiliate_ids: [0] },
      { ...day, page: 0 }, { ...day, limit: 201 }, { ...day, sport_ids: [] }, { ...day, sport_ids: [0] }, { ...day, sport_ids: count(51) }],
    ['get_main_lines', { event_id: '../secret' }, { event_id: 'a'.repeat(81) }],
    ['list_futures', { sport_id: 40, cursor: 'a\nb' }, { sport_id: 40, cursor: '' }],
  ]) {
    for (const input of inputs) assert.match(await call(name, input, true), /Input validation error/, JSON.stringify(input));
  }
  // Without the limit a short list of wrong values gets megabytes of error texts.
  assert.match(await call('list_events', { ...day, market_ids: Array(1000).fill('') }, true), /more than the maximum of 1000 elements$/);
  assert.deepEqual(calls, []);
});

test('an API error tells the status, the limits and what is missing, and nothing else', async (t) => {
  let answer;
  const { calls, call } = await serve(t, () => answer);
  const nothing = { plan: null, missing_entitlement: null, required_plan: null, retry_after: null, remaining_points: null,
    monthly_remaining_points: null, limit_reason: null, usage: {} };
  const futures = 'Futures markets require Ultra plan or higher';
  for (const [status, headers, body, message, details] of [
    [401, { 'Retry-After': 'soon' }, { error: 'private' }, /key was rejected/, {}],
    [403, {}, { error: futures, token: KEY, private: 'private' }, /denied/, { missing_entitlement: 'futures', required_plan: 'ultra' }],
    [403, {}, { error: 'Live game state requires Ultra plan or higher' }, /denied/,
      { missing_entitlement: 'live_game_state', required_plan: 'ultra' }],
    [403, {}, { feature: 'stats_game_access', required_tier: 'Mega' }, /denied/,
      { missing_entitlement: 'stats_game_access', required_plan: 'mega' }],
    [403, {}, { feature: 'stats_game_access', required_tier: 'private' }, /denied/, { missing_entitlement: 'stats_game_access' }],
    [403, {}, { error: 'toString', plan: 'enterprise' }, /denied/, {}],
    [403, {}, { error: 'private'.repeat(20_000) }, /denied/, {}],
    [403, {}, undefined, /denied/, {}],
    [404, {}, { error: futures }, /nothing for this ID\. .* no data of this kind/, {}],
    [409, {}, {}, /Load a new snapshot/, {}],
    [429, { 'Retry-After': '30', 'X-Tier': 'Free', 'X-Datapoints-Remaining': '45', 'X-Datapoints-Monthly-Remaining': '0' },
      { error: 'Monthly data point limit reached' }, /Respect retry_after/,
      { limit_reason: 'monthly_data_points', retry_after: 30, plan: 'free', remaining_points: 45, monthly_remaining_points: 0,
        usage: { 'x-tier': 'Free', 'x-datapoints-remaining': '45', 'x-datapoints-monthly-remaining': '0' } }],
    [429, { 'X-Tier': 'private', 'X-Datapoints-Remaining': '-1' }, { error: 'Daily data point limit reached' }, /Respect/,
      { limit_reason: 'daily_data_points', usage: { 'x-tier': 'private', 'x-datapoints-remaining': '-1' } }],
    [429, {}, { error: 'Daily data point limit would be exceeded by this response' }, /do not automatically retry/,
      { limit_reason: 'daily_data_points' }],
    [429, {}, { error: 'Monthly data point limit would be exceeded by this response' }, /do not automatically retry/,
      { limit_reason: 'monthly_data_points' }],
    [429, {}, { error: 'prepaid credit balance is insufficient for this response' }, /do not automatically retry/,
      { limit_reason: 'monthly_data_points' }],
    [429, {}, { error: 'Rate limit exceeded' }, /^Request rate limit reached\. Respect retry_after; wait 1 second, then make this call again, one call at a time\. No automatic retry was made\.$/,
      { limit_reason: 'request_rate' }],
    [429, { 'Retry-After': '1', 'X-Tier': 'free' }, { error: 'Rate limit exceeded', limit: 1 },
      /^This plan allows 1 request per second\. Respect retry_after; wait 1 second, then make this call again, one call at a time\. No automatic retry was made\.$/,
      { limit_reason: 'request_rate', retry_after: 1, plan: 'free', usage: { 'x-tier': 'free' } }],
    [429, { 'Retry-After': '60' }, { error: 'Rate limit exceeded', limit: 10 },
      /^This plan allows 10 requests per second\. Respect retry_after; wait 60 seconds, then make this call again, one call at a time\. No automatic retry was made\.$/,
      { limit_reason: 'request_rate', retry_after: 60 }],
    [500, {}, {}, /^The API request failed\.$/, {}],
  ]) {
    answer = json(body, { status, headers });
    const { message: text, source_url, retrieved_at, ...value } = await call('list_sports', {}, true);
    assert.deepEqual(value, { error: 'upstream_error', status, ...nothing, ...details }, JSON.stringify(body)?.slice(0, 80));
    assert.match(text, message);
    assert.equal(source_url, calls.at(-1).url);
  }
  answer = json({}, { status: 429, headers: { 'Retry-After': new Date(Date.now() + 60_000).toUTCString() } });
  const { retry_after } = await call('list_sports', {}, true);
  assert.ok(retry_after >= 58 && retry_after <= 60);
  assert.equal(calls.length, 20, 'no call is tried again');
});

test('a request that fails says no more than that', async (t) => {
  for (const failure of [new DOMException('private', 'TimeoutError'), new TypeError('private')]) {
    const { call } = await serve(t, () => { throw failure; });
    assert.deepEqual(await call('list_sports', {}, true), {
      error: 'request_failed', message: 'The API request timed out, was cancelled, or failed. No automatic retry was made.',
    });
  }
});

test('a call that the client cancels stops its request', async (t) => {
  const caller = new AbortController();
  const stopped = Promise.withResolvers();
  const { client } = await serve(t, ({ signal }) => new Promise(() => {
    signal.addEventListener('abort', stopped.resolve);
    caller.abort();
  }));
  await assert.rejects(client.callTool({ name: 'list_sports', arguments: {} }, undefined, { signal: caller.signal }));
  await stopped.promise;
});

test('calls sent at once all run', async (t) => {
  const both = Promise.withResolvers();
  const { calls, call } = await serve(t, async () => {
    if (calls.length === 2) both.resolve();
    await both.promise;
    return json({ sports: [] });
  });
  await Promise.all([call('list_sports'), call('list_sports')]);
});

test('the catalog tools send their query or body, and return the whole public answer', async (t) => {
  const { calls, call } = await serve(t, () => json({ legs: [{ affiliate_id: 19, new_field: { kept: true } }], api_key: 'private' }));
  const leg = { event_id: 'evt-1', market_id: 1, period_id: 0, participant_id: 0, participant_type: 0, line: '-1.5' };
  const body = { legs: [leg, { ...leg, event_id: 'evt-2' }] };
  const query = { last_id: 5, affiliate_visibility_token: 'enabled-1' };
  for (const [name, args] of [['v2GetMarketsDelta', { query }], ['v2GetParlayBook', { body }]]) {
    assert.deepEqual((await call(name, args)).data, { legs: [{ affiliate_id: 19, new_field: { kept: true } }] });
  }
  const [delta, parlay] = calls;
  assert.deepEqual([delta.method, delta.url, delta.body],
    ['GET', `${API}/markets/delta?last_id=5&affiliate_visibility_token=enabled-1&limit=1000`, undefined]);
  assert.deepEqual([parlay.method, parlay.url, parlay.headers['Content-Type'], JSON.parse(parlay.body)],
    ['POST', `${API}/odds/parlay-book`, 'application/json', body]);
});

test('the key never shows in an answer, in any spelling', async (t) => {
  for (const [apiKey, text, shown] of [
    ['  padded-key\t', 'a padded-key', 'a [REDACTED]'],
    ['quote"key\\slash', 'quote"key\\slash', '[REDACTED]'],
    ['key/with?a space', 'key%2Fwith%3Fa%20space', '[REDACTED]'],
    ['key/with?a space', 'key%2fwith%3Fa+space', '[REDACTED]'],
    ['123', '123 team', '[REDACTED] team'],
  ]) {
    const { calls, call } = await serve(t, () => json({ sports: [{ sport_id: 123, sport_name: text }] }), { apiKey });
    assert.deepEqual((await call('list_sports')).data.sports, [{ sport_id: 123, sport_name: shown }]);
    assert.equal(calls[0].headers['X-TheRundown-Key'], apiKey.trim());
  }
  for (const apiKey of ['a\nkey', 'a\rkey', 5]) assert.throws(() => createDataServer({ apiKey }), /Set THERUNDOWN_API_KEY/);
});

test('without a key the server shows its tools and its brief, and refuses every call', async (t) => {
  const { client, calls, call } = await serve(t, undefined, { apiKey: ' ' });
  assert.deepEqual(client.getServerVersion(), { name: 'therundown-data', version: packageJson.version });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), TOOL_NAMES);
  assert.deepEqual(tools.slice(0, 6).map(({ title }) => title),
    ['List sports', 'List affiliates', 'List markets', 'List events', 'Get main lines', 'List futures']);
  for (const { name, title, description, annotations } of tools) {
    assert.ok(title && description.length > 40, name);
    assert.deepEqual([annotations.readOnlyHint, annotations.destructiveHint], [true, false]);
  }
  // A text may only send an app to a tool that it can call.
  const texts = [AGENT_BRIEF, ...tools.map(({ description, inputSchema }) => description + JSON.stringify(inputSchema))].join('\n');
  const mentioned = new Set(texts.match(/\b(?:v[12][A-Z]|list_|get_|capture_)\w+/g));
  assert.ok(mentioned.has('v2GetEventsByDate') && mentioned.has('v1GetOpenersBySportAndDate'));
  assert.deepEqual([...mentioned].filter((name) => !TOOL_NAMES.includes(name)), []);
  const [{ uri }] = (await client.listResources()).resources;
  const { contents } = await client.readResource({ uri });
  assert.deepEqual(contents, [{ uri: 'therundown://brief', mimeType: 'text/markdown', text: AGENT_BRIEF }]);
  assert.equal(client.getInstructions(), AGENT_BRIEF);
  assert.ok(AGENT_BRIEF.includes(FIRST_CONVERSATION));
  assert.deepEqual(await call('list_sports', {}, true), MISSING_CREDENTIALS);
  const capture = { filters: { event_ids: ['evt-1'], market_ids: [1], affiliate_ids: [19] } };
  assert.equal((await call('capture_market_stream', capture, true)).error, 'missing_credentials');
  assert.deepEqual(calls, []);
});

test('the hedge tools are hidden, with their stream channel, until they are switched on', async (t) => {
  const channel = { subscriptions: [{ id: 'h', channel: 'hedge', params: { event_ids: ['evt-1'], affiliate_ids: [19] } }] };
  const hidden = await serve(t);
  assert.doesNotMatch(JSON.stringify(await hidden.client.listTools()) + AGENT_BRIEF, /hedge|"sources"|min_percent|include_links/i);
  for (const [name, args] of [...HIDDEN_HEDGE_TOOLS.map((tool) => [tool, {}]), ['capture_live_stream', channel]]) {
    assert.match(await hidden.call(name, args, true), /not found|Input validation error/, name);
  }
  assert.deepEqual(hidden.calls, []);

  const WebSocketImpl = class { constructor() { throw new Error(); } };
  const shown = await serve(t, () => json({ opportunities: [] }), { includeHedgeTools: true, WebSocketImpl });
  const { tools } = await shown.client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ALL_TOOL_NAMES);
  await shown.call(HIDDEN_HEDGE_TOOLS[0]);
  assert.equal((await shown.call('capture_live_stream', channel, true)).error, 'upstream_unavailable', 'the channel is allowed');
});

test('the stdio server takes its settings from the environment', async (t) => {
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['server.mjs'], cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { PATH: process.env.PATH, THERUNDOWN_API_KEY: ' ', THERUNDOWN_MCP_INCLUDE_HEDGE_TOOLS: 'True' },
  }));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), ALL_TOOL_NAMES);
  assert.deepEqual((await client.callTool({ name: 'list_sports', arguments: {} })).structuredContent, MISSING_CREDENTIALS);
});

test('+EV tools keep the original query, path, usage and response contracts', async (t) => {
  const body = { meta: { count: 1 }, dislocations: [{ dislocation_bps: 205, ev_pct: 4.1, liquidity_usd: 300 }] };
  const { client, call, calls } = await serve(t, () => json(body, { headers: { 'X-Datapoints': '1' } }));
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  assert.equal(byName.size, 90);
  assert.equal(ALL_TOOL_NAMES.length, 95);
  const query = { affiliate_ids: '19,27', market_id: 29, line: 'Over 25.5', devig: 'power',
    min_edge_bps: 0, min_books: 3, sort: 'ev', venue_type: 'all', min_liquidity_usd: 0, limit: 2 };
  for (const [name, prior, route, args] of [
    ['v2GetEV', 'v2GetDislocations', '/odds/ev', { query: { ...query, event_id: 'evt-1' } }],
    ['v2GetEventEV', 'v2GetEventDislocations', '/events/evt-1/odds/ev', { path: { eventID: 'evt-1' }, query }],
    ['v2GetEVBySportAndDate', 'v2GetDislocationsBySportAndDate', '/sports/4/odds/ev/2026-10-03',
      { path: { sportID: 4, date: '2026-10-03' }, query: { ...query, offset: 300 } }],
  ]) {
    const next = byName.get(name), old = byName.get(prior);
    assert.deepEqual(next.inputSchema, old.inputSchema);
    assert.deepEqual(next.outputSchema, old.outputSchema);
    assert.deepEqual(next.annotations, old.annotations);
    for (const tool of [next, old]) {
      assert.match(tool.title, /\+EV/);
      assert.match(tool.description, /positive expected value/i);
    }
    const replies = [];
    for (const tool of [name, prior]) {
      const reply = await call(tool, args);
      const sent = calls.at(-1);
      const url = new URL(sent.url);
      assert.equal(url.origin + url.pathname, API + (tool === name ? route : route.replace('/ev/', '/dislocations/').replace(/\/ev$/, '/dislocations')));
      assert.equal(sent.method, 'GET');
      assert.equal(url.searchParams.get('line'), query.line);
      assert.equal(reply.source_url, sent.url);
      assert.deepEqual(reply.data, body);
      assert.equal(String(reply.usage['x-datapoints']), '1');
      replies.push(url.search);
    }
    assert.equal(replies[0], replies[1]);
    const before = calls.length;
    await call(name, { ...args, query: { ...args.query, min_edge_bps: -1 } }, true);
    assert.equal(calls.length, before);
  }
  assert.equal(calls.length, 6);
});

test('the +EV stream description distinguishes API keys from connected accounts', async (t) => {
  for (const oauthSecurity of [false, true]) {
    for (const includeHedgeTools of [false, true]) {
      const { client, calls } = await serve(t, undefined, { oauthSecurity, includeHedgeTools });
      const { tools } = await client.listTools();
      assert.equal(tools.length, includeHedgeTools ? 95 : 90);
      const live = tools.find(({ name }) => name === 'capture_live_stream');
      const channels = live.inputSchema.properties.subscriptions.items.properties.channel.enum;
      assert.ok(channels.includes('ev') && channels.includes('dislocations'));
      assert.equal(channels.includes('hedge'), includeHedgeTools);
      assert.match(live.description, /"ev" or its alias "dislocations" with an eligible API key/);
      assert.match(live.description, /With a connected account, use the REST tools for \+EV/);
      for (const name of ['v2GetEV', 'v2GetEventEV', 'v2GetEVBySportAndDate']) {
        const tool = tools.find((item) => item.name === name);
        assert.equal(tool.annotations.readOnlyHint, true);
        if (oauthSecurity) assert.deepEqual(tool._meta.securitySchemes, [{ type: 'oauth2', scopes: ['mcp:read'] }]);
      }
      assert.deepEqual(calls, []);
    }
  }
});
