import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { z } from 'zod';
import { buildProductRequest, operationDescriptors } from '../product-api.mjs';
import catalog from '../product-operations.json' with { type: 'json' };

const path = { eventID: 'evt-1' };
const day = { sportID: 4, date: '2026-10-03' };
const leg = { event_id: 'evt-1', market_id: 1, period_id: 0, participant_id: 0, participant_type: 0, line: '-1.5' };
const legs = [leg, { ...leg, event_id: 'evt-2' }];
const inputSchema = (id) => z.toJSONSchema(operationDescriptors.find((tool) => tool.id === id).inputSchema, { io: 'input' }).properties;

// The smallest value that a reviewed schema permits.
function example({ type, enum: choices, format, csv, minimum = 1, minItems = 1, minLength = 1, items, required = [], properties }) {
  if (choices) return choices[0];
  if (format) return { date: '2026-10-03', 'date-time': '2026-10-03T12:00:00Z' }[format] ?? Math.max(minimum, 1);
  if (type === 'array') return Array.from({ length: minItems }, (_, i) => ({ ...example(items), event_id: `evt-${i}` }));
  if (type === 'object') return Object.fromEntries(required.map((name) => [name, example(properties[name])]));
  if (csv) return { event_id: 'evt-1', integer: '19' }[csv.type];
  return { boolean: false, string: 'a'.repeat(minLength) }[type] ?? Math.max(minimum, 1);
}

test('the catalog is generated from the reviewed source, and has no retired operation', () => {
  execFileSync(process.execPath, ['scripts/generate-product-operations.mjs', '--check'], { cwd: new URL('..', import.meta.url) });
  const { operations, retired_operations: retired, compatibility_aliases: aliases } = catalog;
  for (const { method, path: route } of retired) assert.ok(!operations.some((one) => one.method === method && one.path === route), route);
  // The gateway lets a connected account use these old paths as the operation they name.
  for (const { operationId } of aliases) assert.ok(operations.some(({ id }) => id === operationId), operationId);
});

test('every operation sends one request of its own with the smallest input, and is never tried again', async () => {
  for (const { id, method, path: route, parameters, body_required, body } of catalog.operations) {
    const { name, inputSchema: schema, execute } = operationDescriptors.find((tool) => tool.id === id);
    const args = body_required ? { body: example(body) } : {};
    for (const { in: place, name: key, required, schema: rule } of parameters) if (required) (args[place] ??= {})[key] = example(rule);
    assert.equal(z.toJSONSchema(schema, { io: 'input' }).additionalProperties, false, name);
    const failure = new Error('refused');
    const { signal } = new AbortController();
    const sent = [];
    await assert.rejects(execute(args, async (...request) => { sent.push(request); throw failure; }, signal), failure);
    const expected = route.replace(/\{(\w+)\}/g, (_, key) => args.path[key]);
    assert.deepEqual(sent.map(([url, , passed, options]) => [url, passed, options.method]), [[expected, signal, method]], name);
  }
  assert.throws(() => buildProductRequest('/api/v2/sports', {}), /Unknown reviewed public operation/);
});

