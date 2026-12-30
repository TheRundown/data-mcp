# What the Data MCP covers

There are 90 read-only tools: six shortcuts for common questions, 81 public REST operations, and three that record a few seconds of a live WebSocket stream. The plan of your API key or account decides which data they return. A tool in this list is not proof that your plan includes it, or that there is a price right now.

## Shortcuts

| Tool | Product API request |
| --- | --- |
| `list_sports` | `GET /api/v2/sports` |
| `list_affiliates` | `GET /api/v2/affiliates` |
| `list_markets` | `GET /api/v2/markets`, or `GET /api/v2/sports/{sport_id}/markets/{date}` for one sport and date |
| `list_events` | `GET /api/v2/sports/{sport_id}/events/{date}`, or `GET /api/v2/sports/events/{date}` for several sports |
| `get_main_lines` | `GET /api/v2/events/{event_id}` |
| `list_futures` | `GET /api/v2/sports/{sport_id}/futures` |

## REST operations

Each tool is one route with its own checked path, query and body. No tool takes a URL, a method, a header or a credential. The two `POST` operations calculate with existing prices; they do not place a wager.

| Tool | Route |
| --- | --- |
| `v2GetDelta` | `GET /api/v2/delta` |
| `v2GetAllStats` | `GET /api/v2/stats` |
| `v2GetStatsSample` | `GET /api/v2/stats/sample` |
| `v2GetStatsByEvent` | `GET /api/v2/events/{eventID}/stats` |
| `v2GetPlayerStatsByEvent` | `GET /api/v2/events/{eventID}/players/stats` |
| `v2GetAllMarkets` | `GET /api/v2/markets` |
| `v2GetMarketsDelta` | `GET /api/v2/markets/delta` |
| `v2GetMarketLinePriceHistory` | `GET /api/v2/markets/history` |
| `v2GetMarketsParticipants` | `GET /api/v2/markets/participants` |
| `v2GetTeamByID` | `GET /api/v2/teams/{teamID}/` |
| `v2GetPlayersByTeam` | `GET /api/v2/teams/{teamID}/players` |
| `v2GetTeamStats` | `GET /api/v2/teams/{teamID}/stats` |
| `v2GetPlayerStatsByTeam` | `GET /api/v2/teams/{teamID}/players/stats` |
| `v2GetPlayerByID` | `GET /api/v2/players/{playerID}` |
| `v2GetSports` | `GET /api/v2/sports` |
| `v2GetDatesBySportIDs` | `GET /api/v2/sports/dates` |
| `v2GetMarketsByDate` | `GET /api/v2/sports/markets/{date}` |
| `v2GetEventsByDate` | `GET /api/v2/sports/events/{date}` |
| `v2GetTeamsBySport` | `GET /api/v2/sports/{sportID}/teams` |
| `v2GetEventsBySportAndDate` | `GET /api/v2/sports/{sportID}/events/{date}` |
| `v2GetDatesBySportID` | `GET /api/v2/sports/{sportID}/dates` |
| `v2GetDivisionsBySport` | `GET /api/v2/sports/{sportID}/divisions` |
| `v2GetConferencesBySport` | `GET /api/v2/sports/{sportID}/conferences` |
| `v2GetFuturesForSport` | `GET /api/v2/sports/{sportID}/futures` |
| `v2GetFuturesEventByID` | `GET /api/v2/sports/{sportID}/futures/{eventID}` |
| `v2GetOpenersBySportAndDate` | `GET /api/v2/sports/{sportID}/openers/{date}` |
| `v2GetClosingBySportAndDate` | `GET /api/v2/sports/{sportID}/closing/{date}` |
| `v2GetMarketsBySportAndDate` | `GET /api/v2/sports/{sportID}/markets/{date}` |
| `v2GetBestOddsBySportAndDate` | `GET /api/v2/sports/{sport_id}/odds/best-lines/{date}` |
| `v2GetSteamersBySportAndDate` | `GET /api/v2/sports/{sport_id}/odds/steamers/{date}` |
| `v2GetOutliersBySportAndDate` | `GET /api/v2/sports/{sport_id}/odds/outliers/{date}` |
| `v2GetAffiliates` | `GET /api/v2/affiliates` |
| `v2GetSportsbooks` | `GET /api/v2/sportsbooks` |
| `v2GetSeasonTypes` | `GET /api/v2/season_types` |
| `v2GetPublicTournament` | `GET /api/v2/public/tournament/{tournament}` |
| `v2GetEventByID` | `GET /api/v2/events/{eventID}` |
| `v2GetEventOpeners` | `GET /api/v2/events/{eventID}/openers` |
| `v2GetEventClosing` | `GET /api/v2/events/{eventID}/closing` |
| `v2GetAvailableMarketsByEvent` | `GET /api/v2/events/{eventID}/markets` |
| `v2GetMarketHistoryByEvent` | `GET /api/v2/events/{eventID}/markets/history` |
| `v2GetOpeningPricesByEvent` | `GET /api/v2/events/{eventID}/markets/opening` |
| `v2GetMarketLineHistoryByEvent` | `GET /api/v2/events/{eventID}/markets/{marketID}/history` |
| `v2GetBestLineByEvent` | `GET /api/v2/events/{eventID}/best-line` |
| `v2GetBestOddsByEvent` | `GET /api/v2/events/{event_id}/odds/best-line` |
| `v2GetPlaysByEvent` | `GET /api/v2/events/{eventID}/plays` |
| `v2GetBestOdds` | `GET /api/v2/odds/best-line` |
| `v2GetSteamers` | `GET /api/v2/odds/steamers` |
| `v2GetOutliers` | `GET /api/v2/odds/outliers` |
| `v2GetOddsSample` | `GET /api/v2/odds/sample` |
| `v2GetConsensus` | `GET /api/v2/odds/consensus` |
| `v2GetConsensusByEvent` | `GET /api/v2/events/{eventID}/odds/consensus` |
| `v2GetConsensusBySportAndDate` | `GET /api/v2/sports/{sportID}/odds/consensus/{date}` |
| `v2GetEV` | `GET /api/v2/odds/ev` |
| `v2GetEventEV` | `GET /api/v2/events/{eventID}/odds/ev` |
| `v2GetEVBySportAndDate` | `GET /api/v2/sports/{sportID}/odds/ev/{date}` |
| `v2GetDislocations` | `GET /api/v2/odds/dislocations` |
| `v2GetEventDislocations` | `GET /api/v2/events/{eventID}/odds/dislocations` |
| `v2GetDislocationsBySportAndDate` | `GET /api/v2/sports/{sportID}/odds/dislocations/{date}` |
| `v2GetParlayBook` | `POST /api/v2/odds/parlay-book` |
| `v2GetBestParlayBook` | `POST /api/v2/parlays/best-book` |
| `v1GetEventByID` | `GET /api/v1/events/{eventId}` |
| `v1GetByLineID` | `GET /api/v1/events/{eventId}/lines/{lineId}` |
| `v1GetDelta` | `GET /api/v1/delta` |
| `v1GetDeltaV2` | `GET /api/v1/deltaV2` |
| `v1GetBestLineMulti` | `GET /api/v1/lines/best` |
| `v1GetMoneylines` | `GET /api/v1/lines/{id}/moneyline` |
| `v1GetTotals` | `GET /api/v1/lines/{id}/total` |
| `v1GetTeamTotals` | `GET /api/v1/lines/{id}/team_total` |
| `v1GetSpreads` | `GET /api/v1/lines/{id}/spread` |
| `v1GetSports` | `GET /api/v1/sports` |
| `v1GetTeamsBySport` | `GET /api/v1/sports/{sportID}/teams` |
| `v1GetDivisionsBySport` | `GET /api/v1/sports/{sportID}/divisions` |
| `v1GetConferencesBySport` | `GET /api/v1/sports/{sportID}/conferences` |
| `v1GetDatesBySport` | `GET /api/v1/sports/{sportID}/dates` |
| `v1GetScheduleBySport` | `GET /api/v1/sports/{sportID}/schedule` |
| `v1GetEventsBySportAndDate` | `GET /api/v1/sports/{sportID}/events/{date}` |
| `v1GetOpenersBySportAndDate` | `GET /api/v1/sports/{sportID}/openers/{date}` |
| `v1GetClosingBySportAndDate` | `GET /api/v1/sports/{sportID}/closing/{date}` |
| `v1GetAffiliates` | `GET /api/v1/affiliates` |
| `v1GetSportsbooks` | `GET /api/v1/sportsbooks` |
| `v1GetSeasonTypes` | `GET /api/v1/season_types` |

