// `npm run smoke` checks the stdio server against the real Product API. The README has the settings.
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { TOOL_NAMES } from './server.mjs';

const OFFSET = 300; // minutes behind UTC: US Eastern standard time
const onOff = z.enum(['0', '1']).default('0');

/** Reads the environment. */
export const smokeScope = z.object({
  THERUNDOWN_SMOKE_DATE: z.iso.date().default(() => new Date(Date.now() - OFFSET * 60_000).toISOString().slice(0, 10)),
  THERUNDOWN_SMOKE_SPORT_ID: z.coerce.number().int().min(1).max(2147483647).default(4),
  THERUNDOWN_SMOKE_LIVE: onOff,
  THERUNDOWN_SMOKE_FUTURES: onOff,
}).refine((env) => env.THERUNDOWN_SMOKE_LIVE === '0' || env.THERUNDOWN_SMOKE_FUTURES === '0').transform((env) => {
  const scope = { sport_id: env.THERUNDOWN_SMOKE_SPORT_ID, affiliate_ids: [19, 23] };
  if (env.THERUNDOWN_SMOKE_FUTURES === '1') return { kind: 'futures', ...scope, market_ids: [1141], limit: 50 };
  const market_ids = env.THERUNDOWN_SMOKE_LIVE === '1' ? [1, 2, 3, 41, 42, 43] : [1, 2, 3];
  return { kind: 'dated', ...scope, market_ids, date: env.THERUNDOWN_SMOKE_DATE, offset: OFFSET };
});

export const hasExpectedTools = (tools) => (
  isDeepStrictEqual(tools.map(({ name }) => name).sort(), [...TOOL_NAMES].sort()));

// An event can have only live markets when the scope asks for prematch markets.
export const selectEventId = (events, marketIds) => (
  events.find(({ event_id, market_ids }) => event_id && market_ids.some((id) => marketIds.includes(id)))?.event_id ?? null);

async function check(scope) {
  const { kind, ...filters } = scope;
  const { market_ids, affiliate_ids } = scope;
  const report = { status: 'inconclusive', checked_at: new Date().toISOString(), scope, main_lines: 0, source_urls: [], usage: {} };
  const options = { signal: AbortSignal.timeout(60_000), timeout: 15_000 };
  const client = new Client({ name: 'therundown-data-smoke', version: '1.0.0' });
  const call = async (name, args) => {
    const { isError, structuredContent } = await client.callTool({ name, arguments: args }, undefined, options);
    if (isError) throw new Error(name);
    report.source_urls.push(structuredContent.source_url);
    report.usage[name] = structuredContent.usage;
    return structuredContent.data;
  };
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ['server.mjs'], cwd: fileURLToPath(new URL('.', import.meta.url)), stderr: 'pipe',
      env: { PATH: process.env.PATH, THERUNDOWN_API_KEY: process.env.THERUNDOWN_API_KEY },
    }), options);
    const { tools } = await client.listTools(undefined, options);
    if (!hasExpectedTools(tools)) throw new Error('unexpected_tool_contract');
    report.tools = tools.length;
    if (kind === 'futures') {
      const { events } = await call('list_futures', filters);
      report.events = events.length;
      report.event_id = selectEventId(events, market_ids);
      report.main_lines = events.flatMap(({ main_lines }) => main_lines).length;
    } else {
      const { items, total } = await call('list_events', filters);
      report.events = total;
      report.event_id = selectEventId(items, market_ids);
      if (report.event_id) {
        await sleep(1000); // The Free plan has one request per second.
        report.main_lines = (await call('get_main_lines', { event_id: report.event_id, market_ids, affiliate_ids })).total;
      }
    }
    if (report.main_lines > 0) report.status = 'ok';
    return report;
  } finally {
    await client.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { data: scope } = smokeScope.safeParse(process.env);
  process.exitCode = 2;
  if (!scope) {
    console.error('Use valid THERUNDOWN_SMOKE_DATE, THERUNDOWN_SMOKE_SPORT_ID, THERUNDOWN_SMOKE_LIVE=0 or 1, and '
      + 'THERUNDOWN_SMOKE_FUTURES=0 or 1.');
  } else if (!process.env.THERUNDOWN_API_KEY?.trim()) {
    console.error('Set THERUNDOWN_API_KEY privately in your environment.');
  } else {
    try {
      const report = await check(scope);
      console.log(JSON.stringify(report));
      if (report.status === 'ok') process.exitCode = 0;
    } catch {
      console.error('Smoke check failed.');
      process.exitCode = 1;
    }
  }
}
