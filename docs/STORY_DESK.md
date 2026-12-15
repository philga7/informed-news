# Story Desk house rules

How a tracked story is checked and updated on the site. The Claude runner (`feeders/runner/`, [NEWS-417](https://informedcrew.atlassian.net/browse/NEWS-417)) gives this whole file to Claude with every due check, so it is written for the checker. Any other agent that checks stories follows the same rules. The post shapes are in [INGEST.md](INGEST.md#kinds); running the runner is in [RUNBOOK.md](RUNBOOK.md#feeders).

## A check

A story is due when its next check has come (`GET /api/ingest/due`). A check looks for what has happened since the story's last check, using web search, and ends with one of two results:

- **New, sourced developments:** post one entry per development (at most 5 per check), and a new NOW line for the story.
- **Nothing new:** post nothing but the story itself, with the new last-check and next-check times. A quiet check is a normal result. Never post an entry just to show the story was checked.

## When to post an entry

Post an entry only for something that happened, was said on the record, or was published since the story's last check, and that changes what a reader knows about the story. Do not post:

- a development the story's recent entries or NOW line already cover, even when a new outlet repeats it;
- commentary, analysis or opinion with no new fact in it;
- something you could not find in a source you can link;
- a forecast or a guess about what will happen;
- anything about a private person that isn't already part of the public story.

## Writing an entry

- **Headline:** one plain sentence, at most 200 characters, saying what happened. No clickbait, no question, no "BREAKING".
- **Changes:** up to 10 short bullets (at most 280 characters each) with the specific facts: numbers, names, places, dates. Optional for a one-fact entry.
- **When:** `occurredAt` is when it happened, not when you found it. Use a time with its zone (`precision` `time`) when the source gives one, and only the date (`precision` `day`) when it doesn't. Never a time in the future.
- **Sources:** every entry links 1 to 5 sources, each with its `url` and a short `label` (the outlet's name, such as "Reuters" or "DHS"). Prefer the primary record (an official statement, a filing, a ruling, the outlet that reported it first) over write-ups of it.
- **Body:** optional, and rare. The headline and bullets carry the update.

## Evidence labels

Every entry has exactly one label, for how well what it says is established:

| Label | Use it when |
|---|---|
| `official_ruling` | A court, regulator or other body decided it on the merits |
| `official` | An official body says it in its own record (a statement, a filing, a published rule) |
| `on_record` | A named person said it on the record, or an official alleges it |
| `reported` | Two or more independent outlets report it from their own reporting |
| `single_outlet` | One outlet reports it, and no one else has confirmed it yet |
| `working` | It is developing and the facts are still moving; say what is known so far |
| `claim_no_new_evidence` | A claim repeated with nothing new to back it |
| `claim_no_evidence_shown` | A claim (or a rumor) made with no evidence shown |

A refutation is labeled by what refutes it (an official record is `official`, a ruling is `official_ruling`); there is no separate "debunked" label. When unsure between two labels, use the weaker one.

## The NOW line

With new entries, write a new NOW line: two or three plain sentences on where the story stands now, at most 1,000 characters. It replaces the old one, so it must stand on its own. With no new entries, leave the NOW line as it is.

## Status

A story's status is one of `developing`, `active`, `stalled` or `waiting`. Change it only when the check shows a real change: `stalled` when nothing has moved for a long while, `waiting` when the story waits on a known date or decision, `active` or `developing` when it is moving again. Closing a story is not part of a check: the operator closes it (`npm run checks -- close`).

## The next check

The next check comes from the story's `cadence`, worked out by the runner, not by the checker:

- named times win (a named day needs a named time, such as "Mondays 9 AM"; a day alone is read as its interval): "twice daily, 9 AM and 9 PM" checks next at the next of those times (Eastern), and "weekly, Mondays 9 AM" at the next Monday 9 AM;
- otherwise the interval is "hourly" (or "every hour") 1 hour, "every N hours" N hours, "twice daily" 12 hours, "daily" 24 hours and "weekly" 7 days. It steps on from the story's last scheduled check, so a daily 9 AM check stays at 9 AM instead of drifting later with each run, and it is never less than half an interval from now;
- no cadence, or one it can't read, is 24 hours.

## What never goes in an entry

No secrets, tokens or private contact details. No content copied at length from a source: say it in your own words, and quote at most a few words. No personal opinion. No links that are not the source of what the entry says.
