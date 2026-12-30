import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { captureWebSocket, liveStreamSchemas, publicLiveStreamSchemas } from '../live-stream.mjs';
import { streamServer } from './stream-server.mjs';

const apiKey = 'isolated-product-key';
const event_ids = ['evt-1'];
const book = { event_ids, affiliate_ids: [19] };
const prices = { ...book, market_ids: [1] };
const resume = { plays: { 'evt-1': 5 } };
const plays = (params = { event_ids }) => ({ id: 'p', channel: 'plays', params });

// Captures from a local server that sends `first` to a new connection and `answer(command)` after a command. The clock
// stands still until nothing more is under way. Then the capture's time is up, unless `quiet` is given.
async function capture(t, { endpoint = 'v2_markets', args = { filters: prices }, first = [], answer = () => [],
  connected = () => {}, upgrade, quiet = () => t.mock.timers.tick(5000), ...options } = {}) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  const { WebSocketImpl, seen } = await streamServer(t, (peer, request) => {
    const send = (frames) => frames.forEach((frame) => {
      peer.send(typeof frame === 'string' || Buffer.isBuffer(frame) ? frame : JSON.stringify(frame));
    });
    connected(peer, request);
    send(first);
    peer.on('message', (raw) => {
      commands.push(JSON.parse(raw));
      send(answer(commands.at(-1)));
    });
  }, { upgrade, quiet });
  const result = await captureWebSocket({ endpoint, apiKey, args, ...options }, { WebSocketImpl });
  return { ...result, commands, seen };
}
const multiplex = (t, subscription, { actions, answer }) => (
  capture(t, { endpoint: 'v2', args: { subscriptions: [subscription], actions }, answer }));

// A socket that never answers. It opens at once, unless it is stalled.
function silentSocket(stalled) {
  return class SilentSocket extends EventEmitter {
    static last;
    readyState = WebSocket.CONNECTING;
    constructor() {
      super();
      SilentSocket.last = this;
      if (!stalled) queueMicrotask(() => { this.readyState = WebSocket.OPEN; this.emit('open'); });
    }
    close() { this.readyState = WebSocket.CLOSING; }
    terminate() { this.readyState = WebSocket.CLOSED; this.emit('close'); }
  };
}