For **+EV (positive expected value)**, use `v2GetEV` with `query.event_id`, `v2GetEventEV` with `path.eventID`, or `v2GetEVBySportAndDate` with `path.sportID` and `path.date`. The three corresponding `Dislocations` tools remain available. Each pair returns the same `dislocations` array. With a connected account, use these REST tools for +EV. Both +EV stream names require an eligible API key. The `ev_pct` field reports expected value as a percentage. The `dislocation_bps` field measures the probability edge in basis points.

57 of the V2 routes also answer under `/api/v1/v2/`. They are the same handlers, so they have no tools of their own.

Private, admin and account routes are left out, and so are the retired hedge routes of V1, which answer `410`. Answers never contain credentials or internal fields.

`product-operations.json` is the catalog behind these tools. `node scripts/generate-product-operations.mjs` makes it from `product-operation-source.json`; add `--check` to see whether it is up to date.

## Live captures

| Tool | Stream | What it records |
| --- | --- | --- |
| `capture_v1_stream` | `/api/v1/ws` | V1 frames for the events and sportsbooks you name |
| `capture_market_stream` | `/api/v2/ws/markets` | Price frames for events or sports, markets and sportsbooks |
| `capture_live_stream` | `/api/v2/ws` | Up to three subscriptions to markets, scores, plays, stats, live state, futures or +EV (`ev` or `dislocations` with an eligible API key), with snapshot, resync, usage and unsubscribe |

One call opens one WebSocket, records at most 5 seconds, 50 frames or 256 KiB, and closes it before it answers. Nothing keeps running afterwards, and nothing reconnects. The connection and subscription limits of your plan apply.

- `incomplete` and `gaps` say what is missing. An empty result only means that nothing came in that time.
- Plays can resume after a break with the cursor of each event. A resync is a new snapshot, not a replay.
- Stats have no snapshot on the stream. Get the starting values from a REST tool.
- With a connected account, priced streams need a plan with all periods, live odds, player props and no delay. Other plans can use the REST tools.
