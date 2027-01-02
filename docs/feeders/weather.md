# Weather card rules (feeder)

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](../decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

The rules the Weather feeder (`feeders/weather/`, [NEWS-414](https://informedcrew.atlassian.net/browse/NEWS-414)) follows. They are Weather Bot's card rules, approved by Phil on Dec 9, 2026, copied here so the feeder needs no files from the shared box. The item's shape is [INGEST.md](../INGEST.md#morning), Weather `data`. Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

## The card

- **One card a day**, id `weather:YYYY-MM-DD` (the ET date), `card` `weather`. Fixed once stored. Every run stamps its own times (`issuedAt`, `alertsAt`, `postedAt`), so a second run the same day normally gets a 409 and leaves the stored card as is (exit 0). Only a retry of the very same item gets 200 `unchanged`.
- **Four locations**, in this order: Jefferson, Dahlonega, Statesboro, and Greensboro GA (33.5757, -83.1824, Greene County). Greensboro is on the site card only, not in Weather Bot's Telegram brief.
- **Grid highs and lows, and `now.rainChancePct`:** ECMWF via Open-Meteo (`models=ecmwf_ifs`, daily `temperature_2m_max`, `temperature_2m_min` and `precipitation_probability_mean`), in °F, as whole degrees with halves rounded up. Four days, starting on the card date. All four locations are fetched directly every day, in one Open-Meteo request.
- **Now line:** Open-Meteo current conditions (`temperature_2m`, `weather_code` as a short word such as "clear" or "light rain"), used only if observed on the card date (ET). `now` is sent only if `temp`, `conditions` and `rainChancePct` are all present; otherwise that location has no `now`.
- **Alerts:** api.weather.gov `/alerts/active?zone=`, with a User-Agent, one request per location:

  | Location | County | Forecast zone |
  |---|---|---|
  | Jefferson | GAC157 (Jackson) | GAZ025 |
  | Dahlonega | GAC187 (Lumpkin) | GAZ015 |
  | Statesboro | GAC031 (Bulloch) | GAZ100 |
  | Greensboro | GAC133 (Greene) | GAZ050 |

  Only `Actual` watches, warnings and advisories count (the event name ends in Watch, Warning or Advisory). Statements, outlooks, cancels and test messages are ignored. The most severe product per location becomes `alert`: a warning beats a watch, a watch beats an advisory; then NWS severity (Extreme, Severe, Moderate, Minor); then the earliest onset. It is worded `<Event>: <NWS WHEN line>` (the text after `* WHEN...` in the NWS description, on one line, without its final period), or the event alone when there is no WHEN line, and is cut to 500 characters. `alertsAt` is the check time. There is no `note`.
- **`issuedAt`:** the direct-fetch time (when Open-Meteo answered). All times carry the ET offset, for example `2026-12-14T06:30:00-05:00`.
- **Body:** the NWS forecast for Jefferson, today and tonight (the forecast's first two periods, from api.weather.gov), written `<period name>: <detailed forecast>` twice.
- **Credit:** the card and its page link "Weather data by Open-Meteo.com" (CC BY 4.0, [NEWS-551](https://informedcrew.atlassian.net/browse/NEWS-551)). The free service is for non-commercial use only. Every source's terms are in [`feeders/sources.json`](../../feeders/sources.json).
- **No post:** if the ECMWF data, the NWS alerts or the NWS body is still missing after one retry, the feeder doesn't post and sends its one Telegram failure line. ECMWF data counts as missing when any location lacks a high or a low for any of the four days, or the days don't start on the card date.

## Checks before posting

Before a dry run prints the card or a run posts it, the feeder checks it against the Weather data rules in INGEST: the id and card, a zoned `postedAt`, `issuedAt` and `alertsAt`, 1 to 10 days and 1 to 12 locations, one whole-degree high and low per day with the low not above the high, a complete `now` (rain chance 0 to 100), an alert of 1 to 500 characters, no `note`, and `data` under 32 KB. A card that fails is not posted (exit 4, one Telegram line). The Weather feeder has no automatic fix for a 422 from the site: it exits 4.

## Coordinates

Jefferson 34.1171, -83.5724; Dahlonega 34.5326, -83.9849; Statesboro 32.4488, -81.7832; Greensboro 33.5757, -83.1824. The NWS body uses Jefferson's point.

## Example

```json
{
  "kind": "morning",
  "id": "weather:2026-12-14",
  "card": "weather",
  "body": "Today: Sunny, with a high near 57. Light west wind. Tonight: Mostly clear, with a low around 31. Calm wind.",
  "postedAt": "2026-12-14T06:30:00-05:00",
  "data": {
    "unit": "F",
    "issuedAt": "2026-12-14T06:30:00-05:00",
    "alertsAt": "2026-12-14T06:30:00-05:00",
    "days": ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"],
    "locations": [
      {
        "name": "Jefferson",
        "now": { "temp": 53, "conditions": "clear", "rainChancePct": 16 },
        "days": [{ "high": 58, "low": 51 }, { "high": 51, "low": 40 }, { "high": 50, "low": 39 }, { "high": 53, "low": 27 }],
        "alert": "Freeze Watch: Late Sunday night through Monday morning"
      }
    ]
  }
}
```

(The example shows one of the four locations.)
