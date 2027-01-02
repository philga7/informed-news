# Story Desk house rules

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

How a tracked story is checked and updated on the site. The Claude runner (`feeders/runner/`, [NEWS-417](https://informedcrew.atlassian.net/browse/NEWS-417)) gives this whole file to Claude with every due check, so it is written for the checker. Any other agent that checks stories follows the same rules. The post shapes are in [INGEST.md](INGEST.md#kinds); running the runner is in [RUNBOOK.md](RUNBOOK.md#feeders).

## Glossary

`informed-news` keeps a living intelligence dossier on each story: the shared hub for public evidence. `informed-brain` is the separate, private hub for synthesis, and nothing from it is posted here. These eight terms mean the same thing on the site, in these rules and in the docs:

| Term | What it means |
|---|---|
| **Story** | One tracked subject: a timeline of entries, a NOW line and a status. Never "situation" |
| **Hub / Branch** | A hub is a story with narrower stories under it. A branch is one of those: a story of its own that belongs to one hub |
| **Entry** | One dated development on a story's timeline, with one evidence label and its links. Never rewritten; a correction is a new entry |
| **Source** | Secondary news reporting that an entry cites, named by its outlet |
| **Artifact** | A primary record: a court filing, ruling, executive order, statute, official report, dataset, transcript or other official document (a treaty, a UN resolution, an agency rule). One artifact can back many entries and stories |
| **Link (`Related`)** | A deliberate pointer from one story to another, with a one-line reason |
| **Tag (`Also in`)** | A topic word on entries. Stories that share a tag are listed under Also in |
| **Panel** | A structured block on a story page, such as fronts, seats, claims, figures, actors or watch |

These are definitions only. The reply format decides what a check returns, and the sections below say when to use each part.

## A check

A story is due when its next check has come (`GET /api/ingest/due`). A check looks for what has happened since the story's last check, using web search, and ends with one of two results:

- **New, sourced developments:** post one entry per development (at most 5 per check), and a new NOW line for the story.
- **Nothing new:** post nothing but the story itself, with the new last-check and next-check times. A quiet check is a normal result. Never post an entry just to show the story was checked. One thing may still change on a quiet check: a stored panel that is out of date (see [Panels](#panels-by-kind-of-story)).

New links and new artifacts come only with a new entry in the same check.

## When to post an entry

Post an entry only for something that happened, was said on the record, or was published since the story's last check, and that changes what a reader knows about the story. Do not post:

- a development the story's recent entries or NOW line already cover, even when a new outlet repeats it;
- commentary, analysis or opinion with no new fact in it;
- something you could not find in a source you can link;
- a forecast or a guess about what will happen;
- an earthquake that did not change the story. A quake gets an entry only when it did, such as deaths or a damaged site; the Earthquakes card or USGS has the rest;
- anything about a private person that isn't already part of the public story.

## Writing an entry

- **Headline:** one plain sentence, at most 200 characters, saying what happened. No clickbait, no question, no "BREAKING".
- **Changes:** up to 10 short bullets (at most 280 characters each) with the specific facts: numbers, names, places, dates. Optional for a one-fact entry.
- **When:** `occurredAt` is when it happened, not when you found it. Use a time with its zone (`precision` `time`) when the source gives one, and only the date (`precision` `day`) when it doesn't. Never a time in the future.
- **Sources:** every entry links 1 to 5 sources, each with its `url` and a short `label` (the outlet's name, such as "Reuters" or "DHS"). Prefer an official statement, or the outlet that reported it first, over write-ups of it. A primary record goes in the entry's artifacts instead (see [Artifacts](#artifacts)), and an entry with an artifact may have no sources.
- **Tags:** the topics the entry is about, usually 1 to 3. See [Tags](#tags).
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

## The state line

The story page opens with one line on where the story stands, in bold above the NOW line. Send it as `line` with every new entry. With nothing new, send one only when the story shows no `line` or the one it shows no longer holds; leave it out and the one it shows stays.

- One or two plain sentences, at most 200 characters, that a reader new to the story understands. Say where things stand, not what this check did.
- Name the 1 to 5 entries of this story it rests on, new or listed. Everything it says must be in them, with every number as they have it.
- The site shows the weakest label among those entries beside the line, so rest it on the strongest that carry it, and never write a label or a date of checking in the text.
- Keep a claim with whoever made it: "The ministry says …". Never turn one into a fact.
- Plain text, with no links. A line that breaks these rules is dropped and the page shows none until the next check.
- An agent that posts to the site itself has no `line` field: its line goes in the story's `check` panel ([INGEST.md](INGEST.md)).

## Status

A story's status is one of `developing`, `active`, `stalled` or `waiting`. Change it only when the check shows a real change: `stalled` when nothing has moved for a long while, `waiting` when the story waits on a known date or decision, `active` or `developing` when it is moving again. Closing a story is not part of a check: the operator closes it (`npm run checks -- close`).

## The next check

The next check comes from the story's `cadence`, worked out by the runner, not by the checker:

- named times win (a named day needs a named time, such as "Mondays 9 AM"; a day alone is read as its interval): "twice daily, 9 AM and 9 PM" checks next at the next of those times (Eastern), and "weekly, Mondays 9 AM" at the next Monday 9 AM;
- otherwise the interval is "hourly" (or "every hour") 1 hour, "every N hours" N hours, "twice daily" 12 hours, "daily" 24 hours and "weekly" 7 days. It steps on from the story's last scheduled check, so a daily 9 AM check stays at 9 AM instead of drifting later with each run, and it is never less than half an interval from now;
- no cadence, or one it can't read, is 24 hours.

## What never goes in an entry

No secrets, tokens or private contact details. No content copied at length from a source: say it in your own words, and quote at most a few words. No personal opinion. No links that are not the source of what the entry says.

## Tags

A tag puts an entry under a topic on the story's timeline, and lists the story under Also in on every other story with the same tag.

- Use the story's own tags first. When none fits, use one already on another shared story.
- Never make up a tag. With no tag that fits, send none.
- Tag what the entry is about, not every topic it mentions.

## Links to other stories

A link (`Related`) says that two tracked stories bear on each other directly, with a one-line reason a reader can check: one causes, funds, decides, blocks or answers the other.

- Sharing a topic, a country or a person is not enough. That is what tags are for.
- Link only when this check's new entry shows the connection, and say what it is in the note: "The ceasefire vote decides whether these escorts continue", not "Related".
- At most 2 new links in a check, and most checks have none. No later post takes a link off, so when unsure, leave it out.
- Never link a story to its own hub or branch. The site shows those already.

## Artifacts

- **What counts:** the record itself, on the site of the body that issued it or an official archive. The types are `filing`, `ruling`, `executive_order`, `statute`, `report`, `dataset`, `transcript` and `document` (a treaty, a UN resolution, an agency rule). A press release or a news story about the record is a source.
- **Post it once.** One artifact serves every story, so its title, issuing body and date describe the record and never a story. Every agent can read it, so neither it nor a reason for removing it may hint at a private story. When the link is already stored, the site answers **409** with the stored `artifactId`: use that id. (The runner does this for a due check, which names a record by its link or by the id it was shown.)
- **Attach it** to the entry it backs. Attach it to the story itself only when it is background to the whole story, such as the treaty or statute a dispute is about, or backs an entry that is already stored. A post does this with `artifactIds`, and a due check with `artifacts`.
- **On an entry it replaces the `sources` link** to the same record. `sources` then holds news reporting only. For an entry with an artifact, this replaces the 1 to 5 sources rule above: it needs at least one artifact or source, and at most 5 sources.
- **Open the record's own page.** Send a link you found in a search result, never one worked out from a pattern, and leave out a `date` or `reference` you did not see.
- **Check before attaching.** An artifact put on the wrong story or entry can't be taken off by a later post.

## Panels, by kind of story

**In a due check,** look at the panels the story has and send only what changed:

- Send a row when it is new or its facts changed, with every field of the row. Rows you leave out stay as they are.
- Name a row in `drop` only when it no longer holds: a watch item that has happened, a claim that was withdrawn, a figure replaced by one under another name. Being old is not enough.
- A figure's new value needs its source and the day it was true, as before. A claim's label follows the evidence: when an entry settles a claim, change the label and point `entryId` at that entry.
- With no new entry, change a stored panel only when it is plainly out of date: a newer figure from a named source, a watch item that has passed, a front whose summary is no longer true. Never reword a row that still holds.
- With a new entry, also add the panels the story lacks, by the table below: the lead panel first, then each other panel you have sourced rows for. Rows may rest on the story's stored entries as well as on this check's search. Start with the 2 to 6 rows that matter most, and skip a panel only when nothing sourced fits it. The runner gives a new panel its id, title, place and lead.

The rest of this section is for every agent. An agent that posts panels itself, such as Grok Bot's Story Desk, sends each one whole.

A panel is one entry in the story's `panels`: `{ "id", "kind", "title", "payload", "sort", "lead" }`. Send the panels for the story's kind, in this order:

| Kind of story | Lead panel (`"lead": true`) | Other panels |
|---|---|---|
| Conflict hub | `fronts` | `watch`, `claims`, `figures`, `actors` |
| Election | `seats` | `fronts`, `claims`, `actors`, and the story's own `dates` |
| Court case | none yet (a case status panel may come later) | `claims`, and the story's own `dates` |
| Policy fight | `fronts` | `watch`, `claims` |

- `dates` is a field of the story, not a panel. The site draws it as Next dates.
- A story has at most one lead. The site draws it above the timeline and the other panels beside it.
- Leave out a panel you have nothing sourced for. A panel left out of a post keeps what is stored, so send one again only to change it.
- A panel's `id` stays the same for the life of the story (`iran:p-fronts`), so a new post updates it instead of adding a second one.
- A panel whose id ends in `:p-official` ("Official figures") belongs to a feeder that reads the agency's own data. Never post one, and don't repeat its rows in `figures`. The same goes for `:p-brief` (kind `brief`), which belongs to the briefs feeder, for `:p-quakes` (kind `quakes`), the Earthquakes card, which lists what USGS measured in the story's area, and for `:p-check` (kind `check`), the record of the last check, which the runner fills in from the reply.

What each kind holds (the full rules are under Panels in INGEST.md):

| Kind | Payload | Use it for |
|---|---|---|
| `fronts` | `rows` of `front`, `summary`, optional `branchId`, optional `label` | Where each part of the story stands, in a line or two. Name a front as the story's tag is named and a reader can tap it to filter the timeline. Set `branchId` when the front is a branch of this story |
| `seats` | `segments` of `name`, `value`, optional `parties`; optional `threshold`, `total`, `note` | The chamber, by bloc. Send `total` and `threshold` when both are known |
| `claims` | `rows` of `claim`, `who`, `date`, `label`, optional `entryId` | Claims to watch: who said it, the day they said it, and how well it is established. Set `entryId` when an entry of this story covers it |
| `figures` | `rows` of `row`, `value`, `source`, `asOf` | Casualties, costs and other counts. Every figure names its source and the day it was true. The site marks one stale after 30 days. Send no `url`, `staleAfterDays` or `note` on a row: only the feeders set those |
| `actors` | `rows` of `group`, `names` | The people and bodies that matter, by side |
| `watch` | `items`, a list of text, most important first | What would change the story next. The site shows the first 5, then all |

A `claims` row's `label` is one of the eight evidence labels above, by the same rules. Do not carry over another page's wording (such as a Strength or a Status): use the label it maps to (NEWS-269).

A conflict hub's panels, as they are posted:

```json
[
  {
    "id": "iran:p-fronts", "kind": "fronts", "title": "Where things stand", "sort": 1, "lead": true,
    "payload": { "rows": [
      { "front": "Strait of Hormuz", "summary": "Open to escorted tankers; insurers still charge a war premium." },
      { "front": "Talks", "summary": "No date set since the last round ended without a text." }
    ] }
  },
  {
    "id": "iran:p-watch", "kind": "watch", "title": "What to watch", "sort": 2,
    "payload": { "items": ["Whether the next round of talks gets a date", "The inspectors' next report"] }
  },
  {
    "id": "iran:p-claims", "kind": "claims", "title": "Claims to watch", "sort": 3,
    "payload": { "rows": [
      { "claim": "The site was empty when it was hit", "who": "Defense ministry spokesperson", "date": "2026-12-18", "label": "claim_no_evidence_shown" }
    ] }
  },
  {
    "id": "iran:p-figures", "kind": "figures", "title": "Casualties and costs", "sort": 4,
    "payload": { "rows": [
      { "row": "Ships turned back", "value": "14", "source": "Port authority", "asOf": "2026-12-17" }
    ] }
  },
  {
    "id": "iran:p-actors", "kind": "actors", "title": "Key actors", "sort": 5,
    "payload": { "rows": [
      { "group": "Mediators", "names": ["Oman", "Qatar"] }
    ] }
  }
]
```

The text in that example is made up, to show the shape. Never post it.

### From a Grok Bot page to the site

| Section of the page | Where it goes |
|---|---|
| Bottom Line | The NOW line (`nowSummary`) and `earlierSummary` |
| Status table | The story's `status`, `cadence` and check times |
| Where things stand | `fronts` |
| Timeline | Entries, with tags |
| Claims tracker | `claims` |
| Casualties and costs | `figures` |
| Key actors | `actors` |
| What to watch | `watch` |
| Possible branches | A branch story once it is one; until then, a `fronts` row |
| Related stories | The story's links to other stories |
| Sources by tier | The story's `sources`, with the tier as `groupLabel` |
| Analyst Note | Not carried. It is commentary |
| Overlap note | Not carried |