test('every endpoint takes only its own bounded and scoped input', () => {
  const filters = (params) => ({ filters: params });
  const sub = (channel, params) => ({ subscriptions: [{ id: 'p', channel, params }] });
  const act = (...actions) => ({ subscriptions: [plays()], actions });
  const scope = { event_ids, sport_ids: [4] };
  const game = { ...scope, date: '2026-10-03', offset: -840, event_status: 'STATUS_FINAL', exclude_status: 'STATUS_FINAL', snapshot: true };
  const hedge = { ...book, sources: ['sportsbook'], min_percent: 1, include_live: true, include_links: true };
  for (const [endpoint, accepted, hedgeOnly, refused] of [
    ['v1', [filters({ event_ids, sport_ids: [0], affiliate_ids: [0], date: '2026-10-03' })], [], [
      filters({ sport_ids: [4], affiliate_ids: [19] }), filters({ event_ids }),
      filters({ ...book, date: '2026-02-30' }),
    ]],
    ['v2_markets', [
      filters(prices), { ...filters({ ...prices, event_ids: undefined, sport_ids: [4], main_line: true }), duration_ms: 1, max_frames: 1 },
    ], [], [
      ...[{ url: 'https://other.example' }, { api_key: apiKey }, { duration_ms: 5001 }, { duration_ms: 0 }, { max_frames: 51 },
        { max_frames: 0 }].map((rest) => ({ ...filters(prices), ...rest })),
      ...[{ extra: 1 }, { event_ids: undefined }, { market_ids: undefined }, { affiliate_ids: undefined },
        { affiliate_ids: [0] }, { event_ids: ['../x'] }].map((change) => filters({ ...prices, ...change })),
    ]],
    ['v2_hedge', [], [filters(hedge)], [
      filters({ event_ids }), filters({ affiliate_ids: [19] }), filters({ ...book, sources: ['sportsbook', 'PrOpPoSeV'] }),
    ]],
    ['v2', [
      // Every channel with all of its options.
      sub('markets', { ...game, ...prices, main_line: true, participant_ids: [1], participant_type: 'TYPE_TEAM', hide_no_markets: true }),
      sub('futures', { ...scope, ...prices, main_line: true, snapshot: true }), sub('scores', game), sub('stats', scope),
      ...['live', 'live_game_state', 'game_state'].map((channel) => sub(channel, { ...game, limit: 500, before_sequence: 5 })),
      sub('live', { event_ids, after_sequence: 5 }), sub('plays', { ...scope, snapshot: true, limit: 500, before_sequence: 5 }),
      sub('plays', { event_ids, after_sequence: 5 }), sub('plays', { resume }), sub('plays', { event_ids, resume }),
      sub('dislocations', { ...scope, ...prices, date: '2026-10-03', offset: 840, period_ids: [0], venue_type: 'exchange', min_edge_bps: 50,
        min_liquidity_usd: 100, devig: 'power', min_books: 3, include_alternates: true, sort: 'edge', limit: 1000, snapshot: true }),
      // A snapshot of a whole sport.
      sub('scores', { sport_ids: [4], date: '2026-10-03', snapshot: true }), sub('dislocations', { sport_ids: [4], snapshot: true }),
      sub('futures', { ...prices, event_ids: undefined, sport_ids: [4, 5], snapshot: true }),
      act({ action: 'snapshot', id: 'p' }, { action: 'resync', id: 'p', params: { event_ids } }, { action: 'usage' },
        { action: 'unsubscribe', id: 'p' }),
    ], [sub('hedge', hedge)], [
      ...[[], [plays(), plays()], ['a', 'b', 'c', 'd'].map((id) => ({ ...plays(), id }))].map((subscriptions) => ({ subscriptions })),
      ...[{ ...prices, affiliate_ids: undefined }, book, { ...prices, before_sequence: 5 }].map((params) => sub('markets', params)),
      ...[{}, prices, { event_ids, limit: 5 }, { event_ids, participant_type: 'TYPE_TEAM' }, { sport_ids: [4], snapshot: true }]
        .map((params) => sub('scores', params)),
      ...[{ limit: 501 }, { before_sequence: 5, after_sequence: 5 }, { resume, snapshot: true }, { resume, after_sequence: 5 },
        { resume, event_ids: ['evt-2'] }].map((change) => sub('plays', { event_ids, ...change })),
      sub('plays', { sport_ids: [4], snapshot: true }), sub('live', { event_ids, resume }), sub('stats', { event_ids, snapshot: true }),
      sub('futures', { ...prices, snapshot: true }), sub('futures', { ...prices, sport_ids: [4, 5], snapshot: true }),
      sub('dislocations', { snapshot: true }), sub('other', { event_ids }),
      ...[{ event_ids }, { ...book, participant_ids: [1] }, { ...book, sources: ['propposev'] }].map((params) => sub('hedge', params)),
      ...[{ action: 'replay', id: 'p' }, { action: 'snapshot', id: 'other' }, { action: 'usage', id: 'p' }, { action: 'usage', params: {} },
        { action: 'unsubscribe', id: 'p', params: {} }, { action: 'resync', id: 'p', params: { resume } },
        { action: 'snapshot', id: 'p', params: { limit: 501 } }].map((action) => act(action)),
      act(...Array(7).fill({ action: 'usage' })),
    ]],
  ]) {
    // The public schemas have no hedge endpoint, channel or options.
    for (const [inputs, expected] of [[accepted, [true, true]], [hedgeOnly, [true, false]], [refused, [false, false]]]) {
      for (const args of inputs) {
        const found = [liveStreamSchemas, publicLiveStreamSchemas].map((schemas) => schemas[endpoint]?.safeParse(args).success ?? false);
        assert.deepEqual(found, expected, `${endpoint} ${JSON.stringify(args)}`);
      }
    }
  }
});

test('a capture that may not start opens no socket', async () => {
  const WebSocketImpl = class { constructor() { assert.fail('a socket was opened'); } };
  for (const [change, code, includeHedgeTools] of [
    [{ apiKey: '' }, 'missing_credentials'], [{ apiKey: 'two keys' }, 'missing_credentials'],
    [{ expiresAt: Date.now() - 1 }, 'credential_expired'], [{ expiresAt: 'invalid' }, 'credential_expired'],
    [{ signal: AbortSignal.abort() }, 'request_aborted'], [{ args: {} }, 'invalid_request'], [{ endpoint: 'other' }, 'invalid_request'],
    [{ endpoint: 'v2_hedge', args: { filters: book } }, 'invalid_request', false],
  ]) {
    const request = { endpoint: 'v2_markets', apiKey, args: { filters: prices }, ...change };
    await assert.rejects(captureWebSocket(request, { WebSocketImpl, includeHedgeTools }), { code });
  }
});