test('input outside the reviewed schema is refused', () => {
  const event = (query) => ({ path, query });
  const price = (body) => ({ body: { legs, ...body } });
  const firstLeg = (change) => price({ legs: [{ ...leg, ...change }, leg] });
  for (const [id, ...inputs] of [
    ['v2GetSports', ...['url', 'method', 'headers', 'key', 'origin', 'body', 'query'].map((name) => ({ [name]: 'caller' }))],
    ['v2GetEventByID', {}, { path: { ...path, extra: 1 } },
      ...['../sports', '%2fadmin', 'event?key=hidden', 'event#part', 'event\n', 'é', '', 'a'.repeat(81)].map((eventID) => ({ path: { eventID } })),
      ...['key', 'api_key', 'affiliate_id', 'hideClosed', 'limit'].map((name) => event({ [name]: 1 })), ...[{ include: 'all_periods' }, { line_scope: 'closed' }, { include_live: '0' }].map(event),
      ...['19,19', '0,19', '00', '019', '19,', '19, 23', '-1', '1,2,3,4,5,6,7,8,9,10,11']
        .map((affiliate_ids) => event({ affiliate_ids })),
      ...['1,1', '0', '1,2,3,4,5,6,7,8,9,10,11,12,13', '2147483648'].map((market_ids) => event({ market_ids }))],
    ['v2GetTeamsBySport', ...[0, -1, 1.5, '4', 2 ** 53].map((sportID) => ({ path: { sportID } }))],
    ...['2026-02-29', '2024-02-30', '2026-13-01', '0000-01-01', '+010000-01', '2026-1-03', '2026-10-03T00:00:00Z', '2026-10-03%2f'].flatMap((date) => [
      ['v2GetSteamersBySportAndDate', { path: { sport_id: 4, date } }], ['v2GetSteamers', { query: { sport_id: 4, date } }]]),
    ['v2GetMarketLinePriceHistory', ...['2026-10-03T24:00:00Z', '2026-10-03T12:60:00Z', '2026-10-03T12:00:60Z', '2026-02-30T00:00:00Z',
      '2026-10-03T12:00:00'].map((from) => ({ query: { market_line_price_ids: '1', from } }))],
    ['v2GetFuturesForSport', { path: { sportID: 4 }, query: { affiliate_ids: '0' } }],
    ['v2GetMarketsDelta', ...['', 'a\nb'].map((affiliate_visibility_token) => ({ query: { last_id: 5, affiliate_visibility_token } })),
      ...[0, -1, 5001, Infinity, NaN].map((limit) => ({ query: { last_id: 1, limit } }))],
    ['v2GetEventsBySportAndDate', ...[{ offset: 841 }, { offset: -841 }, { include: 'all_periods' }].map((query) => ({ path: day, query }))],
    // Without sports, a date alone would load the day of every sport.
    ['v2GetEventsByDate', { path: { date: day.date }, query: { offset: 300 } }], ['v2GetDatesBySportIDs', { query: { offset: 300 } }],
    ['v2GetHedgeOpportunities', { query: { type: 'propposev' } }],
    ['v2GetDislocationsBySportAndDate', { path: day, query: { venue_type: 'other' } }, { path: day, query: { sort: 'other' } },
      { path: day, query: { sample_limit: 1000 } }],
    ['v1GetScheduleBySport', ...[{ limit: 501 }, { include_teams: 'true' }].map((query) => ({ path: { sportID: 4 }, query }))],
    ['v2GetDislocations', { query: { event_id: 'evt-1', min_edge_bps: -1 } }],
    ['v2GetPlayerStatsByEvent', event({ stats_ids: '1,2,3,4,5,6,7,8,9,10,11,12,13' }), event({ player_ids: '1,2,3,4,5,6,7' })],
    ...['v2GetParlayBook', 'v2GetBestParlayBook'].map((name) => [name, {},
      price({ legs: [leg] }), price({ legs: Array(26).fill(leg) }), price({ headers: {} }), firstLeg({ key: 'hidden' }),
      ...['period_id', 'participant_id', 'participant_type', 'market_participant_id'].map((field) => firstLeg({ [field]: -1 })),
      firstLeg({ line: '' }), firstLeg({ line: -1.5 }),
      ...[[19, 19], [0]].map((affiliate_ids) => price({ affiliate_ids }))]),
  ]) {
    for (const input of inputs) assert.throws(() => buildProductRequest(id, input), { name: 'ZodError' }, `${id} ${JSON.stringify(input)}`);
  }
});

