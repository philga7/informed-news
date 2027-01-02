# Market card rules (feeder)

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](../decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

The rules the Market feeder (`feeders/market/`, [NEWS-415](https://informedcrew.atlassian.net/browse/NEWS-415)) follows. They are Market Bot's card rules, approved by Phil on Dec 9, 2026, copied here so the feeder needs no files from the shared box. The item's shape is [INGEST.md](../INGEST.md#morning), Market `data`. Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

## The card

- **NYSE trading days only** (weekdays that are not NYSE holidays; the list is `feeders/lib/nyse.mjs`, kept up in the repo). On a weekend or holiday the feeder posts nothing and exits 0. Id `market:YYYY-MM-DD` (the ET date), `card` `market`.
- **When:** about 6:45 AM ET. Two cron lines (UTC) cover EST and EDT; the feeder acts only from 6:40 to 7:15 AM ET.
- **Body:** two short sentences, about 110 to 150 characters:
  1. How the S&P 500, Nasdaq and Dow closed last session, each UP or DOWN with its % change (two decimals), or FLAT: `Last session the S&P 500 closed UP 0.45%, the Nasdaq UP 0.62% and the Dow DOWN 0.12%.`
  2. The biggest premarket mover of 1% or more from the mover list (the crypto ETFs IBIT, FBTC, ETHA and FETH left out), worded `<TICKER> is UP/DOWN x.xx% premarket.`; otherwise, if IBIT has a premarket price, `Bitcoin ETFs are UP/DOWN x.xx% premarket.`; otherwise `The VIX is at <value>.` (Market Bot's `daily-market-brief-send.py` builds it this way.)

  If the body is over 150 characters, the Dow clause is dropped. A missing Dow price drops the clause too.
- **`data.quotes`:** labels exactly `S&P`, `Nasdaq`, `VIX`, in that order; numbers, not text: the last regular-session close and its % change from the close before. A bar dated today is left out (the VIX trades from about 3:15 AM ET, so a 6:45 AM chart can already hold a live VIX), and the last close must be from the trading day before today; otherwise that price counts as missing.
- **Notes:** up to two. Default for the feeder: no holdings notes ("Needs attention", "Notable holding") until Phil decides. It sends one market-wide note when any crypto ETF has a premarket price: `Crypto ETFs premarket: IBIT UP 1.25%, FBTC UP 1.10%.`
- **Source:** quotes are fetched directly over HTTP from Yahoo Finance's public chart endpoint (`query1.finance.yahoo.com/v8/finance/chart/<symbol>`), the source Market Bot's `yfinance` uses (if `query1` fails after its retry, `query2`, Yahoo's other public host): `^GSPC`, `^IXIC`, `^DJI` and `^VIX` daily for the closes, and each ETF and mover with premarket data for the premarket price (the last price in today's premarket period, against the previous close).
- **No post:** a missing S&P 500, Nasdaq or VIX price means no post and one Telegram line. Every request (index closes and premarket prices) is retried once, then tried on `query2`; an answer with no usable price is not retried. Premarket requests time out after 8 seconds. With a slow Yahoo on both hosts and a full mover list, a run can take up to about 23 minutes at worst (about 36 s for each of 29 premarket symbols, plus up to about 90 s for each of the 4 indexes). The window is checked only when the run starts, and the card is still posted when the run ends.
- **Risk:** Yahoo has answered some datacenter addresses with 429 or asked for a cookie. It answered without one in testing on Dec 14, but the VPS is a different address: run `--dry-run --any-time` there at about 6:45 AM ET on a trading day before cutover.

## The mover list

`feeders/market/movers.json` (`{ "tickers": ["NVDA", "AAPL"] }`) holds the tickers that can be the premarket mover (the first 25 are used, so the run stays well inside its window). It ships empty, and stays empty for now (Phil, Dec 14: no holdings-based movers until he decides), so the second sentence falls through to the Bitcoin ETFs, then the VIX. `MARKET_MOVERS_FILE` in the env file can point at another file on the VPS instead, so the list can change without a release. The list is optional: a file that can't be read is logged (`the mover list could not be read`) and treated as empty, and the card still posts.