test('every endpoint has its fixed address, its filters in the query and the key in a header', async (t) => {
  for (const [endpoint, args, url] of [
    ['v1', { filters: { ...book, sport_ids: [4, 2], date: '2026-10-03' } },
      '/api/v1/ws?sport_ids=4,2&event_ids=evt-1&affiliate_ids=19&date=2026-10-03'],
    ['v2_markets', { filters: prices }, '/api/v2/ws/markets?event_ids=evt-1&market_ids=1&affiliate_ids=19'],
    ['v2_hedge', { filters: { ...book, include_live: true } }, '/api/v2/ws/hedge?event_ids=evt-1&affiliate_ids=19&include_live=true'],
    ['v2', { subscriptions: [plays()] }, '/api/v2/ws'],
  ]) {
    let headers;
    const result = await capture(t, { endpoint, args, connected(peer, request) {
      ({ headers } = request);
      peer.send('{"meta":{"type":"market_', { fin: false });
      peer.send('price"}}', { fin: true });
    } });
    const [{ url: sent, options }] = result.seen;
    assert.equal(decodeURIComponent(sent), `wss://therundown.io${url}`);
    assert.equal(result.source_url, sent);
    assert.equal(headers['x-therundown-key'], apiKey);
    assert.deepEqual([options.followRedirects, options.perMessageDeflate, options.maxPayload], [false, false, 262_144]);
    assert.deepEqual([result.frames, result.stop_reason], [[{ meta: { type: 'market_price' } }], 'duration_limit']);
  }
});

test('the controls follow when every subscription has what it asked for', async (t) => {
  const dislocations = { id: 'd', channel: 'dislocations', params: { sport_ids: [4], offset: 300 } };
  const subscriptions = [plays({ event_ids, resume }), dislocations];
  const actions = [{ action: 'snapshot', id: 'p' }, { action: 'resync', id: 'p' }, { action: 'usage' }, { action: 'unsubscribe', id: 'p' }];
  const complete = (id) => [{ type: 'snapshot', id }, { type: 'snapshot_complete', id }];
  const result = await capture(t, { endpoint: 'v2', args: { subscriptions, actions }, answer: ({ action, id }) => ({
    subscribe: [{ type: 'subscribed', id }, ...(id === 'p' ? [{ type: 'resume_complete', id, cursors: { 'evt-1': 6 } }] : complete(id))],
    snapshot: complete(id),
    resync: [...complete(id), { type: 'resync_ack', id }],
    usage: [{ type: 'usage' }],
    unsubscribe: [{ type: 'unsubscribed', id }],
  })[action] });
  assert.deepEqual(result.commands, [
    { action: 'subscribe', ...subscriptions[0] },
    { action: 'subscribe', ...dislocations, params: { ...dislocations.params, offset: '300' } },
    ...actions,
  ]);
  assert.deepEqual(result.commands_sent, result.commands.map(({ action }) => action));
  assert.deepEqual([result.incomplete, result.gaps, result.snapshot_complete, result.resync_ack, result.resume_complete],
    [false, [], ['d', 'p'], ['p'], { p: { 'evt-1': 6 } }]);
});

test('whatever is missing is named', async (t) => {
  const subscribed = { type: 'subscribed', id: 'p' };
  const complete = { type: 'snapshot_complete', id: 'p' };
  const delta = (sub_sequence, sequence) => ({ type: 'delta', id: 'p', sub_sequence, sequence });
  for (const [gaps, subscription, answers, actions] of [
    [['subscription_not_acknowledged:p', 'controls_not_sent'], plays(), {}, [{ action: 'usage' }]],
    [['snapshot_incomplete:p', 'controls_not_sent'], plays({ event_ids, snapshot: true }), { subscribe: [subscribed] },
      [{ action: 'usage' }]],
    [['snapshot_incomplete:p'], { id: 'p', channel: 'dislocations', params: { sport_ids: [4] } }, { subscribe: [subscribed] }],
    [[], { id: 'p', channel: 'dislocations', params: { sport_ids: [4], snapshot: false } }, { subscribe: [subscribed] }],
    [['resume_incomplete:p'], plays({ resume }), { subscribe: [subscribed, delta(1)] }],
    // One completion is not enough for two snapshots.
    [['snapshot_incomplete:p', 'resync_incomplete:p'], plays(), { subscribe: [subscribed], snapshot: [complete] },
      [{ action: 'snapshot', id: 'p' }, { action: 'resync', id: 'p' }]],
    [['unsubscribe_incomplete:p'], plays(), { subscribe: [subscribed] }, [{ action: 'unsubscribe', id: 'p' }]],
    // Only the subscription's own sequence counts.
    [['sub_sequence_gap:p'], plays(), { subscribe: [subscribed, delta(1, 500), delta(3, 501)] }],
    [['sub_sequence_gap:p'], plays(), { subscribe: [subscribed, delta(2)] }],
    [[], plays(), { subscribe: [subscribed, delta(1, 500), delta(2, 2)] }],
    [['upstream_error', 'upstream_snapshot_error'], plays(), { subscribe: [subscribed, { type: 'error' }, { type: 'snapshot_error' }] }],
  ]) {
    const result = await multiplex(t, subscription, { actions, answer: ({ action }) => answers[action] ?? [] });
    assert.deepEqual(result.gaps, gaps);
    assert.equal(result.incomplete, gaps.length > 0);
  }
  const closed = await capture(t, { connected: (peer) => peer.once('pong', () => peer.close()), quiet: () => {} });
  assert.deepEqual([closed.gaps, closed.stop_reason], [['upstream_closed'], 'upstream_closed']);
});