test('permitted input is sent as given, with the published defaults', () => {
  const uuid = '11f1f8d4-a6bd-d096-84ae-b05084e3eda1';
  const token = { affiliate_visibility_token: 'enabled-0721f2cd' };
  for (const [id, input, defaults] of [
    ['v2GetSports', {}],
    ['v2GetEventByID', { path, query: { affiliate_ids: '0' } }],
    ...[['v2GetEventByID', path], ['v2GetEventsBySportAndDate', day]].map(([name, where]) => (
      [name, { path: where, query: { line_scope: 'main', include_live: 'false' } }])),
    ['v2GetEventsByDate', { path: { date: day.date }, query: { sport_ids: '4', line_scope: 'main', include_live: 'false' } }],
    ['v2GetFuturesForSport', { path: { sportID: 4 }, query: { line_scope: 'main' } }],
    ['v2GetFuturesEventByID', { path: { sportID: 4, ...path }, query: { line_scope: 'main' } }],
    ['v2GetEventsBySportAndDate',
      { path: day, query: { main_line: 'false', hide_closed: 'false', affiliate_ids: '19,27', offset: -840 } }],
    ['v2GetEventsByDate', { path: { date: day.date },
      query: { sport_ids: '2,4', offset: 300, market_ids: '1,2', affiliate_ids: '19,23', main_line: 'true' } }],
    ['v2GetDatesBySportIDs', { query: { sport_ids: '2,4', offset: 300 } }],
    ['v2GetSteamers', { query: { sport_id: 4, date: '2024-02-29' } }],
    ['v2GetOutliers', { query: { sport_id: 4, date: '2026-10-03', affiliate_id: 27 } }],
    ['v2GetPlayerStatsByEvent', { path, query: { player_ids: '1,2,3,4,5,6', stats_ids: '1,2,3,4,5,6,7,8,9,10,11,12' } }],
    ['v2GetMarketLinePriceHistory', { query: { market_line_price_ids: '1', from: '2026-10-03T12:00:00-05:00' } }],
    ['v2GetMarketHistoryByEvent', { path, query: { cursor: 'next_page-1=' } }],
    ['v1GetMoneylines', { path: { id: '1' }, query: { include: 'all_periods', limit: 500, cursor: 'eyJ2IjoxfQ' } }],
    ['v2GetMarketsDelta', { query: { last_id: 5, ...token } }],
    ...['v2GetDelta', 'v1GetDelta', 'v1GetDeltaV2'].map((name) => [name, { query: { last_id: uuid, ...token } }]),
    ['v2GetConsensusByEvent', { path, query: { devig: 'shin', min_books: 5 } }],
    ['v2GetConsensusBySportAndDate', { path: day }, { include_books: false }],
    ['v1GetScheduleBySport', { path: { sportID: 4 }, query: { limit: 500, include: 'teams' } }],
    ['v2GetHedgeOpportunities', {}, { type: '2ways', limit: 20 }],
    ['v2GetDislocationsBySportAndDate', { path: day },
      { venue_type: 'exchange', min_edge_bps: 50, min_liquidity_usd: 100, sort: 'edge', devig: 'power' }],
    ['v2GetBestOddsByEvent', { path: { event_id: 'evt-1' }, query: { market_id: 29, line: 'Over 25.5' } }],
    ...['0', '+1.5', 'Yes'].map((line) => (
      ['v2GetParlayBook', { body: { legs: [{ ...leg, line }, leg], affiliate_ids: [19, 27], limit: 100 } }])),
  ]) {
    const { query, body } = buildProductRequest(id, input);
    assert.deepEqual({ ...query, ...input.query, ...defaults }, query, id);
    assert.deepEqual(body, input.body);
  }
});

test('a parameter without a published default is sent only when asked', () => {
  // The gateway's OAuth list must allow a parameter before a connected account may send it.
  assert.deepEqual(buildProductRequest('v1GetSpreads', { path: { id: '1' } }).query, {});
  assert.deepEqual(buildProductRequest('v2GetEventByID', { path }).query, { market_ids: '1,2,3', main_line: 'false', hide_closed: 'false' });
  // The gateway answers a game in progress from the live market only when the request carries no period_id, not even 0.
  for (const [id, input] of [
    ['v2GetBestOddsByEvent', { path: { event_id: 'evt-1' }, query: { market_id: 1 } }],
    ['v2GetBestOdds', { query: { event_id: 'evt-1', market_id: 1 } }],
  ]) {
    assert.deepEqual(buildProductRequest(id, input).query, { ...input.query, include_alternates: false, limit: 25 }, id);
    assert.equal(buildProductRequest(id, { ...input, query: { ...input.query, period_id: 0 } }).query.period_id, 0, id);
    assert.equal('default' in inputSchema(id).query.properties.period_id, false, id);
  }
});

test('the input schemas tell an agent the choices, defaults, formats and limits', () => {
  const { type } = inputSchema('v2GetHedgeOpportunities').query.properties;
  assert.deepEqual([type.allOf[0].enum, type.default], [['2ways', 'mainlines', 'props', '3ways', 'middles', 'posev', 'openev'], '2ways']);
  const events = inputSchema('v2GetEventsBySportAndDate');
  assert.equal(events.path.properties.date.format, 'date');
  assert.match(events.query.properties.affiliate_ids.description, /maximum 10/);
  for (const { id, path: route } of catalog.operations) {
    const offset = inputSchema(id).query?.properties.offset;
    // The hedge operations page with `offset`. Everywhere else it moves the start of the day.
    if (offset) assert.equal(/^Minutes behind UTC .*300 is midnight US Eastern/.test(offset.description), !route.includes('/hedge'), id);
  }
});