test('frames lose the key and private fields, and keep the rest', async (t) => {
  const kept = { affiliate_ids: [19, 27], prices: { 27: {} }, data: { source_id: 'player', affiliate_source_ids: { 27: 'a' }, bets: [{ affiliate_id: 27 }] } };
  const result = await capture(t, { first: [{ ...kept, [apiKey]: [`a ${apiKey}`], api_key: 'private' }] });
  assert.deepEqual(result.frames, [{ ...kept, '[redacted]': ['a [redacted]'] }]);
  assert.deepEqual(result.gaps, []);
});

test('a capture ends at its frame or byte limit', async (t) => {
  let closed;
  const text = 'a'.repeat(140_000);
  for (const [max_frames, frames, kept, gaps] of [
    [2, [{ type: 'a' }, { type: 'b' }, { type: 'c' }], [{ type: 'a' }, { type: 'b' }], ['frame_limit']],
    [50, [{ text }, { text }], [{ text }], ['byte_limit']],
  ]) {
    const connected = (peer) => { closed = once(peer, 'close'); };
    const result = await capture(t, { args: { filters: prices, max_frames }, first: frames, connected });
    assert.deepEqual([result.frames, result.received_frames, result.gaps, result.stop_reason], [kept, 2, gaps, gaps.at(-1)]);
    await closed;
  }
});

test('a frame that is too large or is not a JSON object ends the capture with an error', async (t) => {
  const nested = `{"data":${'['.repeat(100)}${']'.repeat(100)}}`;
  for (const [frame, code] of [
    [{ text: 'x'.repeat(262_145) }, 'response_too_large'],
    ...[`not-json-${apiKey}`, '[]', '5', Buffer.from('{}'), nested, { data: Array(20_000).fill(0) }].map((one) => [one, 'invalid_response']),
  ]) await assert.rejects(capture(t, { first: [frame] }), { code, message: 'The bounded WebSocket capture could not complete.' });
});

test('a subscription may have the name of an object property', async (t) => {
  const answer = ({ id }) => [{ type: 'subscribed', id }, { type: 'resume_complete', id, cursors: resume.plays }];
  const result = await multiplex(t, { ...plays({ resume }), id: '__proto__' }, { answer });
  assert.deepEqual([Object.entries(result.resume_complete), result.gaps], [[['__proto__', resume.plays]], []]);
});

test('a rejected handshake keeps its status, and follows no redirect', async (t) => {
  for (const [from, status, retryAfter] of [[401, 401, null], [403, 403, null], [429, 429, 3], [302, 503, null], [500, 503, null]]) {
    await assert.rejects(capture(t, { upgrade: (_request, socket) => {
      socket.end(`HTTP/1.1 ${from} No\r\nContent-Length: 0\r\nRetry-After: 3\r\nLocation: https://other.example\r\n\r\n`);
    } }), { code: 'upstream_rejected', status, retryAfter });
  }
});

test('a cancelled call or an expired credential ends a quiet capture', async (t) => {
  const caller = new AbortController();
  await assert.rejects(capture(t, { signal: caller.signal, quiet: () => caller.abort() }), { code: 'request_aborted' });
  await assert.rejects(capture(t, { expiresAt: Date.now() + 4000 }), { code: 'credential_expired', status: 401 });
});

test('a socket that does not answer is cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const tick = (ms) => t.mock.timers.tick(ms);
  const start = async (WebSocketImpl, options) => {
    const result = captureWebSocket({ endpoint: 'v2_markets', apiKey, args: { filters: prices }, ...options }, { WebSocketImpl });
    result.catch(() => {});
    await new Promise(setImmediate);
    return { result, socket: WebSocketImpl.last };
  };
  const stalled = await start(silentSocket(true));
  tick(1999);
  assert.equal(stalled.socket.readyState, WebSocket.CONNECTING);
  tick(1);
  await assert.rejects(stalled.result, { code: 'upstream_unavailable' });

  const quiet = await start(silentSocket());
  tick(5000);
  assert.equal(quiet.socket.readyState, WebSocket.CLOSING);
  tick(100);
  assert.deepEqual([(await quiet.result).stop_reason, quiet.socket.readyState], ['duration_limit', WebSocket.CLOSED]);

  // A call that is cancelled or expires while its socket closes gets nothing.
  const caller = new AbortController();
  const cancelled = await start(silentSocket(), { signal: caller.signal });
  tick(5000);
  caller.abort();
  await assert.rejects(cancelled.result, { code: 'request_aborted' });
  const expired = await start(silentSocket(), { expiresAt: Date.now() + 5050 });
  tick(5050);
  await assert.rejects(expired.result, { code: 'credential_expired' });
});

test('+EV uses the same scoped filters and limits for both channel names', () => {
  const params = { sport_ids: [4], date: '2026-10-03', offset: -840, market_ids: [29], affiliate_ids: [19, 27],
    period_ids: [0], venue_type: 'all', min_edge_bps: 0, min_liquidity_usd: 100, devig: 'power',
    min_books: 3, include_alternates: true, sort: 'ev', limit: 1000, snapshot: true };
  for (const { v2 } of [publicLiveStreamSchemas, liveStreamSchemas]) {
    for (const channel of ['ev', 'dislocations']) {
      const input = (p) => ({ subscriptions: [{ id: 'e', channel, params: p }] });
      for (const valid of [params, { event_ids }, { sport_ids: [4], snapshot: true }]) {
        assert.deepEqual(v2.parse(input(valid)).subscriptions, input(valid).subscriptions);
      }
      for (const invalid of [{}, { event_ids, resume }, { ...params, limit: 1001 }, { ...params, offset: -841 },
        { ...params, min_books: 2 }, { ...params, main_line: true }, { ...params, sources: ['other'] }]) {
        assert.equal(v2.safeParse(input(invalid)).success, false);
      }
      assert.equal(v2.safeParse({ ...input(params), actions: [{ action: 'resync', id: 'e', params: { min_books: 2 } }] }).success, false);
    }
  }
});

test('+EV keeps the requested channel on the wire and waits for both snapshots', async (t) => {
  const subscriptions = ['ev', 'dislocations'].map((channel) => ({ id: channel, channel, params: { sport_ids: [4] } }));
  const actions = [{ action: 'resync', id: 'ev' }, { action: 'unsubscribe', id: 'dislocations' }];
  const data = { dislocations: [{ dislocation_bps: 205, ev_pct: 4.1 }] };
  const snapshots = (id) => [{ type: 'snapshot', id, channel: id, snapshot_type: id, data }, { type: 'snapshot_complete', id }];
  const delta = { type: 'delta', id: 'ev', sub_sequence: 1, meta: { type: 'dislocation' },
    data: { dislocation_id: 'one', dislocation: data.dislocations[0] } };
  const reply = await capture(t, { endpoint: 'v2', args: { subscriptions, actions }, answer: ({ action, id }) => ({
    subscribe: [{ type: 'subscribed', id }, ...snapshots(id)],
    resync: [...snapshots(id), { type: 'resync_ack', id }, delta],
    unsubscribe: [{ type: 'unsubscribed', id }],
  })[action] });
  assert.deepEqual(reply.commands, [...subscriptions.map((sub) => ({ action: 'subscribe', ...sub })), ...actions]);
  assert.deepEqual(reply.gaps, []);
  assert.deepEqual(reply.resync_ack, ['ev']);
  assert.deepEqual(reply.frames.filter((f) => f.type === 'snapshot'),
    [snapshots('ev')[0], snapshots('dislocations')[0], snapshots('ev')[0]]);
  assert.deepEqual(reply.frames.find((f) => f.type === 'delta'), delta);
  for (const channel of ['ev', 'dislocations']) {
    for (const params of [{ event_ids }, { event_ids, snapshot: false }]) {
      const result = await multiplex(t, { id: 'e', channel, params }, { actions: [{ action: 'usage' }],
        answer: ({ action }) => action === 'subscribe' ? [{ type: 'subscribed', id: 'e' }] : [{ type: 'usage' }] });
      const wait = params.snapshot !== false;
      assert.deepEqual(result.gaps, wait ? ['snapshot_incomplete:e', 'controls_not_sent'] : []);
      assert.deepEqual(result.commands_sent, wait ? ['subscribe'] : ['subscribe', 'usage']);
    }
  }
});
