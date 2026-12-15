# Decisions

Binding choices for Informed News. Newest first. When one of these changes, update this file in the same change as [ROADMAP.md](ROADMAP.md) and Jira. What the product does now, in plain language, is [PRODUCT_SPEC.md](PRODUCT_SPEC.md). Pipeline detail remains in [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84), [TRIAGE.md](TRIAGE.md), and [BRIEF.md](BRIEF.md). The target is [VISION.md](VISION.md).

## 2026-12-14 — The OSINT card from a runner job, on a fixed source list (NEWS-419)

**Decision:** The weekday OSINT card (`osint:<date>`) is written by a job on the Claude runner (`feeders/runner/osint.mjs`), as its own ingest agent ("OSINT feeder"), at about 6:10 AM ET, in place of News Desk Bot's card step. Phil decided the design on Mon Dec 14, 2026, and agreed the source list that evening (about 9:01 PM ET) ([feeders/osint.md](feeders/osint.md)):

- Claude with web search on a **fixed source list**: News Desk's current feeds plus Reuters and AP, 19 sites in five groups. The list is config, `feeders/osint/sources.json` (Phil's choice of place), not code. The search tool's `allowed_domains` holds the search to those sites, and the prompt names them.
- One or two sentences, about 120 to 150 characters, plus one Watch line starting lowercase. A reply that breaks those rules is asked again once, then not posted.
- It shares the runner's Claude call, daily spend cap and failure line.

**Why:** Phil wants the morning cards to run without Grok Bot.

**What it rules out:** Sources outside the list, a card with links, and a second card on the same day.

## 2026-12-14 — The BLUF card from a runner job (NEWS-418)

**Decision:** The daily BLUF card (`bluf:<date>`) is written by a job on the Claude runner (`feeders/runner/bluf.mjs`), as its own ingest agent ("BLUF feeder", the recommended choice of one agent per feeder), in place of informed-news Bot's routine. Phil decided the design on Mon Dec 14, 2026 ([feeders/bluf.md](feeders/bluf.md)):

- Cron every 10 minutes; the job acts from 6:30 to 7:59 AM ET, daily (the ticket said 7:39; Phil moved the end to 7:59 on Dec 14, about 9:01 PM ET, so the 7:30 fallback gets two more tries).
- It reads the day's Weather, OSINT and Market cards by id (`GET /api/ingest/morning/<id>`) and the stories with news in the last 24 hours. It waits for the expected cards (Weather daily, OSINT on weekdays, Market on NYSE trading days); from 7:30 it uses the latest card on file for any still missing.
- It posts once a day: 3 sentences or fewer, at most 320 characters (about 300), no links. A BLUF that breaks those rules is not posted.
- It shares the runner's Claude call, daily spend cap and failure line. The BLUF uses no web search.

The builder's choices, recorded in the PR: the NYSE holiday list lives in `feeders/lib/nyse.mjs` (2026 to 2028; a year not listed is an error, not a guess), for the Market feeder (NEWS-415) to use as well; the job reads both the feeders' `<card>:<date>` ids and the bots' `grok:morning:<card>:<date>` ids, with their `:c1` to `:c3` corrections (the newest unremoved wins), so it works before and after each card's cutover; a refused BLUF is retried on the next tick and alerted once a day; and the stories input is each story's latest entry, because no agent read lists a story's entries.

**Why:** Phil wants the morning cards to run without Grok Bot.

**What it rules out:** A BLUF with links or more than 3 sentences, a second BLUF on the same day, and the BLUF running outside the runner's spend cap.

## 2026-12-14 — Story tracking moves to the Claude runner (NEWS-417)

**Decision:** Tracked stories are checked by the Claude runner (`feeders/runner/`), an ingest agent of its own ("Claude runner"), run every 15 minutes by cron on the VPS, in place of Story Desk Bot. Phil decided the design on Mon Dec 14, 2026:

- **Pull.** Each run reads the runner's due list (`GET /api/ingest/due`, NEWS-378). With nothing due it makes no Claude call.
- **Claude with web search only**, with Phil's Anthropic key from the VPS feeders env file. For each due story it gives Claude the story's state (its read-back), its recent entries, and the house rules in [STORY_DESK.md](STORY_DESK.md).
- **The check.** The runner posts the story again with `lastCheckedAt` and the next `nextCheckAt` (worked out from the story's `cadence`), plus any new entries with sources and labels. With nothing new, the story post alone marks the check done. It reads the story back to check the post landed. New entry ids follow the story's existing id pattern.
- **Checked before posting.** Claude's reply is checked against the ingest rules (labels, lengths, links, no times in the future, at most 5 entries). A reply that breaks them is not posted.
- **Spend cap.** A daily cap on Claude spend, set by Phil in the env file and counted by ET day from each answer's usage. At the cap, due stories wait and one Telegram line says so.
- **Failure.** One Telegram line from the job, with no secret in it.
- **Handover** with `npm run checks -- reassign` (NEWS-411). Pilot: us-borders, then the other three. Story Desk Bot's site post for a story is switched off when that story is reassigned (clean cut).

The builder's rulings, recorded in the PR: the runner never closes a story (closing stays with the operator, `checks close`), and Claude may change a story's status only among developing, active, stalled and waiting. The runner's "recent entries" come from the agent read of a story's recent entries ([NEWS-420](https://informedcrew.atlassian.net/browse/NEWS-420), `GET /api/ingest/story/<id>/entries`), Story Desk's entries included; if the site can't give them, it falls back to the story's latest entry (from `GET /api/ingest/story`) plus the entries the runner has posted itself, kept in its state file. (Before NEWS-420 there was no such read and the fallback was all it had.)

**Why:** Phil wants story tracking to run without Grok Bot. The site already keeps each story's schedule (NEWS-378) and can hand a story to another agent (NEWS-411).

**What it rules out:** Story Desk Bot and the runner checking the same story, the runner closing stories, Claude spend without a daily cap, and Anthropic keys anywhere but the VPS env file.

## 2026-12-14 — CFP plain list from a VPS feeder, Breaking dropped (NEWS-416)

**Decision:** The CFP block's rows come from the CFP feeder (`feeders/cfp/`), an ingest agent of its own ("CFP feeder"), run every 15 minutes on the VPS. Phil decided the design on Mon Dec 14, 2026 ([feeders/cfp.md](feeders/cfp.md)):

- **Plain list first.** Each new item of the Citizen Free Press RSS feed becomes one `cfp_item` with its title, link, publish time (`roundupAt`) and `sourceName` "Citizen Free Press". No topic, no status and no footer. Topic tags and confirmed/working labels can come later if Phil wants them.
- **Stable ids** from the RSS guid (`cfp:<post number>`), so a re-post is `unchanged`, never a duplicate. A seen list in the feeder's state file skips what it has posted; a 200 `unchanged` counts as seen.
- **First run.** With no seen list yet, only the last 24 hours post and older items are marked seen, because the feed holds about 1,900 items back to 2021 (the builder's default, which Phil agreed to on Dec 14, about 6:27 PM ET).
- **Breaking is dropped** from this plan (Phil's default, Dec 14). Nothing posts Breaking items from the VPS.

**Why:** No recurring job posts CFP to the site today; the live rows are old test items. News Desk's CFP routine sends to Telegram only, and stays.

**What it rules out:** Topic or status labels on these rows for now, a CFP footer from the feeder, and Breaking items from the feeders.

## 2026-12-14 — The Market card from a VPS feeder (NEWS-415)

**Decision:** The Morning Market card (`market:<date>`) is posted by the Market feeder (`feeders/market/`), an ingest agent of its own ("Market feeder"), at about 6:45 AM ET on NYSE trading days, in place of Market Bot. Phil decided the design on Mon Dec 14, 2026; the card rules are Market Bot's, approved Dec 9 ([feeders/market.md](feeders/market.md)):

- Quotes are fetched directly over HTTP from Yahoo Finance's public chart endpoint, the source Market Bot's `yfinance` uses, with no dependency.
- NYSE trading days only; the holiday list lives in the repo (`feeders/lib/nyse.mjs`).
- The body, quote labels and notes follow Market Bot's rules. **Holdings notes:** none until Phil decides; the feeder sends only a market-wide note (the crypto ETFs).

The builder's choice, recorded in the PR: the premarket mover comes from a fixed list, `feeders/market/movers.json` (or `MARKET_MOVERS_FILE` on the VPS), which ships empty. Phil, Dec 14 (about 9:01 PM ET): leave it empty for now, with no holdings-based movers until he decides; the Bitcoin ETF and VIX fallback lines are fine.

**Why:** Phil wants the morning cards to run without Grok Bot.

**What it rules out:** Reading Market Bot's files, holdings notes before Phil decides, and posting on non-trading days.

## 2026-12-14 — Site feeds move off Grok Bot to feeders on the VPS (NEWS-414)

**Decision:** The site's own feeds stop depending on Grok Bot. Phil approved the move on Mon Dec 14, 2026, about 5:59 PM ET, and the clean cut at 6:01 PM ET:

- **Where.** `feeders/` at the repo root: plain scripts run by cron on the VPS host. The VPS checkout `/opt/informed-news` is pinned to a release tag, so the scripts ship with each release. Nothing goes into the app image, and the server does not change.
- **How.** Node 22, ES modules, standard library only, no new dependencies. A shared base (`feeders/lib/`) reads the env file, builds and checks the item, posts it through `POST /api/ingest`, reads the results as the bots do (201 posted; 200 already posted with the same content; 409 already posted with different content, left as is; 422 fixed once; 401 token; 5xx or network retried once), and keeps a small state file.
- **Secrets.** Only in the env file named by `FEEDERS_ENV_FILE` on the VPS (mode 600, root). Never in the repo, the output, the logs or the failure line.
- **One ingest agent per feeder.** Each feeder posts as its own agent (Weather feeder, …), separate from the bot it replaces.
- **Failure.** The job itself sends one Telegram line, with no secret in it.
- **Clean cut.** When a feeder goes live, the old bot's site post for that card is switched off at the same time. No parallel running. The bots' Telegram briefs stay. Cutover is ops after merge, on Phil's go, not part of any PR.
- **Order.** Weather and the base first, then Market, CFP and the Claude runner for story checks, then the BLUF and OSINT jobs on the runner ([ROADMAP.md](ROADMAP.md#feeds-off-grok-bot-2026-12-14)).

The Weather card's rules are Weather Bot's, approved by Phil on Dec 9, 2026, copied into [feeders/weather.md](feeders/weather.md).

**Why:** Phil wants the site's feeds to run without Grok Bot. Agents already have their own tokens (NEWS-263), the due read (NEWS-378) and the handover (NEWS-411), so a feeder is just another agent.

**What it rules out:** Feeders inside the app image or the server, new dependencies for them, secrets anywhere but the VPS env file, a feeder sharing a bot's agent token, and a bot and a feeder posting the same card at once.

## 2026-12-14 — Home's category chips leave out categories with no stories (NEWS-407)

**Decision:** Home's Developing chips show All and only the categories with at least one story, in stored order. A chosen chip stays while it is chosen, even at 0 after a reload, so the choice can be seen and undone. The Stories page keeps every category pill, zeros included: it is where categories are browsed. Phil chose this on Mon Dec 14, 2026, about 3:10 PM ET, over capping Home's strip at a top N with More, and over dimming the zero chips.

This supersedes "Category chips list every category, zeros included, in stored order" in the dashboard entry below, for Home only; the rest of that line stands.

**Why:** Since NEWS-406 seeds 24 categories, Home's strip showed 24 chips, mostly at 0, until stories are tagged.

**What it rules out:** A top-N cap or More link on Home, dimmed zero chips, and hiding zero pills on Stories.

## 2026-12-14 — The operator can hand a tracked story to another agent (NEWS-411)

**Decision:** The operator may move a tracked story from one agent to another with `npm run checks -- reassign <story id> --to <agent name> [--dry-run] [--reason "…"]` ([INGEST.md](INGEST.md#handing-a-story-to-another-agent)). Phil decided the design on Mon Dec 14, 2026, and the one open point (branches) that afternoon (about 3:10 PM ET):

- **What moves.** The story's creator agent (`created_by_agent_id`). The due read, soft removes and a private story's visibility follow it, as they already follow the creator. Who wrote the story, its nested rows and its entries, its next check, status and content are unchanged.
- **Branches.** A hub's branches that its old creator made move with it, in the same transaction. Any other branch (another agent's, a user's, one with no creator, a removed one) stays where it is and is printed as skipped. It never takes a story from an agent that did not hand it over.
- **Refused.** An unknown or removed story; an unknown or disabled agent; a story a user created or with no creator. The current creator prints "already owned".
- **Record.** Schema v9 adds `story_owner_changes`: one row per story moved, with the story, from and to agents, the time, and an optional reason.
- **CLI only.** No API route, so agents can't take stories from each other. The old agent may still re-post a shared story (any agent may); handing over stops its routine for that story.

This updates the 2026-12-13 due-checks entry: "Whose check it is" stays the creator agent, and its "What it rules out" no longer rules out the creator changing. Any agent other than its current creator checking a story is still ruled out.

**Why:** Phil is moving story tracking from Story Desk (Grok Bot) to a Claude agent. Without this, the only way was sharing a token, which merges two writers into one, and `agents claim` fills only empty writers.

**What it rules out:** Agents reassigning stories themselves, changing who wrote past rows, moving a branch away from an agent that did not create the hub, and an operator undo other than reassigning back.

## 2026-12-13 — Closed stories and the due-read index, schema v8 (NEWS-404, NEWS-402)

**Decision:** A finished story is closed: it leaves the daily views, stays findable, and loses nothing. Phil decided the ticket on Dec 13, 2026, and answered its schema and screen questions that night (about 11:00 PM ET; the drawing approved about 11:10 PM ET, https://claude.ai/artifact/7VCkYKbUdszE1XiCYfgH1Y):

- **Status.** `closed` joins the fixed story statuses. It does not replace `stalled` (quiet but may move); closed means over.
- **Who closes.** The creating agent, by posting the story with `status: closed`, and the operator with `npm run checks -- close <id> [--summary "…"]`. There is no reader button.
- **Final summary.** The NOW line (`now_summary`). A closed post needs a non-blank one and no `nextCheckAt`, or it is a 422. The operator's `close` uses `--summary`, or the story's NOW line, and is refused when there is neither.
- **Close date.** A `closed_at` column. The database sets it when a story becomes closed, keeps it while it stays closed, and clears it when a re-post reopens the story.
- **Schema v8.** The status CHECK gains `closed`; `stories_closed_complete` makes a closed story carry a final summary, no next check and a close date. NEWS-402's `stories_due_idx` goes in as written: its `next_check_at IS NOT NULL` already leaves out closed stories.
- **Where it shows.** Home leaves closed stories out (What's moving, Developing, Quiet, the trackers, the chips' counts), and so does the due read. Stories lists them only with "Include closed (N)" on, kept in the address as `?closed=1`; a closed row shows a grey Closed badge, "Closed <day>" where the time was, and FINAL before its summary. The status pills do not gain Closed. The story page shows a grey CLOSED status and a closed box ("Closed <date> · no more checks", then FINAL and the summary) in place of the NOW box. Search still finds closed stories.
- **Operator commands.** `checks now` refuses a closed story; `checks skip` changes nothing on one.
- Closing sends no Breaking item or Telegram ping. Closed stories never age off. Re-posting with an open status reopens a story everywhere.
- **Left as they are.** A hidden closed story stays in Home's hidden list, so it can still be unhidden. The header's update time and the Sources page still count a closed story's entries and citations. A reader can't close a story from the site (the my-stories routes refuse `closed`), and a private story the operator closed stays closed when its owner edits its details. Its owner may reopen it by choosing an open status: it is their story, and there is no operator reopen command.

**Why:** Story Desk already closes stories on its side, and the site's only exits were "no next check" (the story stays on every list) or a soft remove (hidden). Story Desk needs a clean end before it loads more than its pilot story.

**What it rules out:** Deleting or hiding a closed story's entries, a reader-facing close button, closing without a final summary, a closed story with a next check, a close date the writer chooses, and closed stories on Home or the due read.

## 2026-12-13 — Followed stories sort first (NEWS-405)

**Decision:** Following a story sorts it first. Phil decided it on Sun Dec 13, 2026, and chose on the same night (about 10:50 PM ET) to sort on the server and to record it here:

- **Where.** Home's Developing list and the Stories page (`GET /api/stories`). Followed stories come first, then the rest; each group keeps the order it had: latest entry first (no entry last), then title, then id.
- **Filters first.** The category, status and Only with news filters narrow the list and still never reorder it.
- **What stays the same.** The trackers line keeps plain recency, Quiet keeps its order (a followed quiet story stays in Quiet), search keeps newest first, and What's moving stays by time (a tie between stories falls back to title, then id). No alert, Telegram ping or badge changes. Hide is unchanged. A Story Desk story behaves like any other.
- **When it moves.** The list re-reads after a Follow or Unfollow succeeds, as it already did, so the story moves to the top (or back to its place) at once. There is no separate re-sort in the page.
- This settles the story half of the question NEWS-252 left open. What following a topic changes is as before.

**Why:** Follow only saved the choice and flipped the button, so readers saw nothing change.

**What it rules out:** Following changing the trackers line, Quiet, search, What's moving, alerts or badges; and filters reordering the list.

## 2026-12-13 — Seeded story categories and `npm run categories` (NEWS-406)

**Decision:** The site seeds its story categories, and the operator adds the rest from the command line. Phil chose on Sun Dec 13, 2026, about 11 PM ET:

- **The list.** World (`world`), then every topic in `mvp/server/config/topics-seed.json`, with the topic's id and name, in that file's order (`sort` from 0). The ticket's "the Brief's category list" does not exist: the Brief has one category (`world`), so World is kept and the topics supply the rest, with the same ids, so one name means one thing across the site.
- **When.** On start, after the dashboard schema applies (the ingest setup the server runs at start and before the first ingest call). It adds only missing rows: a row whose id is taken, or whose name is taken whatever its case, is skipped, and nothing is renamed, re-sorted or deleted. It needs no schema version bump.
- **The command.** `npm run categories --prefix mvp/server -- list | add <id> <name> [--sort N]`, like `npm run agents` and `npm run checks`. Without `--sort` a new category goes last. A taken id or name is refused.
- Ingest is unchanged: agents still can't create categories.

**Why:** Live's `categories` table was empty, so ingest refused every `categoryIds` (422 `missing`), the Story Desk pilot story could not be tagged, and the Stories page had no category pills. Seeding on start fixes a new instance without a manual step, and never overwriting keeps the operator in charge of names.

**What it rules out:** Agents creating categories, a reader-facing category editor, renaming or deleting from the command line, and a seed that overwrites the operator's changes.

## 2026-12-13 — Due checks for tracked stories (NEWS-378, NEWS-400)

**Decision:** The site keeps each tracked story's check schedule. Phil took every recommended answer on Sun Dec 13, 2026, about 4:57 PM ET ("Go with recommendations"):

- **Pull, not push.** An agent asks `GET /api/ingest/due` with its own token ([INGEST.md](INGEST.md#due-checks)). The server calls no agent: it would have to reach agents on the tailnet and keep a callback secret for each one.
- **Whose check it is.** A due story belongs to the agent that created it ([NEWS-263](https://informedcrew.atlassian.net/browse/NEWS-263)), shared or private. A story with no creator agent is due to no agent.
- **What marks a check done.** The agent re-posts the story with a new `lastCheckedAt` and a later `nextCheckAt`, or with none. A story post with no entries is "checked, nothing new". No new item kind is added.
- **Late, missed and retries.** A story is due at `nextCheckAt`, late an hour after it and missed a day after it. Nothing backs off or gives up: a missed story stays first on the due list.
- **What the admin sees.** One server log line per due read, and `npm run checks` ([NEWS-400](https://informedcrew.atlassian.net/browse/NEWS-400)): `list`, `now <story id>` (due at once) and `skip <story id>` (clears the next check). Neither changes who wrote the story. An admin page in the site is left for later, because it is an undrawn screen.
- **Cadence** stays free text, and the agent sets `nextCheckAt`. **No queue table:** the due list is a query on `stories.next_check_at`, and the schema stays at v7. `refreshScheduler.ts` ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)) stays Brief-only, since a pull needs no worker.
- It was built before Next order step 6 (Story Desk routines posting to ingest). The due read changes nothing until a routine calls it. This replaces the last clause of the 2026-12-10 entry's "What it rules out" (no server due-check before the bot routines post to ingest).

**Why:** The schedule moves to the server with the least new surface. No outbound calls, no new table and no new write path.

**What it rules out:** A webhook or per-agent callback URL, a lease or claim on a due story, any agent other than its creator checking a story (the operator can change the creator since 2026-12-14, [NEWS-411](https://informedcrew.atlassian.net/browse/NEWS-411)), the server parsing `cadence`, and a server-side worker for story checks, all until a later decision.

## 2026-12-11 — NEWS-382 and NEWS-362 run before NEWS-363 (NEWS-382)

**Decision:** The first item of Next order step 5, [NEWS-382](https://informedcrew.atlassian.net/browse/NEWS-382) with [NEWS-362](https://informedcrew.atlassian.net/browse/NEWS-362) folded in, is built before step 4, [NEWS-363](https://informedcrew.atlassian.net/browse/NEWS-363). The step numbers stay as they are.

**Why:** NEWS-363 reuses the shared `Skeleton.svelte` that NEWS-362 creates. Phil confirmed on Fri Dec 11, 2026, about 4:20 PM ET.

**What it rules out:** Building NEWS-363 before NEWS-362's component lands, or building a second skeleton component.

## 2026-12-11 — Round 4 dynamic Home drawings approved (NEWS-379)

**Decision:** Phil approved the Design artifact "informed-news Round 4 dynamic Home draft" ([artifact](https://claude.ai/artifact/54eyWLrt3m31KbNGToTTWD)) on Fri Dec 11, 2026, about 2:55 PM ET ([NEWS-379](https://informedcrew.atlassian.net/browse/NEWS-379)). This is step 3 of [Next order (2026-12-10)](ROADMAP.md#next-order-2026-12-10), now **Done**. His answers before drawing (about 2:50 PM ET) were all the recommended ones:

1. Feed-first layout: trackers line, a slim Morning strip (Market with 7-day sparklines), a "What's moving" feed in the wide column with Developing under it, and a right rail with the Topics heatmap, CFP and a folded Quiet. Phone order: trackers, feed, Morning, Developing, Topics, CFP, Quiet.
2. The feed holds Breaking items plus one row per story with news, from `/api/dashboard` as it is. No new read.
3. Live push (SSE) is on by default, with a Live / Reconnecting / Off / Paused chip in the header and the 5-minute re-check as the fallback. Pushed rows wait behind "N new". A push never clears a +N or moves a read place.
4. The Topics heatmap shades each topic by `shown` (2 days) and keeps "N shown · M filtered out" and "why shown".

Also in this entry:

- Cmd-K searches the stories, topics and cited outlets a reader can see, plus page and Morning links.
- Skeletons are static, with no shimmer, and are drawn from the final layout ([NEWS-362](https://informedcrew.atlassian.net/browse/NEWS-362), [NEWS-363](https://informedcrew.atlassian.net/browse/NEWS-363)).
- New reads: the Market series (its own ticket), `GET /api/stream` and `GET /api/search`. No schema change (still v7) and no ingest contract change.
- The open questions on the DataMap artboard take their recommended answers unless Phil says otherwise.
- The build tickets, filed Dec 11: [NEWS-380](https://informedcrew.atlassian.net/browse/NEWS-380) (Market quote series read), [NEWS-381](https://informedcrew.atlassian.net/browse/NEWS-381) (check the stream through Tailscale and the proxy on QA), [NEWS-382](https://informedcrew.atlassian.net/browse/NEWS-382) (feed-first panel layout, folds in NEWS-362), [NEWS-383](https://informedcrew.atlassian.net/browse/NEWS-383) (What's moving feed), [NEWS-384](https://informedcrew.atlassian.net/browse/NEWS-384) (live push, folds in NEWS-381), [NEWS-385](https://informedcrew.atlassian.net/browse/NEWS-385) (Market sparklines, needs NEWS-380), [NEWS-386](https://informedcrew.atlassian.net/browse/NEWS-386) (Topics heatmap), [NEWS-387](https://informedcrew.atlassian.net/browse/NEWS-387) (Cmd-K and `GET /api/search`). Proposed order: NEWS-382 (with NEWS-362), then NEWS-363 (step 4), then NEWS-383 and NEWS-384 (with NEWS-381), then NEWS-380, NEWS-385, then NEWS-386 and NEWS-387.

**Why:** Phil's approval of the drawings on Dec 11, 2026, about 2:55 PM ET, after the recommended answers at about 2:50 PM ET.

**What it rules out:** An AI-written line on Home, a schema change for Round 4, and starting a Round 4 build before its ticket is filed. Each build still starts only on Phil's go.

## 2026-12-10 — Next order after the UI-first order (NEWS-239)

**Decision:** The UI build sequence (2026-11-16), the UI-first order (2026-12-03), and the Morning detail pages (2026-12-09) are Done. [Next order (2026-12-10)](ROADMAP.md#next-order-2026-12-10) decides what is next. Each step starts on Phil's go. Phil's choices of Dec 10, 2026, about 4:42 PM ET:

1. OSINT Morning card body matches Market and BLUF text color ([NEWS-377](https://informedcrew.atlassian.net/browse/NEWS-377)). GitHub Issue, TDD. **Done** ([#402](https://github.com/philga7/informed-news/pull/402)).
2. Tab title, nav, and Sources range on Back ([NEWS-356](https://informedcrew.atlassian.net/browse/NEWS-356)). GitHub Issue, TDD.
3. Round 4 dynamic Home mockup round (design only, Claude draft approved by Phil), which also draws the skeleton loading states. Not filed. Claude draft.
4. Skeletons on Stories, Sources, All topics and topic pages ([NEWS-363](https://informedcrew.atlassian.net/browse/NEWS-363)). Session, SDD.
5. Round 4 build: panel layout first, with [NEWS-362](https://informedcrew.atlassian.net/browse/NEWS-362) (the Home and story-page skeletons) folded in, then the "what's moving" feed, live push (SSE), sparklines, heatmap and Cmd-K, each filed after step 3 is approved. Others not filed. Picked on Phil's go.
6. Story Desk routines post their updates to the site through POST /api/ingest. Outside this repo. Story Desk Bot.
7. Server-side due-check queue for tracked stories (nextCheckAt) ([NEWS-378](https://informedcrew.atlassian.net/browse/NEWS-378)). Session, SDD (needs a grill).
8. More data: [NEWS-354](https://informedcrew.atlassian.net/browse/NEWS-354) (Sources articles), then Phil decides whether to unpark the X and Telegram adapters ([NEWS-62](https://informedcrew.atlassian.net/browse/NEWS-62), [NEWS-63](https://informedcrew.atlassian.net/browse/NEWS-63)) or Signals and Map ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34), [NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)). Later.

Story tracking starts with the bot routines posting to ingest (step 6). The server due-check comes later (step 7). UI comes before opening more data. The Home skeleton waits for the panel layout so it isn't built twice. The "latest on file" label stays as specified (hidden on posts from today, [PRODUCT_SPEC.md](PRODUCT_SPEC.md)). [NEWS-220](https://informedcrew.atlassian.net/browse/NEWS-220) and [NEWS-222](https://informedcrew.atlassian.net/browse/NEWS-222) stay paused. [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) is absorbed, and [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) are superseded, as already recorded.

**Why:** Phil's go of Dec 10, 2026, about 4:42 PM ET, after the UI-first order and the Morning detail pages are Done.

**What it rules out:** Starting [NEWS-220](https://informedcrew.atlassian.net/browse/NEWS-220) or [NEWS-222](https://informedcrew.atlassian.net/browse/NEWS-222), building the Home skeleton before the panel layout, opening more data before the UI steps, and a server due-check before the bot routines post to ingest (replaced on 2026-12-13 by [the due-checks entry](#2026-12-13--due-checks-for-tracked-stories-news-378-news-400)).

## 2026-12-10 — The header clock draws only in the browser

**Decision:** The shell header draws no clock text on the server: the date line holds a blank placeholder, and the update times (and the run status time) wait for the page to mount. After mount they show in the viewer's own zone, tick on the minute and re-read on tab return, as before ([NEWS-372](https://informedcrew.atlassian.net/browse/NEWS-372), option a).

**Why:** The container runs in UTC, so the server-rendered date line showed a UTC time until the page loaded, then switched to the viewer's zone. Formatting in `America/New_York` on both sides (option b) or setting `TZ` on the container (option c) would show ET to every viewer, against the "your local time" rule.

**What it rules out:** A fixed zone for the header clock, and a `TZ` setting on the container to fix the flash. The cost is that the date line and times appear a moment after the first paint.

## 2026-12-09 — Morning detail pages as built (NEWS-368, NEWS-370)

**Decision:** Built as NEWS-368 from the Round 3 mockup and the [entry below](#2026-12-09--morning-detail-pages-the-sections-field-and-the-morning-read-route-news-367), with Phil's answers of Dec 9, 2026, about 9:30 PM ET (NEWS-368 comment 10563).

- **One template.** `/shell/morning/<card>/<date>` (signed in) has this frame:
  - ← Home and a breadcrumb.
  - A header with the card, the posted time in ET, the writer, the id and the section count; the title "<Card> · <day>".
  - Previous and next posted days ("not yet" when there is none), and pills for the same requested day on the other three cards.
  - An amber "As of" line on a fallback day.
  - "On the card", the card's own block, and the sections.
  - A side panel ("This post", with an "Original" link when the stored link is http(s)) and the 7-day strip.
- **The card's own block:**
  - **Weather:** every place and day (Now column, alerts amber, notes), and its written summary under "On the card".
  - **Market:** every quote, with S&P, Nasdaq and VIX marked "on card", and every note.
  - **BLUF:** the other three cards for the BLUF's own day (the shown day, so on an "as of" page they match the BLUF they built), each read through the same route (three more reads), and that day's Breaking from the read.
  - **OSINT:** no block; its desk briefs are its sections.
- **Sections** are plain text, a newline is a paragraph, and a source chip links only when its url starts `http://` or `https://`, the server's rule.
- **The day strip** is the 7 days ending at the requested date. Days with no post are dashed. The read gains one field for it, `recentDays` (Phil's answer); it is the only new server field in NEWS-368.
- **The Morning row.** Each card with a post ends with a quiet "Full page ›" link, and a click anywhere on the card opens the same page. A click on a link or control, a modified click, or one that ends a text selection does not. The link's date is the day the post's id names, so "latest on file: Tue" opens Tuesday. An id that names no day links to the post's New York date. The cards' content is unchanged.
- **Signed out** follows the current shell pages: "Sign in to see the Morning page", returning to the same address. It replaces the ticket's older "Log in on Topics" wording.
- **NEWS-370** (folded in): the read works out each post's day from its id in SQL and asks for the nearest days card by card, so a request reads a handful of rows however long the table grows. Impossible dates are dropped without a cast error. No schema change (Phil's answer); the schema is still v7.
- **The side-panel list of the same day's other cards** is dropped in favour of the pills, as the grill recommended.

**Why:** Phil's go of Dec 9 and the Round 3 mockup.

**What it rules out:** A server field beyond `recentDays`, a source link that is not http(s), a page that writes a read marker, and a card link that opens a day other than the one the card shows.

## 2026-12-09 — Morning detail pages, the sections field and the morning read route (NEWS-367)

**Decision:** Each Morning card gets a detail page, one per card per day, built as one template for the four cards from the Round 3 mockup (`news-225-mockup-round3-detail.pdf`). [NEWS-367](https://informedcrew.atlassian.net/browse/NEWS-367) (T1) adds the data and the read; [NEWS-368](https://informedcrew.atlassian.net/browse/NEWS-368) (T2) builds the page. Phil's six decisions, Dec 9, 2026, about 8:45 PM ET (NEWS-367 comment 10560), are the grill recommendations on NEWS-368 and the answers to NEWS-367's open items, all as proposed:

1. **The day of a post is the ET date in its id.** A morning id that ends `<card>:<YYYY-MM-DD>` (the post's own card, a real date), after any prefix ending in `:` and optionally followed by a correction suffix `:c<n>`, is reachable by date: `osint:2026-11-12`, Grok Bot's `grok:morning:osint:2026-11-12` and its correction `grok:morning:osint:2026-11-12:c1` all name Nov 12. Any other id is stored as before but is not reachable by date; that is not an error. When a card has two posts for one day, the latest `postedAt` is shown, so a correction replaces the original. Phil widened the ticket's `<card>:<YYYY-MM-DD>` to this the same evening, after the review found that Grok Bot's export brief and the seed fixture use the `grok:morning:` prefix.
2. **"Today" ends by the server clock in America/New_York.** A later date is not found.
3. **Removed posts are skipped**, as on the card. A day with no post shows the card's latest earlier post, marked "as of"; a date before the card's first post is not found.
4. **The writer's name is shown.** `writtenBy.name` is the agent's name, or the user's display name when a user wrote it, and `writtenBy` is `null` for a row with no recorded writer.
5. **BLUF's Breaking list is that ET day's Breaking, newest first**, under the dashboard's rules (private, hidden and removed) and never after now. The read returns it on BLUF only, since the dashboard's list holds just the last 24 hours.
6. **The page (T2):** keep the 7-day strip, keep the card-switch pills and drop the side-panel list, make the whole Morning card clickable with a quiet "Full page ›" line. Telegram links to the pages come later, on Phil's word. The tickets sit after the completed UI-first order in [ROADMAP.md](ROADMAP.md#morning-detail-pages-2026-12-09).

**The sections field.** Every card's `data` may carry `sections`: 1 to 8 of `{ heading, body, sources? }`, with `heading` 1 to 60 characters, `body` 1 to 1,500 characters of plain text (the one exception to the 500-character cap on `data` text), and `sources` 1 to 5 of `{ label, url? }`, `label` 1 to 80 characters and `url` at most 500 characters starting `http://` or `https://`. Unknown keys and an empty list are refused. A BLUF card still has no data of its own: its `data` is either absent or exactly `{ sections }`. The 32 KB cap on `data` stays. A post with no sections is stored and read back exactly as before.

**The read.** `GET /api/morning/<card>/<date>`, behind the user session, returns the shown post, its writer, `requestedDate`, `date`, `asOf`, the nearest earlier and later posted days of that card (`prevDate`, `nextDate`), and `sameDay`, each other card's own day for the requested date. It writes no read marker and no read place. The contract is in [INGEST.md](INGEST.md#the-morning-read-route).

**Why:** The Morning cards carry a one-line version; the desk briefs, the full forecast grid and every market quote had no place in the site. One template keeps the four pages alike, and one optional field lets each bot add detail without a new kind.

**What it rules out:** Editing or deleting a stored post from the page, cleanup of old days, search across days, HTML or markdown in a section, a source link that is not http(s), BLUF data other than sections, a date reached by `postedAt` instead of the id, an id with more after the date than a `:c<n>` suffix (such as a per-desk OSINT id), and Telegram link changes in this work.

## 2026-12-08 — Step 6 of the UI-first order: the phone layout (NEWS-344)

**Decision:** Built as NEWS-344, its Dec 3 decisions and the approved PhoneHome, PhoneStory, PhoneTopic, PhoneStories, PhoneSources and PhoneWrite artboards, with Phil's answers of Dec 8, 2026, about 3:45 PM ET (NEWS-344 comment 10557). The phone layout applies below 640px; designed at 390px and checked at 375px. Wider screens are unchanged except where noted.

- **Header, every page.** The name and Refresh share the first line, the four links the second, and the update times fold to one short line ("Updated <time> · next <time>") that opens to CFP, weather alerts and the date. No menu button.
- **Dashboard.** Trackers, Breaking, Developing, Morning, CFP, My topics, then Quiet. This order also holds in the one-column layout up to 960px. The trackers line, the category pills and every other pill row swipe sideways in their own strip; the page never does. A story row puts its status, "+N new" and time on one line, then the headline and NOW line at full width, then the rest.
- **Story page.** The rail sits under the timeline, each section folded until tapped. The filter chips swipe.
- **Topic pages and All topics.** My topics sits below the stories (as it already did under 960px); the topic pills swipe.
- **Sources.** Two even lines per row: the outlet and its group, then citations, stories and the last date.
- **Writing screens.** The optional entry fields fold under "More: what changed, tags, sources"; a correction opens them.
- **Tap targets.** Buttons, pills, fold rows and standalone links are at least 44px tall. Links inside running text keep their size.
- **Morning.** The heading drops "6–8 AM": the cards carry their own times, right in any zone. Under 360px the cards and weather table are tighter, so the four-day table fits its card at 320px.
- **Long words.** A long unbroken word in a story title, NOW line or Morning card wraps instead of widening the page, at every width. The header's hidden fetch text no longer sits past the right edge.

**Why:** Phil's step 6 go (Dec 8) and the phone drafts approved on Dec 3.

**What it rules out:** A menu button, a separate phone site, and sideways page scrolling.

## 2026-12-08 — The Weather +1 clears like CFP (NEWS-347)

**Decision:** Phil chose this on Dec 8, 2026, about 3:45 PM ET (NEWS-344 comment 10557). `PUT /api/weather/read-marker` (behind the session) takes `{ readUpTo }`, the Weather card's `postedAt`, and keeps the reader's weather place forward-only, as `PUT /api/cfp/read-marker` does. A body with no valid time is 400, a time after the latest unremoved weather card (or with no card) is 400, a sign-in with no account is 403, and no database is 503. With an account and Weather on the trackers line, the dashboard writes it under the CFP rule: the reader's own scroll carries the bottom of the Weather card past the top of the screen, or reaches the end of the page, or the page cannot scroll and 5 seconds pass. Loading the page, or the Weather pill's jump to the card, writes nothing. After a successful write Weather leaves the trackers line. A newer card brings it back (the [2026-11-26 rule](#2026-11-26--dashboard-home-who-sees-what-and-the-refresh-line-news-225) is unchanged).

**Why:** In the v0.69.1 QA walk the Weather pill jumped to the card and the +1 stayed, because nothing wrote the weather place.

**What it rules out:** Clearing Weather on a jump or a page load, and a read place later than the latest card.

## 2026-12-08 — Step 5 of the UI-first order: writing a private story (NEWS-343)

**Decision:** Built as NEWS-343, its Dec 3 decisions, the approved NewStory and YourStory artboards, and the scope Phil confirmed on Dec 8, 2026, about 10:40 AM ET:

- **Routes, behind the session, on the same store as ingest.** The site makes every id.
  - `POST /api/my-stories` creates a private hub.
  - `GET` and `PUT /api/my-stories/<id>` read and edit its title, status, summary and categories. The list sent is the whole list, so a category can be taken off.
  - `POST /api/my-stories/<id>/entries` adds an entry, or a correction with `corrects`. Entries use the ingest field rules and the [future-time rule](#2026-12-08--one-rule-for-times-after-now-news-343-news-352-news-324).
  - `POST /api/my-stories/<id>/entries/<entryId>/remove` and `POST /api/my-stories/<id>/remove` are soft removes with a reason, under the NEWS-265 rules.
  - There is no route that edits an entry.
- **Who writes.** The signed-in user is the story's owner, creator and writer (`owner_user_id`, `created_by_user_id`, `written_by_user_id`).
  - Only that user writes it here, and only stories they created in the site. A private story an agent created for them stays the agent's, and the route answers 403.
  - A sign-in with no account gets 403. So does the password-only sign-in, even when it resolves to the operator's account. Only a session made by an email sign-in carries the `emailSignIn` flag, so a session from before this change fails closed until the next email sign-in. `/api/me` says `passwordOnly: true` for any other signed-in session. Writing needs an email sign-in.
  - The admin can see another user's private story and gets 403 when changing it. Any other user, and a shared story, get 404.
  - A removed story refuses writes with 422.
  - Agents already cannot post, correct, remove or read back a story a user created (NEWS-263, NEWS-265).
- **Reads.** Rows gain `mine` (the viewer owns the private story) for Stories' **Mine**. The timeline read gains `writable` for the story page's **Write** link. Private stories stay 404 or absent for everyone but the owner and the admin on the dashboard, `/api/stories`, `/api/sources`, the timeline, the rail and the ingest read-back.
- **Screens.**
  - `/shell/stories/new` is the NewStory artboard. **New private story** is in the Stories heading line.
  - `/shell/story/<id>/write` is the YourStory artboard. Its timeline list is its own, with Correct and Remove on each entry. Remove asks for a reason on that row, and Remove story asks for one at the top.
  - The story page shows the correction lines on both entries.
  - Leaving with unsaved typing asks first. There are no drafts, and no dialog.

This supersedes one sentence in [2026-12-03 — Corrections and soft removes](#2026-12-03--corrections-and-soft-removes-news-265): "There is no user-session remove or correct route." There now is one, for the owner's own private story only. That entry stays as written.

**Why:** Phil's step 5 go (Dec 8) and the drafts approved on Dec 3. The password-only answer follows the Dec 3 rule that the password-only sign-in cannot write.

**What it rules out:**
- Editing an entry.
- Branches.
- Making a private story public.
- Writing a shared story, or another user's, in the site.
- A hard delete.
- Saved drafts.
- Panels, next dates, charts or related links in the form.

## 2026-12-08 — One rule for times after now (NEWS-343, NEWS-352, NEWS-324)

**Decision:** Phil chose this on Dec 8, 2026, about 10:40 AM ET. "Now" is the server's clock.

- **Writes refuse the future.** A new entry or Breaking item whose `occurredAt` is more than 2 minutes after now is refused with 422, from agent ingest and from the site's entry form (NEWS-343). A day-only entry is refused when its date is after the server's UTC date plus one day, since a reader's local today can be a day ahead of UTC. A stored item posted again unchanged is not refused. `occurredUntil`, CFP, Morning and story fields are not checked. [INGEST.md](INGEST.md#times) says so.
- **Reads leave the future out, and do not clamp it** (the NEWS-346 rule). "Stories updated", the Home and Stories rows' time and order (NEWS-352), Breaking (NEWS-324) and Sources count only what is at or before now. An item inside the 2 minutes shows once its time comes. A story whose only entries are ahead reads as a story with no entries. The story timeline listed every entry until step 6 (next line).
- **The story timeline too** (NEWS-344; Phil, Dec 8, 2026, about 3:45 PM ET, comment 10557). The timeline read, and the story rail's cited sources, leave out an entry dated after now until its time comes. It is never NEW, never in the +N and never the read place while it is ahead, so the story page clears as the rows count. Admins and the owner see the same, on the story page and the writing screen; after the owner saves an entry dated ahead, the writing screen says it shows once its time comes. A day-only entry is stored at 00:00 UTC of its date, so one for "today" saved from a zone ahead of UTC can wait some hours.

**Why:** A future time from a fast clock or a typed date showed as "just now" or put a story first (NEWS-352), or kept a Breaking item off the dashboard with nothing saying why (NEWS-324). Refusing at the door tells the sender. Reading strictly keeps NEWS-346's rule that no time shown is later than now.

**What it rules out:** A tolerance on reads, clamping a future time to now, and changing stored rows.

## 2026-12-07 — Live runs the exact QA-tested image (NEWS-358)

**Decision:** Live runs the exact image QA tested. Promotion is a retag, not a rebuild (Dec 7, 2026, Phil). Tag the image live is running as `informed-news:live-prev-vX.Y.Z` first, and stop if that tag already exists or live is already running the tested image. A second run must not move the rollback tag. The env backup for that release is `.env.bak-vX.Y.Z` and is left in place if it already exists. Then tag the tested QA image (`informed-news:qa-vX.Y.Z`, the id from the QA READY note) as `informed-news:live-vX.Y.Z` and as `informed-news:local`, the tag the live service runs. Record both image ids. If they differ, stop and do not start the new container. There is no `docker build` and no `docker compose up --build` on the live project. Rollback tags `informed-news:live-prev-vX.Y.Z` back to `informed-news:local` and starts with `--no-build --pull never`. The promotion and rollback blocks run in a subshell, so a stop returns to the root shell. `informed-news:qa-vX.Y.Z` is tagged only after the running QA container's image id matches the QA READY note. If the live `up` fails, `informed-news:local` is put back on `informed-news:live-prev-vX.Y.Z`. Back up `/opt/informed-news/.env` first. Never delete that file. Never remove `informed-news-data`. Env and data stay per environment. Only the image is shared. QA still builds `informed-news:qa` with `--build`. A QA build still must not retag `informed-news:local` (item 4 of the [2026-11-11 isolated QA instance entry](#2026-11-11--isolated-qa-instance-news-216) is unchanged). The app service keeps `build:` for that QA build and `image:` for the tag it runs. `pull_policy: never` so a live `up` uses the local tag and does not pull another image. The steps are in [RUNBOOK.md](RUNBOOK.md). Applying a promotion on the VPS waits for Phil's approval. This change does not SSH and does not edit the server env file.

**Why:** Phil (Dec 7, 2026): no testing on live. QA is where testing happens, and QA and live must run byte-identical builds so QA results count for live. For v0.74.0, QA ran image `c8fa7da67a1a` and live ran `175f4d1fe12b`, both from commit `9e576cd`. Same commit, different image.

**What it rules out:** Building a second image for live from the same commit, `docker compose up --build` on the live project, promoting when the image ids differ, deleting `/opt/informed-news/.env`, and removing `informed-news-data`. It does not change the QA first-start build, and it does not change current next.

## 2026-12-07 — Step 4 of the UI-first order: the Stories page as built (NEWS-341)

**Decision:** Built as NEWS-341 and the approved Stories artboard say:

- `GET /api/stories` (behind the session) returns every story the viewer may see, developing and quiet together, followed first and then most recently updated first (NEWS-405), with the hidden titles and the category counts. It shares the dashboard's story and category read, so the Stories pills and the dashboard's Developing chips always give the same counts. Hidden, removed and private stories follow the dashboard's rules.
- `/shell/stories` filters in the browser: a category, a status (no ended status), and "Only with news" (stories with new entries). The filters never reorder the list. `?category=<id>` chooses a category when the page opens. An unknown id chooses none.
- The rows are the dashboard's rows with two changes: a branch shows its own status, not "Branch", and a story read to its end says "nothing new". Follow, Hide, the "Hidden. Undo" line and the hidden foot are the dashboard's.
- The nav is Home, Stories, Topics and Sources (Sources from NEWS-342). The story page breadcrumb links Stories, and each category to Stories with that category chosen. This completes the NEWS-301 breadcrumb.
- The artboard's "New private story" button and "Mine" filter are step 5 (NEWS-343) and are not built here.

**Why:** Phil's step 4 go (2026-12-06) and the Stories draft approved on 2026-12-03.

**What it rules out:** Text search, an ended status, and a Stories list in a different order from the dashboard's.

## 2026-12-07 — Step 4 of the UI-first order: the Sources page as built (NEWS-342)

**Decision:** Built as NEWS-342 and the approved Sources artboard say:

- `GET /api/sources?range=30d|all` (behind the session; no range means `30d`, anything else is 400). A citation is a cited source on an unremoved entry of an unremoved story the viewer may see (shared, their own, or any story for the admin) and has not hidden. Removed items stay out for the admin too. `30d` counts entries from the last 30 days up to now; `all` has no lower bound. Neither counts an entry dated after now, as the NEWS-346 rule does for the header.
- The outlet is the citation's label, trimmed. The story rail uses the label as stored, so a label with stray spaces is one outlet here and two on the rail. Each outlet has its number of citations, its number of stories, and the time of its newest citation. Outlets are listed most cited first, then most recently cited, then by name.
- The group: `group_label` is stored on each story's source row, so one outlet can carry different groups in different stories. The row shows the group of its most recent citation that has one, as the ticket proposed; an outlet with none shows no group.
- The opened row lists one line per cited source in each story (a source row, or a link when the citation has no row), newest first, with its title, link, story and stored note.
- Sources joins the nav after Topics: Home, Stories, Topics, Sources.

**Why:** Phil's step 4 go (2026-12-06) and the Sources draft approved on 2026-12-03. The group answer was left for this plan to confirm.

**What it rules out:** Ratings or trust scores, blocking or editing outlets on this page, and counting a hidden story's citations.

## 2026-12-07 — "Stories updated" is never after now (NEWS-346)

**Decision:** The header's "Stories updated" (`updates.storiesAt` on `GET /api/dashboard` and `GET /api/dashboard/updates`) is the newest unremoved entry on a story the viewer may see whose `occurred_at` is at or before the server's now. Entries dated after now are left out, not clamped: when every visible entry is in the future, the part is null and the header leaves it out. The rule is in the shared read, so every shell page shows the same time. CFP, weather alerts and the next run are unchanged.

**Why:** In the v0.69.1 QA walk an entry posted with a time a few minutes ahead made the header say "Stories updated 1:44 PM" at 1:39 PM ET. A clamp would show the current minute, which is not any entry's time.

**What it rules out:** A header time later than now from a future-dated entry, and a "Stories updated" time that no entry has.

## 2026-12-06 — Step 3 of the UI-first order: My topics, topic follow and hide, topic pages (NEWS-312)

**Decision:** Built as NEWS-312 and the approved draft (Jira comment 10509) say, with Phil's answers of 2026-12-06 (about 2:15 PM ET) where [NEWS-348](#2026-12-06--the-shell-dashboard-opens-at-the-site-root-and-the-brief-keeps-its-own-link-news-348) had changed the ground since 2026-12-03:

- `/` stays as NEWS-348 built it: the dashboard, signed in and signed out, with no redirect. A signed-out reader reaches All topics from the header's Topics link. This replaces "`/` takes a signed-out visitor to All topics" in NEWS-312.
- All topics is `/shell/topics`, a topic page `/shell/topics/<topicId>`, and the topic editing page moves to `/shell/topics/edit`.
- `/brief`, `/latest` and `/latest/<category>` answer `307` to `/shell/topics`. A shared story link `/latest/<category>/<index>` is resolved in the browser: the topic page of the first Brief section that holds that story, with `?story=<articleId>` opening it, or All topics when no section does or the read fails.
- Counts: shown is the topic's Brief section (top and More). Filtered out is every dropped triage record whose candidate topics include the topic, triaged in the last `TRIAGE_WINDOW_HOURS` (48), the Brief's window. A drop with no candidate topic counts for no topic. They are `topics` on the public `GET /api/brief/overview`, one row per desired topic; its keywords are sent only to a signed-in reader.
- "Why shown" names the level, up to four keywords (signed in), and "nothing new since <weekday>" only when nothing is shown and the newest kept record for the topic is older than the window.
- Topic follow and hide use `user_follows` (no schema change): `GET /api/topic-states`, `PUT` and `DELETE /api/topics/:id/follow-state`, behind the session; only desired topics; a session with no account gets 403. Follow lists the topic first and marks it Following. Hide leaves the topic out of My topics, All topics and the pills for that user; its page still opens, marked Hidden. Neither filters stories nor changes fetching.
- Login hints that said "Log in on Topics" now link to `/shell/topics/edit`, which keeps the password form. Signed-out topic pages link to `/shell/sign-in?next=<page>` (the NEWS-301 helper).

**Why:** Phil's step 3 go and his answers to the conflict between NEWS-312 (2026-12-03) and NEWS-348 (2026-12-06).

**Supersedes:** In the NEWS-348 entry, "moving `/latest/…`" and "removing the Brief" under "What it rules out": the Brief now lives on All topics and topic pages, and the old addresses redirect. In the [2026-12-03 approval entry](#2026-12-03--ui-first-screens-approved-and-step-details-settled-news-340), "`/` goes to `/shell` for a signed-in reader and to an All topics page when signed out".

**What it rules out:** A server redirect for `/latest/<category>/<index>` (it needs the reader's Brief), a topic whose id is `edit`, follow or hide changing what is fetched, and a filtered-out count for drops that matched no topic.

## 2026-12-06 — The shell dashboard opens at the site root and the Brief keeps its own link (NEWS-348)

**Decision:** Opening `/` shows the shell dashboard, signed in and signed out. The address stays `/`: that page is served there, and it is not a redirect to `/shell`. `/shell` still shows the same dashboard. The older Brief moves to `/brief` and still works there. **View latest stories** goes to `/brief`. Shared story links stay at `/latest/…`. `/shell/topics`, `/shell/filtered`, `/shell/sign-in`, and `/shell/story/…` are unchanged. Topics and Filtered out **Back to Brief** point at `/brief`. A morning message still points at a story entry (`/shell/story/…`), not at the Brief.

This reverses the 2026-12-01 choice that the Brief stays at `/` ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313), [ROADMAP](ROADMAP.md) row 14). It does not build topic pages ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)).

**Why:** The shell is the product, and none of the UI-first steps had moved `/`, so the served home was still the older Brief. The dashboard is one page the root can render, so serving it at `/` keeps the address without a second copy of its routes.

**Supersedes:** "it stays at `/`" in the [2026-12-01 NEWS-313 entry](#2026-12-01--kite-removed-fallback-stays-feedback-and-transparency-pages-dropped-news-313). `/latest/…` is unchanged. Per-topic pages stay the [2026-12-03 reversal](#2026-12-03--the-complete-ui-comes-first-news-340).

**What it rules out:** A redirect of `/` to `/shell`, moving `/latest/…` or the `/shell/…` pages, and removing the Brief. Superseded for `/latest/…` and the Brief by [NEWS-312](#2026-12-06--step-3-of-the-ui-first-order-my-topics-topic-follow-and-hide-topic-pages-news-312): the old addresses redirect to All topics and topic pages.

## 2026-12-05 — Step 2 of the UI-first order: the story page as built (NEWS-301)

**Decision:** The story page follows page 2 of the Round 2 mockup, with Phil's choices of 2026-12-03 as written in each ticket:

- A Telegram link is `/shell/story/<storyId>?entry=<entryId>&from=telegram`. Only exactly one `from=telegram`, on a link whose entry is a live entry on that story, shows the "Opened from Telegram · jumped to the entry it was about" banner (no ping time) and the "From Telegram" badge. Dismiss hides the banner only; the badge and highlight stay for the visit, and `from=telegram` is dropped from the address with a history replace, so a reload shows no banner. The one-line morning message's link carries `&from=telegram` (built and required by `storyEntryLink.ts`), and `parseStoryEntryLink` allows it as the only other key. This extends [the NEWS-229 link](#2026-12-03--telegram-deep-link-and-the-one-line-morning-message-news-229); News Desk Bot switches in NEWS-332 (NEWS-301).
- A signed-out story page links to `/shell/sign-in?next=<path and query>`. The sign-in page follows `next` only when it is a path on this site (one leading `/`, no backslash or control character, the same origin, not the sign-in page); anything else goes to `/shell`. The helper is `lib/shell/signInReturn.ts`, for any page to reuse (NEWS-301).
- Breadcrumb: "← Home" is a link; "Stories" becomes a link by itself when NEWS-341 adds `/shell/stories` to the nav; category names stay plain text until the Stories page can filter by them. The status sits in a coloured box on one line with the marks and the facts; NOW is boxed. The title, hub line, facts, breadcrumb and banner wrap with `overflow-wrap: anywhere` (NEWS-301).
- On a long page opened with `?entry=`, the +N clears once both the newest and the oldest new entry have been on screen and the reader has scrolled at least once. Opening the page or the jump alone never clears, first visits included. A page that cannot scroll keeps the five-second rule. The cleared line reads "✓ Caught up. The +N is cleared." everywhere (NEWS-300).
- The facts line says "1 entry" for one (NEWS-309).
- Timeline filters: when the last "show more" removes the footer, focus moves to the first newly shown entry; "No entries match." is in a persistent status region; one "Official" chip matches the two official labels or a tag whose slug or chip name is "official", which gets no chip of its own; with a chip on, "show more" loads until at least one more matching entry appears or none is left, and the footer counts matching entries (NEWS-326).
- A seats panel may carry an optional `total`, at least the segments' sum and the threshold (else 422). With it the bar stands for the total and the mark is at `threshold / total`; without it, as before. No schema change: the total lives in the panel's JSON. The entries chart switches to weekly bars (Monday first) when the first and last entry days are more than 60 days apart, and monthly bars past 365 days, with its title and axis to match (NEWS-330).

**Why:** Phil's UI-first order and the decisions written into NEWS-300, NEWS-301, NEWS-326 and NEWS-330 on 2026-12-03.

**Supersedes:** In the [2026-12-03 NEWS-229 entry](#2026-12-03--telegram-deep-link-and-the-one-line-morning-message-news-229), "There is no other query" for the morning link: it now ends in `&from=telegram`. The 2026-11-29 rule that a chip's footer counts loaded entries. The "cleared when you scrolled past the new entries" wording.

**What it rules out:** A ping time in the banner, a banner for a missing or removed entry, following a sign-in return address off the site, clearing on the open or the jump alone, and a second Official chip.

## 2026-12-04 — Step 1 of the UI-first order: the dashboard as built (NEWS-340)

**Decision:** The dashboard follows the Round 2 mockup, with Phil's choices of 2026-12-03 as written in each ticket:

- The header is one shared component on every shell page: name, nav, a status dot (green after a successful run, red after a failed one, amber while running), the update times, Refresh and the date line. The times are the newest unremoved entry on a story the viewer may see, the newest unremoved CFP item, the latest weather card's `alertsAt`, and the overview's next run, in the viewer's local time; a part with no value is left out. The server sends the first three as `updates` on `/api/dashboard` and on `GET /api/dashboard/updates` for the other pages (NEWS-340).
- The nav is one list; Stories and Sources are added when those pages ship (NEWS-341, NEWS-342).
- "N trackers have news" counts stories with new entries, CFP when its +N is above 0, and Weather; story pills open the story, CFP and Weather pills jump to their blocks. "Only trackers with news" narrows Developing only, starts off, is remembered in that browser, says "No developing stories have news" when nothing matches, and is hidden for the password-only sign-in (NEWS-340).
- Quiet is its own box with no category chips; the chips filter Developing only. A quiet row shows "status · time" as drawn (NEWS-340).
- The mockup's lines that explain behaviour are kept; its design notes ("new" tags, "Example data", "drafted for this mock", the Telegram morning note) are left out (NEWS-340).
- CFP `newCount` leaves removed rows out for everyone, and the shell shows it as sent (NEWS-336).
- A reader of a branch whose hub is removed gets the hub's title with `hubLink: false` on the dashboard row and the timeline read, and sees "part of <hub>" as plain text; readers get no removal date or reason (the timeline's `hubRemoved` is the operator's only). The operator is unchanged (NEWS-337).
- The operator sees the server's removal line above a removed dashboard row, story, entry and Breaking item; the hidden list, tracker pills and related links are not marked (NEWS-338).
- The Morning cards use four columns with a wider Weather card above 72rem, two columns from 44rem, and one below. A place name's row header is at least as wide as its longest word, up to 14 characters (NEWS-327).

**Why:** Phil's UI-first order (2026-12-03) and the details in the step 1 tickets.

**Supersedes:** "Tracker chips are not links" and "CFP is not in the line. The chips are not links." in the earlier dashboard entries, and the 2026-12-03 soft-remove rule that a reader gets no hub name on a branch of a removed hub.

**What it rules out:** Tracker pills that are not links, and a removed hub's branch losing its "part of" line for readers.

## 2026-12-03 — UI-first screens approved and step details settled (NEWS-340)

**Decision:** Phil approved Claude's drafts of the screens the mockup does not draw (topic page, All topics, Stories, Sources, private story writing, phone layouts) and settled the details of all six steps of the [UI-first order](ROADMAP.md#ui-first-order-2026-12-03). Each ticket's text holds its details. Choices that change what was written earlier:

- `/` goes to `/shell` for a signed-in reader and to an All topics page when signed out; `/latest/…` redirects, and signed-out access stays (NEWS-312).
- Stories lists all tracked stories with category and status filters; Sources lists cited outlets with counts and no ratings (NEWS-341, NEWS-342).
- Account holders write private stories on the Stories pages; they cannot be made public (NEWS-343).
- Phone screens are designed at 390px and checked at 375px, with tap targets of at least 44px (NEWS-344, NEWS-315).

**Why:** The details are settled before building, so each step starts from its ticket.

**What it rules out:** Starting a step without Phil's go.

## 2026-12-03 — The complete UI comes first (NEWS-340)

**Decision:** Phil decided the complete UI is built before other work, in the [UI-first order](ROADMAP.md#ui-first-order-2026-12-03). A smaller ticket runs early only when it is done with a larger step. The dashboard follows the Round 2 mockup's layout closely. Claude drafts the screens the mockup does not draw, and Phil approves them before any build. Feedback, Transparency and About are not part of "UI complete"; those links are expected to come back later.

Choices made with it, recorded here and built in the named tickets:

- The trackers line shows a CFP count, as the mockup does (NEWS-340). This reverses the earlier "CFP stays off the trackers line".
- "Only trackers with news" narrows Developing to stories with new entries (NEWS-340).
- A Telegram link is the entry link plus `from=telegram`; only that shows the "Opened from Telegram" banner and badge (NEWS-301). This extends the NEWS-229 link.
- Topic pages are built in full, moving the topic Brief off `/` (NEWS-312). This reverses the 2026-12-01 choice of no per-topic pages (ROADMAP row 14).
- CFP `newCount` leaves removed rows out (NEWS-336).
- A Follow or Hide failure shows under the row's buttons and an Unhide failure under the hidden item (NEWS-292). Hiding leaves a "Hidden. Undo" line where the row was until the next action or a reload (NEWS-310).
- A reader sees a removed hub's name on its branches as plain text with no link, date or reason (NEWS-337). A removed hub's title therefore still shows there.
- The operator sees the removal line above the original on removed stories, entries and Breaking items (NEWS-338).

**Why:** The shipped screens differ from the mockup in places no ticket covered.

**What it rules out:** Starting smaller or data tickets on their own ahead of these steps, and building an undrawn screen without an approved draft.

## 2026-12-03 — No new pointers at a removed story, and no follow state on it (NEWS-335)

**Decision:** Ingest refuses a new branch of a removed hub (**422** `hubId <id> is removed`) and a new story link to a removed story (**422** `link to <id> is removed`) from a caller who can see that story. "New" means the branch, or the from-and-to link, is not already stored; earlier ones may be re-posted and a link's note changed. A removed private story answers a caller who cannot see it as a live private story does. For everyone but the operator, follow, hide, clearing either, and the story read marker on a removed story are **404** `Story not found`. The operator is unchanged. No schema change.

**Why:** Closes two gaps left by NEWS-265. Refusing old branches and links would break a creator's ordinary re-post.

**What it rules out:** Deleting stored branches, links, follow rows or read markers.

## 2026-12-03 — The shell draws removal stubs (NEWS-334)

**Decision:** The shell shows the server's removal text as it is sent. A removal line is not an entry or a CFP item: it is never NEW, and it is not in a story's entry count, chip counts, footer count, Entries per day, What changed, the CFP +N, or any read-up-to time the page sends. A page of entries is ten entries, and removal lines between them come along; the collapsed CFP list likewise shows ten items, not ten rows. On a story it shows under All and is left out under other chips and "New only". An `?entry=` link to a removed entry opens on its line. The server's CFP `newCount` still counts removed items, so the page subtracts the removal lines among the newest `newCount` rows.

This supersedes the shell sentences in the entry below: the shell now draws these stubs.

**Why:** A removal line has no time and no content to read. Counting it as new would leave a mark that cannot be cleared, and the Developing list already leaves removed entries out of its counts.

**What it rules out:** A server change in this ticket, a removal mark on the operator's originals, and a removed-hub line on a branch page. [VISION.md](VISION.md) is unchanged.

## 2026-12-03 — Corrections and soft removes (NEWS-265)

**Decision:** Phil answered these on Dec 3, 2026. The agent route and the read-back are in [INGEST.md](INGEST.md#corrections-and-soft-removes). Dashboard schema version is 7. Hard deletes, and a `users delete` command, moved to [NEWS-331](https://informedcrew.atlassian.net/browse/NEWS-331).

1. **Route.** `POST /api/ingest/<kind>/<id>/remove` with `{ "reason": "<text>" }` and a Bearer agent token. Kinds: `story`, `entry`, `breaking`, `cfp_item`, `cfp_day_note`, `morning`. The reason is required, non-empty after trimming, and at most 500 characters; otherwise **422**. **200** is `{ kind, id, outcome: "removed" }`. Removing again returns **200** `unchanged` and keeps the first reason. Another agent's item is **403**. A missing id is **404**, the same body as a private miss: `{ "error": "no <kind> with this id" }`. An unclaimed visible story is **403** `only the story's creator can remove it`. A fixed item the caller can see but did not write first is **403** `only the item's first writer can remove it`. There is no undelete route. A new entry or Breaking item that points at a removed story the caller can see is **422** `storyId <id> is removed`. A caller who cannot see that story still gets `storyId <id> does not exist`. A creator's re-post may update stored fields and does not clear the removal. There is no user-session remove or correct route. The store functions take a `Writer`.
2. **What a soft remove shows.** A soft remove does not rewrite entries, Breaking rows, or `story_links`, and it does not change stored content. Readers lose the story from Developing, Quiet, and Hidden, and from the related-story rail, with no hint. The timeline and the rail for a reader are `{ removed: true, text }`, where `text` is `Removed on YYYY-MM-DD: <reason>` and the date is `removed_at` in America/New_York. Breaking items that point at the story, or that are themselves removed, are left out of the reader Breaking block. A branch is not removed. On the branch timeline a reader gets `hubTitle: null` and `hubRemoved: { text }`; the admin (the `OPERATOR_EMAIL` account) keeps the hub title and the same `hubRemoved`. Since 2026-12-04 a reader gets the hub title with `hubLink: false` and no `hubRemoved` instead (NEWS-337). The admin still sees the original story, entries, those Breaking items, and rail links, marked removed. One removed entry does not drop the story. A reader sees `{ id, removed: true, text }` in that slot. A removed CFP item is `{ id, removed: true, text }` in the server list. Morning shows the latest unremoved card of that kind. A removed CFP footer is skipped.
3. **List and direct reads.** `GET /api/ingest/story` includes the caller's removed stories, shared and that agent's own private, with `removed: true` or `removed: false`. `latestEntry` skips removed entries. A read-back adds `removedAt`, `removedReason`, and `removedBy` in the [NEWS-275](https://informedcrew.atlassian.net/browse/NEWS-275) writer shape. Dashboard lists omit removed stories except for the admin, who sees the original with `removed: { text }`. A direct story read is the stub for a non-admin and the original for the admin. There is no story-search read.
4. **Corrections.** `corrects` is optional on a new entry and names an entry of the same story. **422** for self (`corrects <id> is this entry`), a correction target (`is a correction`), an already-corrected target (`is already corrected`), another visible story (`belongs to another story`), and a missing or invisible entry (`corrects <id> does not exist`). The original stays unchanged. Reads carry `correctedBy`. One live correction. A second fix is a soft remove of the first correction, then a new one. Re-posting an entry that has no `corrects`, without the field, stays `unchanged`.
5. **Schema.** Schema version is 7. Soft-remove columns are on stories, entries, Breaking, CFP items, CFP footers, and Morning items. `corrects` is on `story_entries`. The migration applies on a v6 database. The ingest path stays version 1.

A JSON `null` body is **400** from the shared ingest parser, not **422**. An entry whose first writer can no longer see its story cannot be removed by anyone. The shell does not draw these stubs. A removed story's page and a removed CFP row are not yet shown as the one-line stub.

This supersedes three sentences in [2026-11-24 — Agent contract, user API, deletes, moving stories, and hosting](#2026-11-24--agent-contract-user-api-deletes-moving-stories-and-hosting-news-262). That entry stays as written. "Agent corrections and soft removes (follow-up, row 5c)" is built here. "and its link shows that stub" is the server's answer; the shell does not draw it. "Hard deletes are admin-only (follow-up, row 5c)" is no longer this ticket: that work is NEWS-331, and the reasons in that entry stay.

**Why:** A correction is a new entry, and a removal stays on the record with the first reason. The stored text is not rewritten. Hard deletes, where keeping the data is itself the harm, are [NEWS-331](https://informedcrew.atlassian.net/browse/NEWS-331).

**What it rules out:** An undelete route; a user-session remove or correct route; a hard delete or a `users delete` command in this change; a story-search read; a soft remove that rewrites entries, Breaking rows, or `story_links`, or that changes stored content; clearing a removal when the creator re-posts; a second live correction; removing an entry whose first writer can no longer see its story; treating a JSON `null` body as **422**; and a shell that draws "Removed on …". [VISION.md](VISION.md) is unchanged.

## 2026-12-03 — Telegram deep link and the one-line morning message (NEWS-229)

**Decision:** The ticket left the line length and the link shape open. Recommended, adopted here (Phil can override in review).

- The deep link stays the story page the site already serves: `/shell/story/<storyId>?entry=<entryId>`. Both ids are the stored caller ids (1 to 200 letters, digits, `.`, `_`, `:` or `-`). There is no short code. In the link a colon is written `%3A`. A story id made only of dots is not a link, because a URL drops `.` and `..`.
- Opening that link highlights the entry. Another query key or a fragment does not drop the highlight. An id that is well formed but not on the story opens at the top with no error, as before. A blank entry, a value that is not an id, or more than one `entry` is not an entry link: the page opens at the top with no error and does not treat the address as `?entry=`.
- A morning message is two lines and nothing else, split by one line feed. The first line is 1 to 200, counted as JavaScript string length (UTF-16 code units), the same count as a headline, already trimmed, with no control characters. The second line is one absolute `http` or `https` story-entry link on the site origin, in the encoded form above, with no other query and no fragment. A link that only opens the home screen is rejected. The site helper that builds and checks this lives in `apps/web/src/lib/dashboard/storyEntryLink.ts`. The wording is in [INGEST.md](INGEST.md#one-line-morning-message).

**Why:** The page already honors `?entry=`, so a second address would drift. An extra parameter on the page, such as one a share sheet adds, should not hide the entry. The morning line stays exact so two bots produce one string. Two hundred is the headline cap, counted the same way, which keeps the line to one glance. The link has to be absolute to be tappable in Telegram, and it has to name the entry or the reader lands at the top.

**What it rules out:** A new path, a short id, a morning line longer than 200 characters, a morning link to the home screen alone, and any change here to News Desk Bot, `.github/workflows`, or how often stories are tracked. The Breaking block's note about Telegram pings stays out.

## 2026-12-03 — Leftover Kite script and server file names (NEWS-313 follow-up)

**Decision:** The root scripts `test:kite` and `test:e2e:kite` are `test:repo` and `test:e2e`. CI's provenance step runs `npm run test:repo`, and Playwright stays local on `npm run test:e2e`. The server modules `kiteBriefAdapter` and `kiteBriefRoutes` are `briefAdapter` and `briefRoutes`. Exported names such as `createKiteBriefRouter` and `topicBriefToKiteStories` stay. Entries already in this file stay as written.

**Why:** [NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313) removed `apps/kite`. These were the leftover names in the commands and the server modules.

**What it rules out:** Editing older entries in this file, renaming the exported types and functions in this change, and any change to what a reader can do. [VISION.md](VISION.md) is unchanged. [PRODUCT_SPEC.md](PRODUCT_SPEC.md) is unchanged.

## 2026-12-03 — Story page right rail (NEWS-281)

**Decision:** Phil answered these on 2026-12-03 at 10:46 AM ET. The Round 2 mockup controls the look. There is no phone mockup.

- A new sibling read carries the rail. The timeline read stays unchanged: no panels, dates, story sources, or links. No schema change and no new dependency. Charts are plain CSS.
- Seats: the story's seats panels (`story_panels`, kind `seats`). A segment bar, a threshold marker, and the note. Several seats panels each show with their own title. No seats panel: the panel is hidden.
- Next dates: `story_dates` from today on (today in America/New_York), soonest first, at most 5, dates only. A range reads "Dec 9-11". A row whose end (or start, when it has no end) is still today or later is kept. Past dates are not shown. None: the panel is hidden.
- Entries per day: computed from all of the story's entries, bucketed by the day the entry row shows, from the first entry day to the latest. It ignores filters, New only, and paging. No entries: the panel is hidden.
- Sources: counts are the entry citations, grouped by the cited story source's group label, with a count per outlet, linking out, kept separate from the per-entry citation chips. The one-line note is the story's sources note. None: the panel is hidden.
- Related stories: outgoing links only, the target story's title and the one-line note. None: the panel is hidden.
- Private and hidden: the server filters before sending. A private story shows only to its owner and the admin. A story this reader hid is left out. Nothing in the response hints that a filtered story exists (no counts, no ids). This applies to related stories and to anything else in the new read that names another story. Signed-out readers keep today's behavior (sign-in only).
- Empty panels are hidden. When every panel is empty the page stays one column. Below about 640px the rail sits under the timeline, in the same order.

**Why:** The timeline read stays the read the page already uses, and the rail is the rest of the story page from the mockup.

**What it rules out:** Putting rail fields on the timeline payload, a schema change, a chart library, and showing a private or hidden story in the rail.

## 2026-12-03 — An ingest read-back includes the agent's name (NEWS-275)

**Decision:** A read-back of an agent-written item shows `"writtenBy": { "agent": "<id>", "name": "<name>" }`. A story's `createdBy` uses that same shape. A user stays `{ "user": "<id>" }`. An unclaimed row stays `null`. The name is the agent's stored name, and it still appears when the agent is disabled. The names for one read are loaded in one query. There is no schema change. The contract stays version 1. How a caller sees it is in [INGEST.md](INGEST.md#who-wrote-what).

This supersedes one sentence in [2026-11-26 — One token per agent, and who wrote each row](#2026-11-26--one-token-per-agent-and-who-wrote-each-row-news-263): an agent writer was `{ "agent": "<id>" }`. That entry stays as the record of what was written then. The rest of it stands.

**Why:** A read-back that carries only the id makes the caller look the agent up to see who wrote the row.

**What it rules out:** A display name for a user writer, a schema change, and a name query per nested row.

## 2026-12-02 — A first visit with no stored read place shows the whole story (NEWS-300)

**Decision:** With no stored read place, the story page's first visit shows the whole story with no paging. Kept as is. Noted on NEWS-300.

**Why:** The page already treats every entry as new until a place is stored, so the first visit has nothing older to page.

**What it rules out:** Adding a page break on that first visit. NEWS-300 stays the follow-up for a long story opened with `?entry=`.

## 2026-12-02 — Story timeline filters and clearing: the details (NEWS-280)

**Decision:** Within the 2026-11-29 story page entry:
- A list change (chip, New only, footer) that leaves a page which can scroll cancels a running five-second timer. One that leaves a short page with every new entry shown and in view starts it.
- A finger or pointer that moves a little while pressing a control is not a scroll. A real swipe still is. A gesture held across a list change is dropped.
- The `?entry=` jump happens once, not again after a filter change.
- The divider is drawn only between a shown new entry and a shown read entry. When every shown entry is new it is left out, even with a stored read place.

**Why:** Nothing should be marked read because the reader pressed a control, and a divider with nothing under it marks nothing.

**What it rules out:** Clearing from a control press alone, and re-jumping to the linked entry after the reader filters.

## 2026-12-02 — Breaking items on the dashboard (NEWS-322)

**Decision:** `GET /api/dashboard` returns `breaking`, an array (`[]` when empty) of `{ id, occurredAt, headline, label, sourceName, via, url, storyId, entryId, private }`.
- **Which items.** `occurredAt` from 24 hours before the read (exactly 24 hours old is included) up to now, newest first, ties by `id` ascending, at most 100. Visibility and hide rules apply before the limit.
- **Who sees an item.** Same rule as the Developing list, read at the story as it is now, whoever posted the item: no story or a shared story, every signed-in session; a private story, only its owner and the admin (`OPERATOR_EMAIL`). A session with no account is not the admin. `private` is true when the story has an owner.
- **Hidden.** An item about a story the reader has hidden is left out, the admin's own hides included. Another user's hide and a follow change nothing. Hiding a hub does not hide its branches' items. A session with no account has no hides.
- **For the block (NEWS-323).** The heading says the last 24 hours and every item in them is shown. No new marks, no read place, no `+N`. The headline links to the story, at the entry when one is named. The source name links to the item's `url`. The mockup's note about Telegram pings stays out. [NEWS-229](https://informedcrew.atlassian.net/browse/NEWS-229) is the deep link and the morning line, not that note. A row about a private story says "Private".
- **Layout (NEWS-323).** Rows have a time column, the headline, then the label chip and the source. Wide screens (640px and up) put each row on one line with the chip and source at the right edge. Narrow screens put the chip and source under the headline. The card has a 3px red left edge. Times are in the reader's zone and are worked out again on every reload. A source name is the link; with no source name, a `↗` is.

**Why:** Breaking is a recent-events strip, not a backlog, so a fixed window needs no read state. Reusing the story rule keeps one meaning of "may see".

**What it rules out:** Breaking marks or a read marker route, an entry on `trackers`, and any change to what ingest accepts.

## 2026-12-02 — The CFP block: Show all, heading and clearing (NEWS-317)

**Decision:** The dashboard shows CFP as one card in the API's order.
- **Heading.** `CFP · today, newest first · +N`. `today` only when every shown row is from today in the reader's zone. `+N` is `newCount` and is left out at 0 or after a clear.
- **Show all.** Collapsed, 10 rows, or more to include every new row and the first read row, so the read-up-to line always has a row on each side. Nothing hidden means no button.
- **Clearing.** With an account and `newCount > 0`, the reader's own scroll past the bottom of the read-up-to line (or of the oldest new row), reaching the end of the page, or 5 seconds on a page that cannot scroll sends `PUT /api/cfp/read-marker` with `{ readUpTo }` of the newest item. It reuses `timelineClear.ts`. Opening the page sends no `openedAt`. After a successful write the +N and its note go; the blue marks and the line stay until a reload. A failed write keeps the +N and a later scroll may retry. On a page that cannot scroll, the 5-second timer fires once, so a failed write there waits for the next load.

**Why:** CFP is shared; only the place is per reader. Showing every new row keeps the +N honest. Sharing the timeline's rules keeps one meaning of "read".

**What it rules out:** Re-sorting rows, a +N from the shown rows, clearing on load, an `openedAt` for CFP, and CFP on the trackers line. Superseded for the trackers line by [2026-12-03](#2026-12-03--the-complete-ui-comes-first-news-340).

## 2026-12-02 — A CFP item may be confirmed (NEWS-270)

**Decision:** The CFP statuses are `working`, `unconfirmed` and `confirmed`. `confirmed` is drawn green. A status is still optional. Dashboard schema version 6 replaces the status check, so a database that already has the `status` column accepts the new value.

**Why:** The Round 2 mockup shows confirmed CFP items, and Grok Bot's export had to leave their status out. The v2 `ADD COLUMN IF NOT EXISTS` skips a column that exists, so editing its check there would not reach a deployed database.

**What it rules out:** Any other CFP status, and backfilling a status onto items already posted without one (a CFP item is fixed once stored).

## 2026-12-02 — CFP list, footer and read marker on the dashboard API (NEWS-227)

**Decision:** `GET /api/dashboard` gains `cfp: { items, newCount, readUpTo, footer }`, and `PUT /api/cfp/read-marker` records the reader's place.
- `items` is the newest 100 CFP items, newest roundup first. Inside one roundup the order is `length(id)`, then `id`, so `…:2` comes before `…:10`.
- `newCount` is counted in the database over all CFP items, not only the 100 returned. With an account and no read place every item is new; with a place it is the items after it.
- The list and footer are shared by everyone. A session with no account gets them with `newCount` 0 and `readUpTo` null, so no +N.
- The marker is forward-only, one per user. A time after the newest roundup, or any time when there are no items, is refused with 400.
- CFP stays off the trackers line, as in the 2026-11-26 entry. Superseded for the trackers line by [2026-12-03](#2026-12-03--the-complete-ui-comes-first-news-340).
- For NEWS-317: +N clears only after the reader scrolls past the new items, and only while every returned new item is shown.

**Why:** The block needs a bounded list and an honest count in one read. Counting in the database keeps +N right when more than 100 items are new. Refusing a place after the newest roundup stops a reader hiding items that have not arrived yet.

**What it rules out:** Paging the list, counting +N from the returned 100, a +N for a session with no account, a marker that moves back, and a CFP entry on the trackers line. Superseded for the trackers line by [2026-12-03](#2026-12-03--the-complete-ui-comes-first-news-340).

## 2026-12-02 — Claude build job drops Kite before apps/kite is deleted (NEWS-314)

**Decision:** The `@claude` build job no longer installs `apps/kite` and no longer allows the `bun run --cwd apps/kite` scripts. It still installs Bun 1.4.3 and `apps/web` with `bun install --frozen-lockfile --cwd apps/web` before Claude starts. Claude may still run `bun run --cwd apps/web test:unit` and `bun run --cwd apps/web check`. `bun install` stays disallowed for Claude. This is the `claude.yml` cleanup named in the [2026-12-01 get-Kite-out entry](#2026-12-01--get-kite-out-first-topics-and-filtered-port-only-news-311). It supersedes the Kite install in the Bun bullet of the 2026-11-01 entry (NEWS-184 through NEWS-188) and the sentence "Kite stays on the existing frozen `bun install`" in the 2026-11-02 lockfile entry (NEWS-189). Those sentences stay for history. [VISION.md](VISION.md) is unchanged.

**Why:** [NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313) deletes `apps/kite`. The frozen Kite install and the allowed Kite scripts would fail once that directory is gone. The shell install and its allowed scripts stay, so the build job can still run the shell tests.

**What it rules out:** Deleting `apps/kite` in this change, editing the Dockerfile, and changing any other workflow. `ci.yml`, `claude-review.yml`, and `release.yml` have no `apps/kite` path, so they stay as they are.

## 2026-12-01 — Kite removed: fallback stays, Feedback and Transparency pages dropped (NEWS-313)

**Decision:** Kite is removed from the repo, the dev entry, the image and the server (NEWS-313). Phil chose the smallest change for the Brief: it stays at `/` and `/latest/…` in the shell, with no per-topic pages and no redirect, so row 14 (NEWS-312) is folded into this change. Superseded for per-topic pages by [2026-12-03](#2026-12-03--the-complete-ui-comes-first-news-340). Superseded for the Brief staying at `/` by [2026-12-06](#2026-12-06--the-shell-dashboard-opens-at-the-site-root-and-the-brief-keeps-its-own-link-news-348): `/` is the dashboard and the Brief is at `/brief`. `/latest/…` stays. Two things follow from taking Kite out whole:
- The Kite-only pages `/about`, `/transparency`, `/feedback`, `/contribute` and `/radar` are gone and return `404`. The shell Brief no longer links to Feedback or Transparency, and a `feedback:<id>` citation is plain text. The server routes stay, including `/api/feedback`.
- The password-only operator fallback and the Topics "MVP password" field are **not** retired here. The hermetic e2e stack has no Postgres and signs in with that password, so retiring it needs the stack to run with a database first. That is a separate ticket.

**Why:** Kite was the last user of the old pages and of the `KITE_BUILD_DIR` / `KITE_API_BASE` plumbing. Phil asked for Kite out as soon as possible, accepting larger steps.

**What it rules out:** Keeping a Kite build or handler in the image. Re-adding Feedback, Transparency or About as Kite pages; they come back only as shell pages, if wanted. The Kite Brief end-to-end spec was deleted with Kite and has no shell replacement yet.

## 2026-12-01 — Get Kite out first: Topics and Filtered port only (NEWS-311)

**Decision:** Phil decided on 2026-12-01 to get Kite out of the app as soon as possible, because the app is not in use. The remaining rows are built as larger steps without per-step QA: row 13 (NEWS-311), row 14 (NEWS-312), the `claude.yml` cleanup for Cursor (NEWS-314), then row 15 (NEWS-313). Phil gave his ship word in advance for these four pull requests (a standing "ship on green"): once CI is green and every review finding is answered, Claude merges without asking again. This is Phil's ship request under CLAUDE.md, given in advance in the session on 2026-12-01. CLAUDE.md's rule that only Phil merges, on his ship word, is unchanged for every other pull request. It covers only these pull requests, and no pull request is merged on red CI.
- Row 13 is narrowed to a port: the Topics page and the filtered-out view move to `/shell/topics` and `/shell/filtered`, with the shell's look, and the shell's links point at them.
- The My topics block with shown and filtered counts, topic follow and hide, and applying topic hide are deferred. They are new features and Kite does not need them gone. They get their own tickets once Kite is removed.
- The password-only operator fallback and the Topics "MVP password" field stay until row 15 retires them, after NEWS-282 (done) lets the operator make accounts in the container.

**Why:** The Topics port is about 1,100 lines of UI that already works against existing routes. Adding follow and hide and the counts to it would add server and data work that Kite's removal does not need.

**What it rules out:** Folding topic follow and hide into the port, and keeping Kite for those features.

## 2026-11-30 — Story timeline: keep the mockup's muted grey (NEWS-304)

**Decision:** Phil decided on 2026-11-30 to keep the story timeline's muted grey, `--tl-muted: #62626a`, as the Round 2 mockup draws it.

- Its contrast is about 3.1:1 on the card `#111114` and about 2.7:1 on the highlight `#1c1f2a`. Both are below the WCAG AA 4.5:1 for small text.
- It is used for read-entry dates and times, tags and the timeline heading (and for a source link's border on hover and keyboard focus).
- As that border it is not text, so the measure is 3:1 (WCAG 1.4.11): it passes on the card and falls short on the highlight. Keeping the value leaves that as it is.
- NEWS-299 and NEWS-280 reuse `--tl-muted` as it is.
- A future change to the value is filed as its own ticket.

**Why:** The mockup controls the UI.

**What it rules out:** Raising the value as part of NEWS-299, NEWS-280 or other timeline work.

## 2026-11-29 — Story page: digest, filters, New only, and paging (NEWS-280)

**Decision:** Phil confirmed these on 2026-11-29. The Round 2 mockup controls the look.
- The digest lists the entries marked NEW and shows the last-opened time. It is hidden with no account, no read place, or nothing new. Entries without bullets show their headline.
- The server returns all entries; the page shows the newest 10, extended to cover the new block, one read entry below it, and any ?entry= target. The footer line shows 10 more and is hidden under New only.
- One chip at a time (tags, then Official, which includes official ruling), narrowed by New only. Counts cover loaded entries. Filters are not in the URL.
- +N clears only while every new entry is shown. Using a control never clears by itself.
- Entry rows show date and local time with zone, no relative age. Below about 640px the page is one column.
- NEWS-280 is split: server fields (NEWS-297), restyle (NEWS-298), digest (NEWS-299), filters and paging (NEWS-280). The right rail and two-column frame stay in NEWS-281. The long-page ?entry= bug is NEWS-300; breadcrumb and Telegram items are NEWS-301.

**Why:** The digest, NEW marks and +N then agree, nothing is marked read unseen, and paging in the page keeps counts and links simple at the current size.

**What it rules out:** A digest based on the last-opened time, server paging for now, several chips at once, filters in the URL, and clearing while a new entry is filtered out.

## 2026-11-29 — CI drops Kite checks and builds the container only on pushes to main (NEWS-290)

**Decision:** Option A, decided 2026-11-29. The CI job `MVP build & typecheck` no longer installs `apps/kite` or runs Kite unit tests, Kite check, or the product-path Kite build. `Build container image` and `Configure and start container` run only on pushes to `main`. Provenance tests (`npm run test:kite`) stay. Accepted cost: a broken container image shows after merge, not before. The Release workflow does not wait for the CI job, so a release tag can be cut for an image that does not build. Check CI on `main` before deploying. Broken Kite code is caught only if it breaks the image build.

**Why:** Phil is not using the live site yet and wants the finished UI and data deployed sooner. The CI run on d0dda66 (run 46289500877) took 6 min 50 s: Kite install, unit tests, check and build 1 min 36 s; container build and start check 2 min 44 s.

**What it rules out:** Keeping the Kite install, unit, check, and product-path build steps in CI; running the container build and start on pull requests; a job-level condition that would skip the rest of `MVP build & typecheck` on a pull request; and treating a green pull-request check as proof the image builds.

## 2026-11-28 — Story page is the timeline (NEWS-226)

**Decision:** Phil confirmed the story timeline page on 2026-11-28 for [NEWS-226](https://informedcrew.atlassian.net/browse/NEWS-226) part a.

- The shell owns `/shell/story/<storyId>`. It reuses the dashboard header (Home and Topics). Home is not marked current.
- `GET /api/stories/:id/timeline` returns the story header facts and entries for a reader who may see the story. It writes nothing.
- `PUT /api/stories/:id/read-marker` moves the reader's place forward only. The place advances when the reader scrolls past the whole block of entries newer than the stored place, not when the page opens and not when a deep-link jump highlights one entry. Opening alone does not pass the new block.
- After the reader passes that block, the page shows Caught up. It names how many entries cleared when something was newer on that visit; on a later visit when nothing is newer, it says caught up without a count. A story with no entries shows neither.
- On the dashboard, developing, quiet, and branch titles link to the story page. On a branch, the hub name links to the hub's story. Tracker chips are not links. Hidden foot titles are not links. Follow and Hide stay on the row.

**Supersedes:** Two sentences in the 2026-11-26 [dashboard home entry](#2026-11-26--dashboard-home-who-sees-what-and-the-refresh-line-news-225): "Titles are not links." and "There is no route here that sets a read place." Those sentences stay in that entry for history; they no longer hold.

**Why:** The developing list is the front door; the timeline is where the reader catches up on entries. Scrolling past the new block matches the 12 Nov rule that opening is not the same as having seen new entries.

**What it rules out:** Clearing the +N count on open or on `?entry=` alone, dashboard links on tracker chips or hidden foot titles, and choosing a path other than `/shell/story/<storyId>` for this page ( `/desk` stays reserved for Voice).

## 2026-11-26 — Dashboard home: who sees what, and the refresh line (NEWS-225)

**Decision:** Phil confirmed the rewritten NEWS-225 and took every answer below on 2026-11-26. The dashboard is the home shell at `/shell`. `/` stays the topic Brief. `npm run dev` does not change.

- A signed-in session with no account is not the admin. The dashboard read returns the shared stories only. Follow and hide answer 403 `needs an account`. With no database those routes answer 503, the same as the read.
- Follow and hide record the session's user, the story, the state, and the time. They record no writer. One state per story, so hide replaces follow. `PUT /api/stories/:id/follow-state` with `follow` or `hide` returns that state and its time. `DELETE` clears it, including when there was no row. Any other state is refused. A story this reader cannot see, and a missing story, answer 404 with the same words. A hidden story can still be cleared.
- `GET /api/dashboard` returns the developing rows, the quiet rows, the hidden titles, every category with its count, the trackers, and the latest item for each Morning card or nothing. A row carries its status, the latest entry and whether that entry is a time or a day, how many entries are new, how far the reader has read, its categories, whether they follow it, the hub title for a branch, and whether it is private. Newest entry first. The reader turns an older card's time into "latest on file" in their own zone.
- No database: 503, and the page says data unavailable. Nothing posted: 200, and each filled block says nothing yet. Signed out: the page asks them to sign in on Topics.
- Breaking, CFP, and My topics keep their headings and say they are not on this page yet, in the 12 Nov order: trackers, Breaking, Developing, Morning, CFP, My topics.
- With no read place stored, every entry counts as new, nothing is Quiet, and there is no "read up to" line. A story with no entries stays in the main list and is not a tracker. A stored read place is honored: newer entries are the count, and a story with nothing newer is Quiet. Opening a story without a read place does not count as having read it. There is no route here that sets a read place.
- The trackers line lists each visible story that has new entries, then Weather when its latest item is newer than the reader's weather place, or when they have none. The count is how many of those there are. CFP is not in the line. The chips are not links.
- Each developing and quiet row ends in Follow and Hide. After a follow it reads Following, and choosing Following again clears the follow. Hide drops the row. The foot counts the hidden titles and can show them, each with Unhide. No account: no pair and no foot.
- The nav is Home and Topics. Home goes to `/shell`. Topics goes to `/topics`. Stories and Sources are not shown. The Brief keeps its own header apart from the shared status line.
- Category chips list every category, zeros included, in stored order (on Home, since 2026-12-14, only those with stories: [NEWS-407](https://informedcrew.atlassian.net/browse/NEWS-407)). A story in two categories counts in both. All has no number. The choice filters the main list and Quiet in the browser.
- The shared status line is the pipeline refresh from the Brief overview, on the shell header and on the Brief. While a refresh runs, including after a reload, it says "Refreshing since" the local time. When the run ends it says the last fetch succeeded or failed, in local time, and the full timestamp stays on the time element. The Brief also keeps the version and the keys line. The shell header does not. The mockup's content clock (stories updated, CFP, weather alerts, next) is not this step.
- Market figures match the labels S&P, Nasdaq, and VIX. The card shows the S&P value and change, the Nasdaq change, the VIX value, and the notes. A missing label is skipped. No other quote is shown.
- A branch is its own row, with the hub it is part of and a Branch mark beside its status. Hiding a hub does not hide its branches. Titles are not links. A private story is marked Private for its owner and for the admin.
- Every clock on this page uses the reader's local zone, plus a relative age on a timed entry. A day-precision entry shows its UTC date and no clock. The weather card does not show its body. An alert shows in amber and that location's note does not. A note alone shows in the normal color. BLUF is its text. OSINT is its text plus the Watch line when there is one. A card with nothing keeps its heading and says nothing yet.
- The admin is the account whose email matches `OPERATOR_EMAIL`, ignoring case. No user id means not admin.
- On the same day, after the first review, Phil pulled the Round 2 visual styling into this step: dark page, dividers rather than boxes, chips, cards, and the amber weather alert. The Brief at `/` is not restyled beyond the shared status line.

**Why:** Phil decided on 2026-11-26, before the home shell was built. The ticket text was from 13 Nov, before the sequence, the accounts, and the Morning cards. These answers are what the shell shows and what the two user routes do. The refresh line stays the pipeline status the Brief already loads, so one component can sit on both pages. The mockup's content clock mixes in CFP, which is a later step.

**What it rules out:** Building the shell at `/`, changing `npm run dev`, a schema change, a route that sets a read place, CFP on the trackers line, topic follow, Stories or Sources in the nav, the mockup's content clock, and treating a sign-in with no account as the admin. Superseded for the trackers line by [2026-12-03](#2026-12-03--the-complete-ui-comes-first-news-340).

## 2026-11-26 — One token per agent, and who wrote each row (NEWS-263)

**Decision:** Phil took every recommended answer on 2026-11-26 for [ROADMAP.md](ROADMAP.md#ui-build-sequence-2026-11-16) row 5a, which builds the "one token per agent" part of the [2026-11-24 entry](#2026-11-24--agent-contract-user-api-deletes-moving-stories-and-hosting-news-262). How to use it is in [INGEST.md](INGEST.md#agents).

- **Agents.** An `agents` table holds each agent's id (a random UUID), name (unique, whatever its case), token hash, an enabled flag, and when it was added (dashboard schema version 5). The operator manages agents with `npm run agents --prefix mvp/server`: `add`, `list`, `disable`, `rotate`, and `claim`. `add` and `rotate` print the token once. `disable` is final for now: there is no enable command, as with accounts, and `rotate` does not turn a disabled agent back on.
- **Tokens.** The command makes every token: the prefix `inag_` and 32 random bytes in base64url. The site stores only the token's SHA-256 hash, unsalted, under a unique index; a token is long and random, so a slow password hash is not needed. The route looks a token up by its hash and compares the stored hash in constant time. A missing or malformed token answers 401 without a database call. An unknown token and a disabled agent's token both answer 401. Without a database, a well-formed token answers 503.
- **`INGEST_TOKEN` is retired.** The server no longer uses it. If the env file still sets it, the server starts, ignores it, and logs one line without its value.
- **The cut-over.** The command ships in the same release, so the first agent is made after the deploy: deploy, run `npm run agents --prefix mvp/server -- add --name "Grok Bot" --claim-unattributed`, put the new token in Grok Bot, then remove `INGEST_TOKEN`. Until Grok Bot has its new token, its posts answer 401, and its retries are safe.
- **Rows written before agents.** The writer columns may be empty in the database, and empty means the row was written under `INGEST_TOKEN`. `--claim-unattributed` gives every such row, and every such story's creator, to the new agent in one transaction, and prints the counts; `claim --name <name>` does the same for an agent that already exists. The store always records a writer on a new write. A post that would change an unclaimed story, its own fields or a nested row, is refused with 409 and changes nothing until the operator claims it; posting it unchanged, and posting entries and other items about it, still work.
- **What `written_by` is.** Each row has `written_by_agent_id` (an agent) and `written_by_user_id` (a user), and at most one is set. A story also has `created_by_agent_id` and `created_by_user_id`, and has a creator exactly when it has a writer. Every store write takes its writer, an agent or a user. No route writes as a user yet.
- **Which rows.** Stories and their sources, tags, dates, panels, links, and categories; entries; Breaking items; CFP items; the CFP footer; and Morning items. An entry's citations and its tags are fixed with the entry, so the entry's writer covers them. A tag that an entry post creates on its story records the entry's writer. Categories themselves have no writer: agents cannot create them.
- **When the writer changes.** Only when content changes. A nested row records whoever last changed it. A story keeps its creator, and its last writer moves on any post that answers `updated`, whether the story's own fields or one of its nested rows changed. A post that answers `unchanged` keeps the stored writer, so a fixed item posted again with the same content by another agent is `unchanged` and keeps its first writer; different content is still a conflict. Another agent may re-post a shared story it did not create, and becomes its last writer. That an agent changes only its own items is enforced with soft removes ([NEWS-265](https://informedcrew.atlassian.net/browse/NEWS-265)). A private story is the exception (next bullet).
- **Private writes.** A private story belongs to the agent that created it. Another agent's post of that story id answers 409 ("story id … is taken") and changes nothing, so no other agent can clear its owner and share it. Another agent's entry or Breaking item that points at it answers 422 `missing` ("storyId … does not exist"), the same answer as for a story that does not exist. A private story with no creator is refused for every agent until it is claimed. Who can see a story is its creator's call too: another agent's re-post that would set, change or clear `ownerUserId` on a shared story answers 409 ("only the story's creator can change who can see it"). Phil chose both on 2026-11-26, after reviews found that another agent could otherwise make a private story shared and read it, or make a shared story private.
- **Private read-back.** "The agent that wrote it" is the story's creator. A private story and its entries read back only for that agent; a Breaking item that points at a private story reads back for that agent and for the item's own writer. Any other agent gets 404, the same answer as for an id that does not exist. A private story with no creator reads back for no agent until it is claimed.
- **What a read-back shows.** Every item carries `writtenBy`, as `{ "agent": "<id>" }`, `{ "user": "<id>" }`, or `null`, and a story also carries `createdBy`. Nested rows keep their writer in the database but do not show it in the read-back. These are new fields, so the contract stays version 1.

This supersedes these sentences. Each entry stays as the record of what was written then.

- [2026-11-24 — Agent contract](#2026-11-24--agent-contract-user-api-deletes-moving-stories-and-hosting-news-262): "Until that ticket ships, the single `INGEST_TOKEN` is the one agent's token." It has shipped; the rest of that bullet is what this entry builds. Its sentence that an agent can read the private stories it wrote means the private stories it created.
- [2026-11-23 — The ingest contract](#2026-11-23--the-ingest-contract-retries-private-stories-and-the-morning-cards-news-228): "With no token, or no database, the route answers 503 and the server still starts." With no database the route answers 503; there is no token to configure, and the server still starts.

**Why:** A token per agent lets one agent be turned off or given a new token without touching the others, and `written_by` tells who wrote what, which the agent list read and soft removes need. Claiming the rows written under `INGEST_TOKEN` keeps Grok Bot's earlier stories its own, without inventing a writer in the schema. A fast hash is enough for a long random token, and refusing a malformed token before the database keeps a bad caller from costing a query. Answering 404 to other agents keeps a private story's existence private.

**What it rules out:** Another agent re-posting, clearing the owner of, or posting about a private story it did not create, or making a shared story private; an agent changing an unclaimed story; a token set in the env file; a token an operator types or pipes in; storing a token, or logging one; an agent re-enabled by `rotate`; a new write with no writer; a writer column on an entry's citations or tags, or on categories; a writer that changes when nothing else changed; another agent reading back a private story it did not create, or learning that it exists; and changing the contract's path.

## 2026-11-25 — Label mapping for every page value, and the Morning export answers (NEWS-269)

**Decision:** Grok Bot exports its own pages and posts in the contract's JSON ([INGEST.md](INGEST.md), and [2026-11-24](#2026-11-24--agent-contract-user-api-deletes-moving-stories-and-hosting-news-262)). Its export brief of 2026-11-25 maps every Status, Strength, Tag and confidence value found on its 31 Developing Pages to the eight labels, following Phil's evidence standard (Oct 25). Phil approved that mapping on 2026-11-25 with two changes: Official assessment and Official attribution map to `on_record`, or `working` when unverified, not `official`; and Debunked maps by the record that refutes it (`official`, or `official_ruling` for a decision on the merits), not to `official` only. He also answered the brief's open questions about the Morning cards the same day. The tables below are the mapping of record. Nothing here changes code, the schema, or the contract.

In the first two tables, rows marked **Δ** map to a label the table in [2026-11-16 — Status labels are a fixed list](#2026-11-16--status-labels-are-a-fixed-list-news-238) did not give that value, or cover a value it did not map. A row that only names more page values for a mapping that table already had is not marked. Labels are written in the stored lowercase form. Emoji and trailing source notes on a page value are ignored. The Story status table is new in full except for its Developing and Working (branch) values.

The rules behind the tables:

- **Unconfirmed** maps to `single_outlet` when one outlet has it, `working` when some evidence exists but is not verified, and `claim_no_evidence_shown` only when no supporting evidence is shown.
- **Debunked** maps to the label of the record that refutes it, with that record linked in the entry's `sources`, and the headline says the claim was refuted: `official` for an official record or filing, and `official_ruling` when a court or official body decided it on the merits. It is never `reported` or `single_outlet`. An outlet's or fact-checker's verdict alone, or a denial by the party involved, is not a refutation: the claim is labeled by its own basis, and the headline does not say "refuted". A court dismissal on procedure (standing, timing, jurisdiction) is never a refutation. Polls never confirm or refute a count.
- **Inferring a label.** A label is inferred whenever it is not a straight lookup of a value on that row: a timeline row with no tag, a "Confirmed" whose basis has to be read from the sources, or an Unconfirmed that has to be split three ways. When two labels fit, the weaker one is used (`working` over `reported`, `single_outlet` over `reported`, and `claim_no_evidence_shown` only when nothing supporting is shown). A label the page's evidence does not support is never used. Every inferred label is flagged in the export's sidecar notes, since the JSON carries no flag.

**Claims tracker `Status` and 5W1H `Strength` values:**

| Page value (and variants) | Maps to | Δ |
|---|---|---|
| Confirmed, backed by a court order or ruling | `official_ruling` | Δ |
| Confirmed, backed by an official record, filing, docket, release, Federal Register, 8-K, House Clerk or roll call, official text | `official` | |
| Confirmed, backed by the person's own words (transcript, X post, Truth Social, video, victim disclosure, company or newsroom statement) | `on_record` | |
| Confirmed, backed by two or more outlets with separate sourcing (AP and Reuters, wire and mainstream) | `reported` | |
| Confirmed, backed by one outlet only (`Confirmed (NBC)`, `Confirmed (wire)`, `confirmed (single outlet…)`) | `single_outlet` | Δ |
| Confirmed as statement(s), as a letter, as a poll result; `Statements confirmed` | `on_record` (the statement is confirmed, not its content) | Δ |
| Confirmed as order (an order that is not a court ruling; a court order is the first row); `Confirmed charge` | `official` (keep "conduct is an allegation" in the text) | Δ |
| Confirmed, with context or caveat; `Arithmetic confirmed` | the label for what confirms it, with the caveat kept in the text | Δ |
| Partly confirmed, Confirmed in part, Partly documented | `working` | Δ |
| Working, Working (single-outlet package) | `working` | |
| Reported, Reported record | `reported` if two or more outlets, else `single_outlet` | Δ |
| Reported and assessed, Assessed | `working` | Δ |
| Unconfirmed, with one outlet | `single_outlet` | |
| Unconfirmed, with some evidence that isn't verified (`Unconfirmed (clip only)`, an excerpt, an official claim not yet checked) | `working` | Δ |
| Unconfirmed, with no supporting evidence shown; `Unconfirmed / rhetoric`; `Unconfirmed; contrary legal record` | `claim_no_evidence_shown` | Δ |
| Partisan claim, Partisan framing, `Partisan claim. No supporting evidence shown.` | `claim_no_evidence_shown`; `claim_no_new_evidence` when it repeats an earlier claim with nothing new | |
| Partisan legal claim, Contested legal view, Legal opinion, `legal analysis` (one firm or blog) | `on_record` if a named person or firm said it; else `claim_no_evidence_shown` | Δ |
| Speculation, Advocacy only | `claim_no_evidence_shown` | Δ |
| Proposal, not a fact claim | `on_record` (the person proposed it) | Δ |
| Official allegation | `on_record`, with the caveat kept in the text | |
| Official allegation, unverified; Official claim (Working as to delivery) | `working` | Δ |
| Official assessment, Official attribution | `on_record`, or `working` when unverified (the same as an official allegation) | Δ |
| Official finding | `official_ruling` | |
| Documented fact | `official` | |
| Allegation; no evidence public yet; `No supporting evidence shown of …`; Not shown | `claim_no_evidence_shown` | Δ |
| Stated motives / positions / aims (contested, both contested, contested by Pentagon); Motives contested | `on_record`; the dispute goes in the text | Δ |
| Contested, `Contested motive; act itself Confirmed` | `working` | |
| Charged | `official` (the charging document); the conduct stays an allegation in the text | Δ |
| Denied by AG, `government claims`, `critic claim` with quotes | `on_record` | Δ |
| `critic claim` with no quotes or evidence | `claim_no_evidence_shown` | Δ |
| Debunked, Refuted, Not holding up, Not borne out, `Debunked as prediction`, with the refuting record linked | `official`, or `official_ruling` when a court or official body decided it on the merits; the headline says the claim was refuted | Δ |
| Debunked (and the rest of that row) where the refutation is an outlet or fact-checker verdict only | not a refutation: label by the claim's own basis | Δ |
| Inaccurate wording, Misstated, Imprecise, Misattributed | the label for what the correction rests on (`official` for a record, `reported` for two or more outlets, `single_outlet` for one); the headline names the error | Δ |
| `vendor-attributed` (security vendor names an actor) | `working` | Δ |
| Dormant, Clarify, Retired, `resolved: stale lead`, `consistent_with_precedent` | not a label: no entry | Δ |

**Timeline `Tag` values and story-file `confidence` values** (a `Reported` or `Reported record` tag maps as in the first table, and the Single source / Partly reported row below also applies to those values as a Strength):

| Page value | Maps to | Δ |
|---|---|---|
| Court order, Court order independently reported | `official_ruling` | |
| Official; Official statement or briefing (wire, reported, via major outlets); Official data or market data; Official video posted; Official listing; Official, local; Official (settlement terms); Tracker; Congressional; Court record, filing or docket; County or House record; DOJ statement | `official` | |
| Official, and working status check (any "and working status check" variant) | `working` | Δ |
| Working status check | `working` | |
| Truth Social, Video, Self-reported, `post confirmed via X API`, `Her account; no … readout shown`, Settlement terms as released by one party | `on_record` | |
| Wire, Major outlet, Independent reporting, Trade press | `reported` if two or more outlets, else `single_outlet` | Δ |
| Single source, Single-source, Partly reported, Unnamed sources, Anonymous sources via X post, Trade press unnamed execs | `single_outlet`; `reported` only if two or more outlets have it separately | Δ |
| Partisan, forum | `claim_no_evidence_shown` | |
| No filing or release | `claim_no_evidence_shown` | Δ |
| Analysis, Independent analysis of official data, Commentary, Historical | not an update: no entry (Historical: label by the record it rests on, if exported) | Δ |
| Rumor | `claim_no_evidence_shown` | |

**Story status** (the page's `Status` badge):

| Page value | Story `status` |
|---|---|
| Developing; Working (branch) | `developing` ("weekly checks" and the like go in `cadence`) |
| Active; Active, slow; Active / Developing; Post-election: counting, certification, recounts | `active` |
| Developing: referred to committee (stalled); Dormant | `stalled` |
| Waiting on a set date (Fed meeting; `Cert granted; argument Dec 2, 2026`) | `waiting` |
| Retired; Lifted … recovery underway (closed) | not moved; ask Phil |

**CFP status:** `(working)` is `working`, `(unconfirmed)` is `unconfirmed` and `(confirmed)` is `confirmed` (added by [NEWS-270](https://informedcrew.atlassian.net/browse/NEWS-270)).

**Breaking:** a Breaking post's flag is already one of the eight (`Official ruling` is `official_ruling`, and so on). If it is not, the tables above apply.

**The Morning export answers:**

- **BLUF** is written last each morning by informed-news Bot, from the other three cards and Breaking. Until it is, fixtures keep the mock BLUF, flagged `mock value` in the export's sidecar notes (the JSON has no field for it).
- **OSINT** is one combined card, as the mockup shows. Its line is written by the intel desk bot.
- **Weather:** the grid (highs, lows, rain chance) comes from ECMWF, the source the mockup's card names. The post's NWS wording stays in `body`, which the card does not show. The card shows a location's `alert` (an NWS watch, warning or advisory) in amber, in the place where a `note` would go, so an export sends at most one of the two per location. The contract still accepts both.
- **Market:** a quote's `value` stays required, so the export sends the real value. The card shows only what the mockup shows: S&P with value and change, Nasdaq with change only, and VIX with value only.

This supersedes these rows of the "Mapping from the values on Grok Bot's static pages" table in [2026-11-16 — Status labels are a fixed list](#2026-11-16--status-labels-are-a-fixed-list-news-238). That entry stays as the record of what was written then, and its other rows, label list, meanings and tones stand.

- **Confirmed** ("Official, On record, or Reported, by what confirms it"): confirmation by one outlet only is `single_outlet`, and the other Confirmed variants map as in the first table above.
- **Reported, Reported record** ("Reported"): `reported` only when two or more outlets have it; one outlet is `single_outlet`.
- **Partly reported, single-source** ("Single outlet"): still `single_outlet`, but `reported` when two or more outlets have it separately.
- **Unconfirmed** ("Single outlet if one outlet reports it; otherwise Claim · no evidence shown"): unverified evidence is now `working`, and `claim_no_evidence_shown` is only for no supporting evidence shown.
- **Debunked** ("Label by the basis of the refutation (Official or Reported)"): `official`, or `official_ruling` for a decision on the merits, with the refuting record linked. A Reported refutation (an outlet's or fact-checker's verdict) is not a refutation.

The **Official allegation** row is extended, not superseded: `on_record` with the caveat kept stands, and an unverified official allegation, assessment or attribution is `working`.

**Why:** The 2026-11-16 table was written from a sample of page values. The export brief read every value on all 31 pages, and some of them did not fit that table. One mapping of record means every export labels the same page value the same way, and Claude can check an export's labels against the repo rather than a brief outside it. Phil's evidence standard sets the direction of each change: a single outlet is never `reported`, and a refutation has to rest on a record, not a verdict. Taking the weaker label when inferring keeps a label from claiming more than the page shows, which fits the rule in [AGENTS.md](../AGENTS.md) that the product shows status and evidence, not verdicts. The Morning answers settle who writes each card and which source the Weather grid uses, so a fixture and a live post come from the same place.

**What it rules out:** A Debunked label (still); a refutation labeled `reported` or `single_outlet`; calling a claim refuted on an outlet's or fact-checker's verdict, a denial, a procedural dismissal or a poll; `reported` for a single outlet; `official` for an official assessment or attribution; a label the page's evidence does not support; an inferred label left unflagged in the sidecar notes; entries for page values that are not labels (Analysis, Commentary, Dormant, Retired and the like); a CFP `confirmed` status before NEWS-270 ships (it has since shipped); dropping a Market quote's `value`; a Weather grid from any source but ECMWF; an export that sends both a `note` and an `alert` for one location; and any code, schema or contract change in this change.

## 2026-11-24 — Agent contract, user API, deletes, moving stories, and hosting (NEWS-262)

**Decision:** Phil set this direction on 2026-11-24, after the first seed fixtures shipped, and took every recommended answer to its open questions the same day. Nothing here changes code, the schema, or the contract as built. The parts marked as a follow-up are built by their own tickets ([ROADMAP.md](ROADMAP.md#ui-build-sequence-2026-11-16) rows 5a, 5b, and 5c, plus two tickets outside the sequence).

- **Two front doors, one store.** Data comes in through two doors that share the store layer. Agents write through the token contract in [INGEST.md](INGEST.md). Users read and write through session routes in the site. The contract is not tied to one vendor: Grok Bot is the first agent, and any agent given a token uses the same contract. Automation brings in most data, but it is not the only way in.
- **One token per agent** (follow-up, row 5a). An `agents` table holds each agent's id, name, hashed token, and an enabled flag. Every row an agent or a user writes records who wrote it (`written_by`: an agent or a user). A story records who created it and who last changed it. Until that ticket ships, the single `INGEST_TOKEN` is the one agent's token. That ticket removes `INGEST_TOKEN`, and the token Grok Bot holds is re-issued as its own agent token.
- **Agent reads** (follow-up, row 5b). Besides the read-back by id, an agent gets a list read: the stories it may see (every shared story, plus the private stories it wrote), each with its status, last-checked and next-check times, and its latest entry (id, headline, and time), in pages. Full detail stays with the read-back.
- **Agent corrections and soft removes** (follow-up, row 5c). A correction is a new entry that may name, in `corrects`, an entry of the same story. An agent may soft-remove an item it wrote itself, a story included, and gives a reason. An agent never edits a fixed item, never changes or removes another writer's item, and never hard-deletes.
- **What a soft remove shows.** The stored row is not changed. Readers see a one-line stub in its place: "Removed on <date>: <reason>". A soft-removed story drops out of readers' lists, and its link shows that stub. The admin (the `OPERATOR_EMAIL` account) still sees the original, and for a story, its entries too.
- **Hard deletes are admin-only** (follow-up, row 5c), and only for one of these:
  - a legal reason: a takedown, a defamation risk, or copied copyrighted text;
  - private personal details;
  - a deleted user account, with its private stories, read markers, and follows (this needs a `users delete` command, which does not exist yet);
  - test data or duplicates posted by mistake;
  - a leaked secret.

  Each hard delete writes a log line with who, when, the kind, the id, and the trigger, and none of the content. Anything else is a correction, a status change, or a soft remove, and readers see it.
- **Who edits a shared story in the site.** Only the admin, for now. A user writes only their own private stories. When the admin and an agent both write a story's fields, the last write wins, and `written_by` shows who wrote it. For the rule that an agent touches only its own items, a story belongs to the agent that created it: that agent may still re-post it and soft-remove it after the admin edits it.
- **The user API.** User routes live under `/api` behind the session, use the same store functions as the contract, and apply the same field rules as `parseItem`. The site makes the id for anything a user writes. The rule that the site never makes ids is about agent posts. The home shell step adds the dashboard read and the follow and hide routes. The timeline page step adds the story timeline read and the read-marker route. The in-site writing step adds creating and editing a private story and its entries. Entries a user writes are fixed once stored, as an agent's are, so that step waits on corrections and soft removes (row 5c) to let a user fix their own private story.
- **Moving a story.** A story moves into the site one at a time, and only when Phil is ready to track it there. Until then, Grok Bot's page stays the source for that story. To move a story, the agent posts the page's whole timeline with stable ids and then stops updating the page. Marking the page as moved happens on Grok Bot's side, outside this repo. The site keeps no "moved" flag: a story that is in the site has moved. Posting a page's data as a fixture, to check the direction (as [NEWS-261](https://informedcrew.atlassian.net/browse/NEWS-261) did), is not a move.
- **Grok Bot exports its own data.** Grok Bot writes its pages' content in the contract's JSON itself. The site does not read the pages, so the "no page scraper" rule stands. The fixtures for the second seed-fixtures step come from that export, checked with `parseItem` and against the pages.
- **Hosting.** Everything stays on the VPS, reachable only over Tailscale. An agent must be on the tailnet to post; Grok Bot's computer already is. The UI moves to Vercel only once the site is fully off Kite and running well. The backend stays on the VPS with Postgres either way. Users are Phil, and others at most for a demo, each needing Tailscale access.
- **The UI** follows the Round 2 mockup precisely and replaces Kite, as [2026-11-16 — Kite is retired](#2026-11-16--kite-is-retired-and-the-default-dev-path-will-change-news-238) records.
- **Room for a B2B API, with no B2B features.** Today's `POST /api/ingest` is version 1 of the contract. A breaking change would come at a new path, `/api/v2/ingest`, and the old path keeps working. A JSON Schema of the contract, generated from `parse.ts`, is published with it (follow-up, outside the sequence). Before anything is sold, a lawyer has to clear the licensing of quoted outlet text, and hosting needs a public path, which the Tailscale-only rule above does not allow.

This supersedes these sentences. Each entry stays as the record of what was written then.

- [2026-11-16 — Grok Bot posts through one ingest contract](#2026-11-16--grok-bot-posts-through-one-ingest-contract-with-no-page-scraper-news-238): "One authenticated ingest contract takes everything Grok Bot sends to the site" (it takes what any agent sends); "Grok Bot uses the same contract for the one-time backfill of the stories it already tracks" (there is no one-time backfill: each story moves when Phil is ready); "Bots authenticate with a token held in the env file" (one token per agent, once row 5a ships); and "Until Grok Bot posts, two real stories written by hand in the v2 shape serve as fixtures" (the second seed-fixtures step uses Grok Bot's export, not hand-written fixtures). The rest stands, including no page scraper, no separate backfill path, and no agent access through a user account.
- [2026-11-23 — The ingest contract](#2026-11-23--the-ingest-contract-retries-private-stories-and-the-morning-cards-news-228): "Grok Bot posts every kind of item" (any agent does); "One `INGEST_TOKEN` in the env file" (one token per agent, once row 5a ships); and "the site making ids for posted items" in What it rules out, which now covers agent posts only. "Changing a stored update, Breaking item, CFP item, or Morning item in place" stays ruled out: a soft remove leaves the stored row as it is. Its sentence that Grok Bot, and Phil as its operator, can read every private story the bot writes becomes: an agent can read the private stories it wrote.
- [2026-11-05 — SPA shell framework, hosting, and route split](#2026-11-05--spa-shell-framework-hosting-and-route-split-news-170-piece-a): "Revisit once Briefs reaches parity." The revisit comes once the site is fully off Kite and running well, and it moves the UI only.
- [2026-10-23 — One API, one MCP, and bot reachability is open](#2026-10-23--one-api-one-mcp-and-bot-reachability-is-open): "Bot reachability is open until hosting … chooses how a bot reaches a Tailscale-only MCP." An agent reaches the site over the tailnet. The MCP itself stays unscheduled.

**Why:** Phil sees ingesting Grok Bot's pages as only the first way data gets in. A contract any agent can use avoids tying the site to one vendor, and could grow into a B2B API without a rewrite. Users need routes of their own, built on the same store, so the UI can create, read, update, and delete without a second data path. A token per agent and `written_by` tell which agent wrote what and let one agent be turned off without the others. A list read lets an agent see a story's state before it posts, so it does not repeat an update. Corrections and soft removes keep what readers saw on the record, which fits the rule in [AGENTS.md](../AGENTS.md) that the product shows status and evidence, not verdicts; hard deletes are kept to cases where keeping the data is itself the harm. Moving one story at a time keeps a story's source clear: the page until the move, the site after it. Keeping everything on the tailnet keeps the site private while Phil is its only reader.

**What it rules out:** A contract that only Grok Bot can use; a one-time bulk backfill of every page; the site reading or scraping Grok Bot's pages; an agent editing a fixed item, changing or removing another writer's item, or hard-deleting; a soft remove that changes or drops the stored row; a hard delete for any reason not listed above, or one that leaves no log line; a user editing a shared story in the site before Phil widens it; a second store or data path for user writes; a "moved" flag on stories; a public URL or a Vercel UI before the site is fully off Kite; B2B features now; and changing the contract's path or shape in this change.

## 2026-11-23 — The per-user answers: branches, admin visibility, following, and who builds the controls (NEWS-260)

**Decision:** Phil answered the last four per-user questions on 2026-11-23. No per-user question is left open.

- **Private stories and branches.** A private story cannot have branches. A branch cannot be private, and a branch cannot sit under a private hub. That also settles the shared-hub half of the question: no private branch under any hub. This is what the [2026-11-20 entry](#2026-11-20--sign-in-cut-over-account-creation-read-markers-and-private-hubs-news-254) and the [ingest contract](INGEST.md) already build, so there is no code or schema change. A hub that has branches still cannot be made private.
- **The admin sees every private story.** The admin is the account named by `OPERATOR_EMAIL`. In the site, that account sees every private story, whoever wrote it, including the ones Grok Bot writes. Every list that filters by owner applies this: the Developing list (home shell step), the Breaking block (Breaking block step), and the list of private stories a user writes (in-site writing step). There is no admin role beyond that one account.
- **Following only records that the user follows.** Following a story does not filter, reorder, or notify. (Superseded for stories on 2026-12-13: a followed story sorts first; see [NEWS-405](#2026-12-13--followed-stories-sort-first-news-405).) Hide is what removes a story from that user's view. Following a topic works the same way.
- **Who builds the controls.** The home shell step adds the follow and hide routes, the controls on each Developing row, and hide filtering. The timeline page step adds the follow and hide controls in the story header. The topics-in-the-shell step adds topic follow and hide, and applies topic hide.

This supersedes the parts of three entries that left these questions open. Each of those entries stays as written.

- [2026-11-16 — Per-user follow/hide and private stories](#2026-11-16--per-user-followhide-and-private-stories-news-252): its "Still open" list (branches, operator visibility, what following changes, and which steps build the controls), the clause that leaves the operator's view of private stories in the site open, its sentence that following or hiding a topic filters what that user sees (only hide filters, and following only records the follow), and the item in What it rules out that treats the open questions as answered.
- [2026-11-23 — The ingest contract](#2026-11-23--the-ingest-contract-retries-private-stories-and-the-morning-cards-news-228): the sentence listing the questions that stay open, and the same item in What it rules out. Its sentence that Grok Bot and Phil as its operator can read every private story the bot writes through the read-back stands, and it is no longer the limit of what the operator sees in the site.
- [2026-11-20 — Sign-in cut-over, account creation, read markers, and private hubs](#2026-11-20--sign-in-cut-over-account-creation-read-markers-and-private-hubs-news-254): "until the open branch questions are decided". They are decided, and the refusals it lists stay as the rule, not as a stopgap.

**Why:** Phil decided on 2026-11-23. Refusing private branches keeps a private story one self-contained thread with nothing to hide or reveal inside it, and it is what is already built. One admin account, the operator's, lets Phil check anything on the site without a role system. Keeping follow separate from hide keeps each action's effect to one thing, so a reader can follow a story without the list changing under them. Naming the step for each control lets each UI ticket build what it needs and no more.

**What it rules out:** A private story with branches, a private branch (under a shared hub or any other), a branch under a private hub, an admin role beyond the `OPERATOR_EMAIL` account, the admin seeing only the private stories Grok Bot writes, following that filters, reorders, or notifies (superseded for stories on 2026-12-13: a followed story sorts first, [NEWS-405](#2026-12-13--followed-stories-sort-first-news-405)), a hide control that is not built in its named step, and treating any per-user question as still open.

## 2026-11-23 — The ingest contract: retries, private stories, and the Morning cards (NEWS-228)

**Decision:** Phil chose these on 2026-11-23 for the ingest contract step of the [UI build sequence](ROADMAP.md#ui-build-sequence-2026-11-16). The contract itself is documented in [INGEST.md](INGEST.md).

- **One route.** Grok Bot posts every kind of item to `POST /api/ingest`, one item or a batch of up to 100, each with a `kind`. A batch answers with one result per item, and one bad item does not stop the others. A token-only read-back, `GET /api/ingest/<kind>/<id>`, lets Grok Bot check what the site holds.
- **The token.** One `INGEST_TOKEN` in the env file, sent as a Bearer token and compared in constant time. With no token, or no database, the route answers 503 and the server still starts.
- **Ids and retries.** Each post carries its own id: 1 to 200 letters, digits, `.`, `_`, `:` or `-`. A story post creates the story or replaces its own fields. Entries, Breaking items, CFP items, and Morning items are fixed once stored: the same id with the same content changes nothing, and with different content it is refused (409). The CFP footer is keyed by its day and replaced by a new note.
- **What a story post carries.** A story post may carry its sources, tags, categories, next dates, panels, and links to related stories. Each nested row is created or updated by its own id, and nothing is deleted by leaving it out of a later post. Categories are named by id and must already exist. Entries are posted on their own and carry their tags inline as a slug and a name, which are added to the story's tags when new.
- **How an update is sent.** Labels and other fixed values are sent in the lowercase form the database stores. A headline is up to 200 characters, an update has up to 10 change bullets of up to 280 characters, and up to 20 tags. An update may have no body. A citation that names one of the story's sources may leave out its URL and label, which are copied from that source (its URL, which may be empty, and its outlet).
- **Times.** A time may also use a lowercase `z`, an offset without a colon (`-0500`), and a space or a lowercase `t` between date and time. A time with no zone is still refused.
- **Errors.** A missing reference answers 422, a clash with a stored row 409, and a broken rule 422, each with a reason and no SQL text.
- **The Morning cards.** This step defines and checks the data behind the four Morning cards: the Weather grid (dates, and a high and low per location per day, with an optional now line, note and alert) and the Market figures (quotes and short notes), shaped from the Round 2 mockup, plus the OSINT card's Watch line. A BLUF card carries no data. The Morning block on the dashboard is built with the home shell step, not here.
- **Private stories.** A story post makes a story private by naming its owner's user id (`ownerUserId`). The id must be an existing account; a disabled account still has an id and is accepted. A later post may change the owner or clear it, which makes the story shared. The refusals from the [2026-11-20 entry](#2026-11-20--sign-in-cut-over-account-creation-read-markers-and-private-hubs-news-254) stay: no private branch and no branch under a private hub. A hub that has branches cannot be made private either, since its branches would then sit under a private hub.
- **Breaking items about a private story** are accepted, and are hidden from other users. The hiding is built with the Breaking block step.

This answers three of the questions left open in [2026-11-16 — Per-user follow/hide and private stories](#2026-11-16--per-user-followhide-and-private-stories-news-252): a private story can later be made shared, Breaking items that point at a private story are hidden from other users, and how a post marks a story private (by user id). That entry stays as the record of what was written then. Its other questions stay open: whether a private story can have branches or a private branch can sit under a shared hub, whether Phil, as Grok Bot's operator, sees other users' bot-written private stories in the site, what following a story or topic changes, and which steps build the follow/hide controls. Grok Bot, and Phil as its operator, can read every private story the bot writes through the read-back. This also moves the Morning block out of [NEWS-228](https://informedcrew.atlassian.net/browse/NEWS-228) and into the home shell step.

**Why:** Grok Bot retries posts when a network call fails, so a retry has to be safe, and a story's status, Now line, and next check change over time while an update, once posted, should not. One route with a kind per item is what the 2026-11-16 ingest entry asked for, and batches keep the one-time backfill to a few requests. Refusing unknown fields and naming the field that is wrong lets the Grok Bot skill find its own mistakes. A user id cannot be mistyped into another person's account the way a display name can. Checking the Morning data here means the UI step can draw the cards without guarding against any shape.

**What it rules out:** A separate route per kind, a post without its own id, the site making ids for posted items, changing a stored update, Breaking item, CFP item, or Morning item in place, deleting a story's nested rows by leaving them out of a post, a story changing its role or hub through a re-post, Grok Bot creating categories, naming a private story's owner by email or display name, a time with no zone, SQL text in an error, building the Morning block in this step, and treating the questions still open above as answered.

## 2026-11-20 — Sign-in cut-over, account creation, read markers, and private hubs (NEWS-254)

**Decision:** Phil chose these on 2026-11-20 for the users and read markers step of the [UI build sequence](ROADMAP.md#ui-build-sequence-2026-11-16).

- **Sign-in.** `POST /api/login` takes an email and a password, checked against the accounts in the Postgres store. Until the new sign-in screen ships, a request with only a password is still checked against `MVP_PASSWORD` or `MVP_PASSWORD_HASH`, so the Topics form keeps working. When `OPERATOR_EMAIL` in the env file names an account, that sign-in is the operator's account, and a missing or disabled operator account is refused. Without `OPERATOR_EMAIL` the session has no account, as before. The step that ships the new sign-in screen removes the password-only path.
- **Without the database.** When the env file does not configure Postgres, accounts are off: email sign-in answers 503 and the password works as before. A database that cannot be reached does not stop the server: email sign-in answers 503 until it is back, the password-only sign-in signs in with no account, and a session that names an account is trusted for that request. When the database answers, a disabled account, or one whose password changed since that sign-in, is signed out on its next request. A password-only session made while the operator lookup failed is looked up again on later requests: it becomes the operator's session, or is signed out when that account is missing or disabled. The server gives up on a database connection after a few seconds, and after any failed lookup it answers at once, as unreachable, for a few seconds before trying again.
- **Account creation.** Accounts stay invite-only. The operator makes them with a command-line script (`npm run users --prefix mvp/server`): add, list, disable, and set password. A new password is generated and shown once unless one is piped in. Setting a new password signs out every session made with the old one. There is no command to re-enable a disabled account yet. There is no sign-up page and no invite link.
- **Read markers.** `read_up_to` is a UTC time, the newest item the reader has read, and it only moves forward. A story tracker names its story. CFP and Weather are one tracker each per user. `last_opened_at` is kept beside it.
- **Private stories.** Until the open branch questions in the [per-user entry](#2026-11-16--per-user-followhide-and-private-stories-news-252) are decided, only a hub can be private, and a branch cannot sit under a private hub. The store refuses both, and the database refuses a private branch.
- **Schema version.** The dashboard schema records its version in one row (`dashboard_schema_version`). Version 3 is this step. A change to `schema.sql` bumps the version, and a test pins the file to it.

This supersedes one sentence of [2026-11-16 — Multi-user accounts with per-user read state](#2026-11-16--multi-user-accounts-with-per-user-read-state-news-238): accounts do not fully replace the single operator password when this step ships. The password-only sign-in stays, as the operator's account, until the new sign-in screen ships. The rest of that entry stands, and it stays as the record of what was written then. The open questions in the per-user entry stay open.

**Why:** The Topics form sends only a password, and the sign-in screen is UI work for a later step, so removing the password now would lock the operator out of Kite. Keeping the server up without the database keeps `npm run dev` working on a machine with no Postgres, as [AGENTS.md](../AGENTS.md) requires. A script is the least to build for invite-only accounts while there are no screens. A forward-only time keeps a "read up to" line from jumping back when two devices report out of order. Refusing private branches for now is easy to loosen later and leaves no rows to undo.

**What it rules out:** Open sign-up, invite links before a screen for them, an unknown email answered differently from a wrong password, a new password that leaves older sessions signed in, keeping the password-only sign-in after the new sign-in screen ships, the server refusing to start because the database is down, a read marker that moves backward, more than one CFP or Weather marker per user, a private branch or a branch under a private hub before Phil decides, and changing `schema.sql` without bumping its version.

## 2026-11-16 — Per-user follow/hide and private stories (NEWS-252)

**Decision:** Stories, topics, and trackers stay shared by default. Each user can follow or hide stories and topics. Follow and hide are stored per user and change only what that user sees. A story can also be private to one user, its owner. In the site, a private story is shown to its owner and to no other user, apart from the operator question still open below. A story with no owner is shared. A private story is written in one of two ways: Grok Bot writes it through the [ingest contract](#2026-11-16--grok-bot-posts-through-one-ingest-contract-with-no-page-scraper-news-238) and names the owner in the post, or a user writes it in the site. Grok Bot, and Phil as its operator, can see every private story the bot writes. Whether Phil also sees them in the site is still open. Topics stay one shared search and triage pipeline. Following or hiding a topic filters what that user sees and does not start a search or triage run of its own.

This supersedes three parts of [2026-11-16 — Multi-user accounts with per-user read state](#2026-11-16--multi-user-accounts-with-per-user-read-state-news-238): the sentence in its Decision that says stories, topics, and trackers are shared by all users (they are now shared by default, and a story can be private), the sentence that leaves anything besides read state undecided, and the item in What it rules out that rules out per-user stories, topics, or trackers before Phil decides. The rest of that entry stands, including invite-only accounts and read state stored per user. That entry stays as the record of what was written then.

Where it lands in the [UI build sequence](ROADMAP.md#ui-build-sequence-2026-11-16): the users and read markers step adds the follow/hide table and the optional story owner, the ingest contract step adds how a post marks a story as private, the home shell step filters the Developing list by hide and owner (what following changes is still open, below), and a new step adds writing a private story in the site. The Round 2 mockup has no screen for that, so the step waits on a mockup from Phil.

Still open, and not decided here:

- Whether a private story can have branches, and whether a private branch can sit under a shared hub.
- Whether a private story can later be made shared.
- Whether Breaking items that point at a private story are hidden from other users.
- Whether Phil, as Grok Bot's operator, sees other users' bot-written private stories in the site, or only outside it.
- What following a story or topic changes for that user, since shared stories and topics show unless hidden.
- Which steps build the controls a user clicks to follow or hide, and which step applies topic follow/hide.

**Why:** Phil decided on 2026-11-16. Shared stories keep one copy of each story for every reader, and follow/hide lets each reader trim the dashboard without changing what anyone else sees. Private stories give a user a place for a story that is theirs alone. Keeping topics as one shared pipeline means follow and hide add no search or AI cost.

**What it rules out:** Per-user copies of shared stories, a search or triage pipeline per user or per follow, a private topic, a private story shown in the site to any user other than its owner (apart from the operator question still open above), Grok Bot posting a private story without naming its owner, building the in-site writing screen before Phil supplies a mockup, and treating the open questions above as answered.

## 2026-11-16 — Kite is retired and the default dev path will change (NEWS-238)

**Decision:** The new UI replaces Kite. It is built in the shell app (`apps/web`), and `apps/kite` is removed once its remaining pages are ported or dropped. What happens to each thing Kite serves today:

| Kite serves today | Decision |
|---|---|
| Brief routes by date and category (`/latest`, dated batches, category pages) | Dropped. The dashboard home and the story pages replace them. |
| `/topics` | Ported to the shell. |
| `/filtered` | Ported to the shell, reached from the My topics block on the dashboard. |
| `/feedback`, `/transparency`, `/about`, `/contribute` | Dropped. |

The table covers the shell's copies too. When the image is served, the shell already serves the Brief at `/latest/…` (`apps/web/src/routes/latest/`). Those shell routes are dropped in the topic stories page step of the sequence, the same step that moves the Brief off `/`. Kite's copies go with `apps/kite` in the remove-Kite step.

The topic Brief is kept. It already lives in the shell, and it moves from `/` to a page per topic, opened from the My topics block. Its Like and Not relevant buttons stay with it. Only the separate `/feedback` list page goes.

The default dev path changes. `npm run dev` becomes `mvp/server` plus the shell when the remove-Kite step of the [UI build sequence](ROADMAP.md#ui-build-sequence-2026-11-16) ships. Until that step merges, `npm run dev` is unchanged (`mvp/server` plus Kite), and [AGENTS.md](../AGENTS.md) still lists it as a product invariant. The remove-Kite step updates `AGENTS.md`, `CLAUDE.md`, the README, and the route map in the same change. This entry is the product decision that step needs. It does not change the dev path by itself.

[NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) are superseded by full removal. [NEWS-139](https://informedcrew.atlassian.net/browse/NEWS-139) and [NEWS-56](https://informedcrew.atlassian.net/browse/NEWS-56) are no longer needed. [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170) stays the umbrella. Their Jira status is not changed here. The MIT attribution in `NOTICE` and `THIRD_PARTY.md` stays while any code derived from Kite remains in the shell, and it is checked before anything is removed. The CI workflow edit that drops the Kite jobs goes to Cursor.

This supersedes the part of [2026-10-23 — The SPA lives in this repo](#2026-10-23--the-spa-lives-in-this-repo) that has the shell replace Kite one view at a time with each view matched first. That bar still holds for the pages that are ported: Kite keeps serving Topics and the filtered-out view until the shell versions ship with their own tests. It does not apply to pages that are dropped. It also supersedes the standalone `/feedback` list page in the [2026-11-05 feedback entry](#2026-11-05--feedback-list-citation-links-and-the-stubbed-end-to-end-check-news-192). Those entries stay as the record of what was written then.

**Why:** Phil decided on 2026-11-16 to stop using Kite. The Round 2 mockup is the product, and it has no Kite Brief, Feedback, Transparency, About, or Contribute page. Keeping a second UI app means two test suites and two builds for pages nobody will open. `apps/kite` is 754 tracked files with 336 unit tests, and nearly all of the 60 end-to-end tests are in the Kite smoke spec. Coverage moves to shell tests as each page is ported.

**What it rules out:** Building new UI in `apps/kite`, porting the Feedback, Transparency, About, or Contribute pages, keeping the shell's `/latest/…` routes after the Brief moves to a page per topic, changing `npm run dev` before the remove-Kite step, deleting `apps/kite` before Topics, the filtered-out view, and the per-topic Brief page are in the shell, removing the MIT attribution without that check, and Claude editing `.github/workflows` for the removal.

## 2026-11-16 — SDD tickets may be built inline in a Claude session (NEWS-238)

**Decision:** An SDD ticket may be built in a Claude session (claude.ai or Claude Code) or in Cursor. Phil picks per ticket, by where he has usage to spare. In a Claude session the default is to build the plan's tasks inline in the main model, then have one fresh sub-agent review the whole branch before the pull request opens. A sub-agent per task is used only for a wide ticket with separate parts, and Phil chooses that per ticket. This is the one exception to [NEWS-179](https://informedcrew.atlassian.net/browse/NEWS-179), which says Approach: SDD dispatches every task through an implementer sub-agent. NEWS-179 still applies in Cursor and everywhere else. Either way the plan is written under `.cursor/plans/` and the `subagent-driven-development` ledger is kept, so a ticket can move between Claude and Cursor midway. The rules are in [CLAUDE.md](../CLAUDE.md#sdd-in-a-claude-session). The skill cheat sheet in [AGENTS.md](../AGENTS.md) still describes the sub-agent-per-task default and is not changed here. No product behavior changes.

**Why:** Phil's priority is being able to run an SDD ticket with either tool. A fresh sub-agent per task and per review costs a new context each time, which works against keeping Claude usage under about half. One independent review of the whole branch keeps a second set of eyes on the work, and the shared plan and ledger keep the handoff between tools possible.

**What it rules out:** Inline SDD in Cursor, skipping the final whole-branch review, a Claude session that keeps no plan file or ledger, the builder reviewing its own branch as the final review, and reading this as a change to TDD tickets, which still go through GitHub Issues and the `@claude` action.

## 2026-11-16 — Grok Bot posts through one ingest contract, with no page scraper (NEWS-238)

**Decision:** One authenticated ingest contract takes everything Grok Bot sends to the site: stories, story updates, Breaking items, CFP items, and Morning items. Grok Bot uses the same contract for the one-time backfill of the stories it already tracks and for its ongoing posts. This widens [NEWS-228](https://informedcrew.atlassian.net/browse/NEWS-228) beyond Morning items.

- A story update carries a time or a date range, a headline, one label from the [fixed list](#2026-11-16--status-labels-are-a-fixed-list-news-238), tags, short change bullets, and its sources.
- Each post carries its own id, so a retry cannot create a duplicate. Sending the same story twice changes nothing.
- Bots authenticate with a token held in the env file. That token is separate from user sign-in.
- Weather and market posts carry structured data, not only a text body.
- A Grok Bot skill formats and labels each post. The skill lives with Grok Bot, outside this repo.
- X data stays with Grok Bot's bird API for now. The site needs no X adapter.
- Until Grok Bot posts, two real stories written by hand in the v2 shape serve as fixtures.

The Round 2 mockup controls what the story screen shows. The dossier blocks on Grok Bot's static pages are not carried over: the events table, the claims tracker, the 5W1H table, evidence tiers, background sections, key actors, and the analyst note.

**Why:** The static pages are long dossiers. They hold more than the mockup shows and less structure than it needs, so a scraper would guess at headlines, labels, and tags. Grok Bot already holds the stories and can send them in the structured shape. One contract for backfill and for ongoing posts means one thing to build, test, and secure.

**What it rules out:** A scraper or importer for the static pages, a separate backfill path, a separate endpoint per stream, bot access through a user account, an X adapter in the site for now, building the Grok Bot skill in this repo, and carrying the dossier blocks into the story screen.

## 2026-11-16 — Status labels are a fixed list (NEWS-238)

**Decision:** Every label is one of a fixed set of values. The allowed values live in the schema. The tone (the color a label is drawn in) lives in UI code. There is no Debunked label and no Rumor label.

| Used on | Value | Tone |
|---|---|---|
| Entries and Breaking | Official ruling | Green |
| Entries and Breaking | Official | Green |
| Entries and Breaking | On record | Green |
| Entries and Breaking | Reported | Neutral |
| Entries and Breaking | Working | Amber |
| Entries and Breaking | Single outlet | Amber |
| Entries and Breaking | Claim · no new evidence | Amber |
| Entries and Breaking | Claim · no evidence shown | Amber |
| CFP items | Working | Amber |
| CFP items | Unconfirmed | Red |
| CFP items | Confirmed | Green |
| Story status | Developing | Amber |
| Story status | Active | Red |
| Story status | Stalled | Neutral |
| Story status | Waiting | Neutral |
| Story status | Closed | Neutral (NEWS-404) |
| Story role | Hub, Branch | Neutral |
| Morning kind | BLUF, Weather, Market, OSINT | No tone |

What each entry and Breaking label means. The Grok Bot skill applies these definitions when it labels an update.

| Label | Meaning |
|---|---|
| Official ruling | A court or official body decided something |
| Official | An official act, record, or filing |
| On record | A named person said it publicly and verifiably |
| Reported | Reported by two or more outlets with separate sourcing |
| Single outlet | Only one outlet has it |
| Working | Reported, but a key element is still being checked |
| Claim · no new evidence | A repeated allegation with nothing new behind it |
| Claim · no evidence shown | An allegation with no public evidence at all |

Mapping from the values on Grok Bot's static pages. The static pages mostly record a verdict on a claim. These labels record the basis for an update, so some values map to more than one label.

| Static page value | Where it appears | Maps to |
|---|---|---|
| Court order | Timeline tag | Official ruling |
| Court record, Court filing, Court docket, County record, House record | Timeline tag | Official |
| DOJ statement, official statement, Letter text (official) | Timeline tag | Official |
| Truth Social, Video, Self-reported | Timeline tag | On record |
| Reported, Reported record | Timeline tag, strength | Reported |
| Partisan, forum | Timeline tag | Claim · no evidence shown |
| Confirmed | Claim status, strength | Official, On record, or Reported, by what confirms it |
| Working | Claim status | Working |
| Partly reported, single-source | Strength | Single outlet |
| Unconfirmed | Claim status | Single outlet if one outlet reports it; otherwise Claim · no evidence shown |
| Contested | Strength | Working |
| Debunked | Claim status | No label of its own. Label by the basis of the refutation (Official or Reported); the headline says the claim was refuted |
| Documented fact | Evidence tier | Official |
| Official finding | Evidence tier | Official ruling |
| Official allegation | Evidence tier | On record, with the caveat kept in the text |
| Reported, unnamed sources | Evidence tier | Reported, or Single outlet if only one |
| Partisan claim | Evidence tier | Claim · no evidence shown, or Claim · no new evidence when repeated |
| Rumor | Evidence tier | Claim · no evidence shown |
| Developing (slow-moving; weekly checks) | Story status | Developing; "weekly checks" goes in the cadence field |
| Working | Branch status | Developing |
| Source group names | Sources | Kept as written; groups are free text per story |

**Why:** The mockup draws a small set of labels, each with one color. Free-text labels would drift between posts, and the reader could not learn what a color means. A label says what an update rests on, which fits the standing rule in [AGENTS.md](../AGENTS.md) that the product shows status and evidence, not verdicts. The two claim labels stay separate because they are different cases: a repeated claim with nothing new, and a claim with no evidence at all.

**What it rules out:** Free-text labels, a Debunked label, a Rumor label, a Verified badge, a label a post invents, merging the two claim labels, and storing the tone in the database.

## 2026-11-16 — Multi-user accounts with per-user read state (NEWS-238)

**Decision:** The site has several users. Accounts are invite-only, with one password each. Read state is stored per user, on the account: which entries a reader has scrolled past on each tracker (stories, CFP, and Weather), and when they last opened it. It survives a new login and follows the reader to a second device. Stories, topics, and trackers are shared by all users. Whether anything besides read state becomes per user is undecided, and shared is the default until Phil chooses. Times are stored in UTC and shown in each viewer's local zone.

This is accounts only. There are no organizations, tenants, or roles, so the [AGENTS.md](../AGENTS.md) rule against multi-tenant orgs on the live path stands. The accounts live in the Postgres store ([2026-11-14 — Postgres is the data layer](#2026-11-14--postgres-is-the-data-layer-news-224)). They replace today's single operator password when the users and read markers step of the [UI build sequence](ROADMAP.md#ui-build-sequence-2026-11-16) ships. Sign-in is unchanged until then.

**Why:** Phil said on 2026-11-16 that the site will have multiple users. The +N counts, the "read up to" line, and the "you last opened" divider ([2026-11-12 — Each tracker has its own +N new count](#2026-11-12--each-tracker-has-its-own-n-new-count)) only mean something per reader. Keeping the markers on the account, not in the browser session, is what lets a count stay cleared on the next login.

**What it rules out:** One shared password for everyone, open sign-up, read state shared between users, read state kept only in the browser or the session, per-user stories, topics, or trackers before Phil decides, organizations, tenants, or roles, and storing times in a local zone.

## 2026-11-15 — Claude follow-up pushes use the Claude app token (NEWS-237)

**Decision:** A push from `claude-build` authenticates as `claude[bot]`, including a follow-up after an `@claude` comment on an open pull request. Checkout does not persist the workflow token (`persist-credentials: false`). `scripts/stage-claude-checkout-auth.mjs` removes any `includeIf.gitdir` authorization header and puts the workflow token on the origin URL so the action can still fetch. The action then replaces that URL with its own app token. No `github_token` input, no personal token, and no new secret. The commit author email uses Claude's user id `209825114` (`209825114+claude[bot]@users.noreply.github.com`, as on `ee87d60`), not the action default `41898282` (`github-actions[bot]`). That id is the author, not the pusher. The pusher is the token on origin after the action rewrites it. Triggers stay one job per mention. `claude-review` still listens only to `pull_request`. `github-actions[bot]` stays on that job's allow-list until a live follow-up push shows the actor is `claude[bot]`.

**Why:** `actions/checkout@v7` stores the workflow token in an `includeIf.gitdir` file. `claude-code-action@v1` (commit `f3b070c`, 2026-11-13) only clears `include.path`, so `git push` stayed `github-actions[bot]`. GitHub then created CI, Claude Review, and PR title runs with that actor and zero jobs. Seen on PR #284 head `8ee917e` (CI run 43771976923) and PR #286 head `7918202`. The first pull request still ran checks because `gh pr create` uses the app token, so the opened event is `claude[bot]`. This is what makes the [2026-11-04](#2026-11-04--claude-follow-up-commits-are-claudebot-and-claude-may-edit-its-own-pr-news-193) push path actually use that token.

**What it rules out:** A personal access token, passing the workflow token into the action as its token input, a second Claude job, making `claude-review` respond to `@claude`, and dropping `github-actions[bot]` from the review allow-list in this change.

## 2026-11-15 — Release validation uses the CI Postgres service (NEWS-234)

**Decision:** Pre-Release Validation is one workflow, [`.github/workflows/pre-release-validate.yml`](../.github/workflows/pre-release-validate.yml). Release calls it before semantic-release. It runs `npm test` with the same Postgres 16 service as CI: `postgres:16-alpine`, dummy user `informed_news`, password `ci-dummy`, database `informed_news_test`, `INFORMED_NEWS_TEST_DATABASE_URL`, `INFORMED_NEWS_TEST_ALLOW_ROLE_PROVISION=1`, and the PostgreSQL client. A pull request that changes that workflow or `release.yml` runs it with contents read. semantic-release, the release deploy key, and the Release job permissions stay in `release.yml` and still run only on a push to `main`. `ci.yml`'s job and check names are unchanged (only a cross-reference comment is added), so the required checks stay **MVP build & typecheck** and **PR title**.

**Why:** A composite action cannot declare a service container. Moving the CI job into this workflow would risk those required check names. After the Postgres store tests landed, Release validation failed on every main push, so semantic-release did not run.

**What it rules out:** Skipping or loosening `npm test`, putting the release deploy key on the shared workflow, and renaming the CI checks.

## 2026-11-15 — QA has its own Postgres role (NEWS-233)

**Decision:** QA logs in as `informed_news_qa` and owns `informed_news_qa`. QA cannot `CONNECT` to `informed_news` or to the `postgres` maintenance database, so Postgres refuses QA on the live database. `template1` keeps `PUBLIC` `CONNECT`. `PUBLIC` `CONNECT` on `postgres` is revoked, and `informed_news` gets an explicit `CONNECT` grant on it. The live role keeps `CONNECT` on `informed_news`. `instanceGuard` stays fail-closed and also refuses QA when `POSTGRES_USER` is `informed_news`. The QA password is read from `INFORMED_NEWS_QA_PASSWORD` by `scripts/provision-qa-role.sh` and is not echoed. After that it lives only as `POSTGRES_PASSWORD` in `/opt/informed-news/qa.env` with `POSTGRES_USER=informed_news_qa`. The live `.env` and `postgres.env` do not hold it. The script is rerunnable on the existing volume and on a fresh volume. Init scripts are not used. Applying it on the VPS waits for Phil's approval. This change does not edit the server and does not delete the server `.env`.

**Why:** After the 2026-11-14 layout, `qa.env` used the live role and password, so only `instanceGuard` kept QA off `informed_news`.

**What it rules out:** QA using the live role, storing the QA password in `postgres.env` or the live `.env`, a provision command that echoes the password, a non-superuser other than `informed_news` connecting to the `postgres` database, and deleting the server `.env`.

## 2026-11-14 — informed-news-db belongs to neither Compose project (NEWS-232)

**Decision:** Network `informed-news-db` is external. Create it once with `docker network create informed-news-db`. Live `docker compose down` does not remove it, and QA `docker compose down` does not remove it either, so either project can be torn down while the other stays attached. The VPS already has this network. Do not create a second one. This change does not edit the server, does not edit the server env file, and does not delete it. Applying it on the VPS waits for Phil's approval.

**Why:** The live project owned the network, so `docker compose down` tried to remove it and failed while the QA app was still attached.

**What it rules out:** A project-owned database network, `down` removing `informed-news-db`, and a separate QA database network.

## 2026-11-14 — QA compose cannot start Postgres (NEWS-231)

**Decision:** The QA Compose project does not include a Postgres service. `docker compose -p informed-news-qa up postgres` exits with `no such service: postgres`. A bare QA `up` still starts no Postgres. `COMPOSE_PROFILES=informed-news-postgres` and `COMPOSE_PROFILES=informed-news-qa-postgres` do not add one. Live Postgres still starts only when `COMPOSE_PROFILES=informed-news-postgres` on project `informed-news`. QA still uses database `informed_news_qa` and `instanceGuard` still refuses `informed_news`. Live includes `compose.postgres.informed-news.yaml`. QA includes `compose.postgres.informed-news-qa.yaml`. Only those two project names are supported. Any other name fails because its include file is missing. This supersedes the sentence in the 2026-11-14 QA database entry that said naming `postgres` starts a second Postgres. It also supersedes item 4 of the 2026-11-11 isolated QA instance entry, which said there is no second compose file. There is still no compose override file. Those entries stay as the record of what was written then. Before the first QA start, `docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa config --services` must print only `app`. This change does not edit the server, does not edit the server env file, and does not delete it.

**Why:** A profile hides Postgres from a bare `up`, and Compose still starts a service when the command names it. The QA project includes an empty file instead of the live Postgres file, so the service is not there to start.

**What it rules out:** A second Postgres container for QA, a QA profile that starts Postgres, and editing the server or the server env file in this change.

## 2026-11-14 — QA uses the live Postgres, and the container env is Postgres-only (NEWS-230)

**Decision:** QA joins network `informed-news-db` and uses database `informed_news_qa`. `instanceGuard` still refuses `informed_news`. Postgres starts only under the project profile `${COMPOSE_PROJECT_NAME}-postgres`. Live sets `COMPOSE_PROFILES=informed-news-postgres`. A QA `up` does not start a second Postgres unless the command names `postgres`. The Postgres container's env file is `/opt/informed-news/postgres.env` (mode `600`, owner `root:root`) and holds only `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`. It does not receive the app env file. Copy the three lines exactly as written in the live `.env`, including any quotes or `$$`. Compose reads `postgres.env` with the same `$` rules, so the value is unchanged. The server `.env` is `root:root` mode `600`. This corrects the owner in the 2026-10-31 private-network entry, which said `deploy:deploy`. That entry stays as the record of what was written then. This change does not edit the server, does not install `pg_dump` cron, and does not wire the dashboard store.

**Why:** Postgres is already running on the VPS with both databases. The compose file now separates the Postgres container env from the app env so Compose does not expand secrets in database values, and QA can share the live database host without starting another container.

**What it rules out:** A second Postgres container for QA, passing the full app `.env` into the Postgres service, printing server env files or rendered compose on the VPS in this repo change, and applying the layout on the server without Phil's approval.

## 2026-11-14 — Postgres is the data layer (NEWS-224)

**Decision:** Postgres is chosen for the new UI records: stories and their dated entries (a hub, or a branch that points at its hub, with sources on the entry), Morning items (BLUF, weather, market, OSINT), and CFP roundup items (one merged list, each item carrying its roundup time). SQLite is not chosen. Supabase is not chosen. This supersedes the data-layer memo's SQLite recommendation and the [2026-11-12 — Data layer is proposed](#2026-11-12--data-layer-is-proposed) entry. That entry stays below as the record of the earlier proposal. The live database name is `informed_news`. QA uses `informed_news_qa` and refuses the live database. The password is `POSTGRES_PASSWORD` in the env file. Compose adds a Postgres container capped at 512 MB, with `shared_buffers` at 128MB, its own volume, and no published port. A nightly `pg_dump` writes `informed-news-YYYY-MM-DD.sql` into the directory the operator passes. That directory is the one that already holds the JSON data tarball, and this repo does not name it. Existing JSON stores under `mvp/data` stay. This change does not stand Postgres up on the VPS.

**Why:** Phil chose Postgres on November 13, 2026, so developing stories, Morning items, and CFP roundups can be queried. The data-layer memo had recommended SQLite on the existing volume. The November 12 note had left Supabase as a proposal through Phil's Vercel account. The JSON files remain the live Brief store until a later ticket reads the new tables.

**What it rules out:** SQLite for these records, calling Supabase, migrating the JSON stores in this change, publishing the database port, putting the password in the repo, standing Postgres up on the VPS without Phil's approval, and inventing the directory of the existing JSON tarball.

## 2026-11-13 — No pull request approval; merges on Phil's ship word

**Decision:** No pull request approval is required. In [`.github/rulesets/main-requires-ci.json`](../.github/rulesets/main-requires-ci.json), `required_approving_review_count` is 0 and `require_last_push_approval` is false. That matches live ruleset 24903925, which Phil changed on 2026-11-13. Merges happen on Phil's ship word, with the required checks (**MVP build & typecheck**, **PR title**) green. The admin bypass is not used for merges. Before merging, confirm the pull request shows as mergeable without the admin bypass.

This supersedes the approval count in [2026-11-01 — main requires a PR, one approval, PR title and build checks; squash by PR title; no bot bypass (NEWS-178)](#2026-11-01--main-requires-a-pr-one-approval-pr-title-and-build-checks-squash-by-pr-title-no-bot-bypass-news-178). A pull request, those two checks, squash-only merges, and the blocks on force-push and deleting `main` stay. The admin role stays a pull-request bypass actor in the ruleset file. Merges do not use it. No NEWS key. [VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction.

**Why:** The checked-in file still required one approval of the latest push. `scripts/apply-repo-settings.sh` would put that old rule back over the live ruleset.

**What it rules out:** Requiring an approving review, merging through the admin bypass, and merging while **MVP build & typecheck** or **PR title** is missing, pending, or red.

## 2026-11-12 — Dashboard home is one screen

**Decision:** The dashboard home is one screen of cards, in this order, top to bottom: a “N trackers have news” line, then Breaking, then Developing stories, then Morning (BLUF, weather, market brief, OSINT brief), then the CFP (Citizen Free Press) roundups, then My topics.

**Why:** The home has to be a one-glance overview. That is the first way the site beats Telegram pings plus developing stories kept as Grok Bot chats and Pages. The reference look is the dark, minimalist dashboards named in [VISION.md](VISION.md).

**What it rules out:** A multi-page home, a different card order, and splitting Morning, CFP, or My topics onto their own first screens.

## 2026-11-12 — Story page is a timeline

**Decision:** The story page is a timeline of dated entries with sources. Hub stories and branch stories are separate cards linked with “part of” links.

**Why:** A developing story is the sequence of updates, and a branch is its own story that still points at the hub. Sources stay on the entry they support.

**What it rules out:** Folding a hub and its branches into one card, and a story page that shows only the latest writeup.

## 2026-11-12 — Each tracker has its own +N new count

**Decision:** Each tracker has its own “+N new” count. The count clears once the reader scrolls past the new entries, not when the story is opened.

**Why:** Opening a story is not the same as having seen the new entries. The count is how the reader sees what changed since they last looked, per tracker.

**What it rules out:** Clearing the count on open, and one shared count across trackers.

## 2026-11-12 — CFP is one merged list

**Decision:** CFP (Citizen Free Press) is shown as one merged list, newest first, with each item’s roundup time on it.

**Why:** The reader needs one list and the time of the roundup on the item, not a stack of separate roundup pages.

**What it rules out:** A separate list per roundup, and hiding the roundup time.

## 2026-11-12 — Morning Telegram messages stay

**Decision:** The morning Telegram messages stay for now, shortened to one line each plus a link into the site.

**Why:** Telegram stays the ping. The long morning text (BLUF, weather, market brief, OSINT brief) lives on the site, and the message points at it.

**What it rules out:** Dropping the morning Telegram messages in this direction, and keeping the long message body in Telegram.

## 2026-11-12 — Telegram deep link opens at the new entry

**Decision:** A Telegram deep link opens at the new entry, with that entry highlighted.

**Why:** The ping names one update. The link lands on that entry so the reader does not hunt for it.

**What it rules out:** Opening the story at the top with no highlight, and a link that only opens the home screen.

## 2026-11-12 — Data layer is proposed

**Decision:** The data layer is **PROPOSED**, not decided. The leading option is Supabase (Postgres) provisioned through Phil's Vercel account, so developing stories, Morning items, and CFP roundups become structured, queryable data. This is pending a design review. Until that review, the live path stays the JSON files under `mvp/data`. Adopting Supabase requires changing the no-Supabase-on-the-live-path invariant in [AGENTS.md](../AGENTS.md). The design review has to decide that explicitly. A passed design review is not permission to wire Supabase in. Phil has to change that invariant first.

**Why:** Those three are the records the dashboard has to query. Today they are not a queryable store: developing stories are not dated entries with sources, Morning items are not stored, and CFP items are articles in the shared JSON file. The review has to settle the store before any migration.

**What it rules out:** Treating Supabase as chosen, calling Supabase from the live path, treating a passed design review as permission to wire it in, moving the app off the VPS in this note, and starting a migration before the design review. Wiring it in also needs Phil to change the no-Supabase-on-the-live-path invariant in [AGENTS.md](../AGENTS.md).

## 2026-11-12 — Feature tickets are on hold

**Decision:** These feature tickets are on hold until the UI build tickets are sequenced. The next wave is the UI build. The order will be proposed separately. The paused tickets are [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201), [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202), [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203), and [NEWS-219](https://informedcrew.atlassian.net/browse/NEWS-219) through [NEWS-223](https://informedcrew.atlassian.net/browse/NEWS-223). Tickets that are not on this list are not on hold, including new Epic K intake. Agents still ask Phil before picking anything outside the dev-tooling queue or Epic K intake. Dev-tooling [NEWS-139](https://informedcrew.atlassian.net/browse/NEWS-139), [NEWS-128](https://informedcrew.atlassian.net/browse/NEWS-128), and [NEWS-121](https://informedcrew.atlassian.net/browse/NEWS-121) are not on hold from this decision. This pauses [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) as the product next. Earlier entries that call it the product next are superseded on that point. The list order in [ROADMAP.md](ROADMAP.md) is unchanged. This hold is the recorded exception to the header rule that a binding change updates Jira in the same change.

**Why:** The Nov 12 UI direction changes what gets built next. Starting the current feature queue would build the old sequence.

**What it rules out:** Starting the paused tickets, [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201), [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202), [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203), and [NEWS-219](https://informedcrew.atlassian.net/browse/NEWS-219) through [NEWS-223](https://informedcrew.atlassian.net/browse/NEWS-223), before that sequence is proposed. It does not close those tickets, it does not change their Jira status, and it does not reorder the existing list in [ROADMAP.md](ROADMAP.md). Until that sequence is proposed, this hold overrides the Jira-wins rule for these tickets. Do not start them because Jira says To Do, and do not rewrite [ROADMAP.md](ROADMAP.md) to match that To Do status.

## 2026-11-12 — Brief refresh banner (NEWS-218)

**Decision:** The Brief status line and signed-in Refresh button follow these four choices. This does not replace [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) as the product next.

1. **Version source.** The banner version is the root `package.json` `version` (semantic-release, currently the 0.41.0 release). It is not `mvp/server/package.json` (`0.0.1`) and not an env var. The server walks parent directories from this module until it finds `package.json` whose `name` is `informed-news`. The final image copies that root file to `/app/package.json` so the walk finds it. Before that copy, the image contained only the workspace manifests. That copy is the version file only. It is not a live-deploy change and it contains no secrets.
2. **Status shape.** Extend `GET /api/brief/overview`. Do not add a route. The Brief already loads that response with `cache: 'no-store'`, and `refresh.last` is already the last fetch. Add `version` (string), `keysOn` (boolean), and `signedIn` (boolean from `req.session?.authenticated === true`). Set `Cache-Control: private, no-store` on that response because `signedIn` follows the cookie. Leave `buildBriefOverview` itself unchanged so its unit fixture stays the layout contract; the route adds the three fields around that object.
3. **Keys on, without values.** `keysOn` is true only when `currentProviderConfig` reports both `typesafe` and `ollama` (non-empty trim of `TYPESAFE_API_KEY` and `OLLAMA_API_KEY`). One missing or blank key is off. The JSON boolean is the only key fact that leaves the server. Never log or return the values. The fetch handler is unchanged: a raw `POST /api/fetch` is still the same handler. The button does not call it when keys are off, which is what “no provider calls” means for QA Bot.
4. **Unstyled `/` (investigated, not fixed here).** `/` is the shell Brief. `/topics` is Kite. They are not the same page. A production shell build emits `BriefScreen.*.css` at `shell/_app/immutable/assets/…`, which the page prefixes to `/shell/_app/…`. `shellOwnsPath` already owns that prefix, and the shell-build test already proves `/shell/_app` assets are served by the shell handler. The stylesheet sets `font-family: system-ui` on `.screen` and does not style the header buttons, so those buttons stay the browser default next to Kite’s Topics page. That is a visual gap, not a shared asset or route bug. This change does not restyle it. The PR body proposes a follow-up. It is not filed in Jira.

**Why:** QA Bot needs the app version, whether both provider keys are on, and how the last fetch ended, and it needs to start one fetch from the Brief. A second status route would duplicate `GET /api/brief/overview`. Key values must not leave the server. The unstyled header buttons are a visual gap on the shell Brief, separate from the Kite Topics page.

**What it rules out:** A second version source (`mvp/server/package.json` or an env var), a new status route, returning key values, a keys-off rejection inside `POST /api/fetch`, and restyling the shell Brief in this change. It does not replace [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) as the product next.

## 2026-11-11 — Isolated QA instance (NEWS-216)

**Decision:** Run a second Compose instance of the same image for QA. The app stays one password per instance. QA does not add a second password, a role, or a per-user store on the live instance. The QA instance has its own env file (bcrypt hash and `SESSION_SECRET`), data volume, localhost port, Tailscale Serve HTTPS port, and session cookie name. The QA store starts empty. The QA scheduler stays off (`REFRESH_INTERVAL_HOURS=off`); refresh only during a capped window. Standing the instance up on the VPS is not part of this change. The steps are in [RUNBOOK.md](RUNBOOK.md).

1. **Volume.** `compose.yaml` names the data volume `${INFORMED_NEWS_DATA_VOLUME:-${COMPOSE_PROJECT_NAME:-informed-news}-data}`. Unset, on the live project `informed-news`, the volume stays `informed-news-data`. `docker compose -p informed-news-qa` resolves `informed-news-qa-data` and does not mount the live volume. The QA env sets `INFORMED_NEWS_DATA_VOLUME` to `informed-news-qa-data`, not `informed-news-data`. Compose does not reject an override that names the live volume; the runbook forbids that setting.
2. **Cookie.** `SESSION_COOKIE_NAME` defaults to `mvp_session` when unset or blank. QA sets `mvp_qa_session`, so a login on the QA URL does not replace the live cookie. Browsers ignore the port on the same hostname.
3. **Credentials.** Only the bcrypt hash goes in the QA env file (`/opt/informed-news/qa.env`, mode 600, hash single-quoted). The plaintext password is not written into the repo, the pull request, or CI logs.
4. **Same compose file, separate image tag.** There is no second compose file and no override file. QA is built as `informed-news:qa`. A QA `docker compose up --build` must not retag `informed-news:local`, which is the live project's default. The live project, volume, and port stay the defaults when the new variables are unset.

**Why:** QA walks were stalling on the live operator password, which cannot be entered in a group QA room. A second login on the live instance would read and write the operator Brief.

**What it rules out:** A second password or role on the live instance, multi-user or per-user stores, copying live data into QA, a public QA URL, a login rate limit, and creating the QA instance on the VPS in this change. It does not change the live volume name. It does not replace [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) as the product next.

## 2026-11-11 — The running Brief is the SPA at /

**Decision:** This supersedes [2026-10-23 — The running app stays the topic Brief until the SPA](#2026-10-23--the-running-app-stays-the-topic-brief-until-the-spa) as a description of what is running now. That entry stays in place. When the image is served, the running Brief is the SPA at `/`. `npm run dev` is unchanged (`mvp/server` plus Kite, because `WEB_BUILD_DIR` is unset). [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200) (Brief assembly, `/` cutover, one E2E gate) is **Done**. [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170) stays In Progress. Piece (a) is **Done**. Piece (b) is **Done** ([NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200)). Piece (d) is **Done** ([NEWS-195](https://informedcrew.atlassian.net/browse/NEWS-195)). **Current next** is [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) (Story Desk at `/story`; keep `/desk` reserved for Voice / [NEWS-39](https://informedcrew.atlassian.net/browse/NEWS-39)). Kite Brief removal still waits for [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) (remove Kite Brief routes) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) (Kite Brief cleanup, piece (e)). Story Desk, Map, and Signals have not shipped. Topics still drive sources and filtering, there is still no review queue, Jev still scores in triage, and Ollama still writes Brief verbiage for stories that are shown.

The 2026-11-07 bar on marking [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200) Done applied before that change merged. [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200) is Done now. The Story Desk path stays the one already written on [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201): `/story`, with `/desk` reserved for Voice.

**Why:** The 2026-10-23 entry still said the running product, until [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170), is the Kite Brief. The Brief cutover is on main.

**What it rules out:** Treating the served Brief as the Kite Brief, changing `npm run dev`, marking [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170) Done, removing Kite Brief code before [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203), and claiming Story Desk, Map, or Signals have shipped.

## 2026-11-09 — Claude builder pins Sonnet and PR review pins Opus

**Decision:** Philip Clapper approved this pilot on Nov 9, 2026, 9:49 PM ET, for philga7/informed-news only. [VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction. No NEWS key yet.

1. **Builder.** `claude-build` (`.github/workflows/claude.yml`, the `@claude` issue and comment workflow used for Small TDD tickets) pins `--model claude-sonnet-5-5` in `claude_args`. The action version in use is `anthropics/claude-code-action@v1`, which has no `model:` input. The v1 path is `claude_args: --model`. That action installs Claude Code 2.1.322. Claude Code documents `claude-sonnet-5-5` and `claude-opus-5-5` as model ids, and 2.1.322 is newer than the 2.1.284 and 2.1.280 minimums for those two models. `--max-turns` stays 100. Triggers, secrets, and the turn cap are unchanged.
2. **Review.** The existing `claude-review` job (`.github/workflows/claude-review.yml`, `pull_request` opened, synchronize, reopened, and ready_for_review) pins `--model claude-opus-5-5` the same way. It reviews the diff against the acceptance criteria in the linked GitHub issue body and the pull request body first, and does not invent criteria, then checks the pull request against the "When reviewing a PR" checklist in CLAUDE.md. The runner has no Jira access. It posts pull request comments only. It does not edit code, commit, push, approve, or merge. Workflow permissions are `contents: read` and `pull-requests: write`, plus `id-token: write` because the action's default GitHub App token path requires it. `issues: write` is removed. The action's OIDC app token otherwise defaults to contents, pull requests, and issues write (`src/github/token.ts` on `v1`). `additional_permissions` overrides those keys to `contents: read`, `pull_requests: write`, and `issues: read` (`issues: read` is what `gh issue view` needs for the linked issue body). Allowed tools are `Read`, the inline comment tool, `gh pr comment`, `gh pr diff`, `gh pr view`, and `gh issue view`. `Read` is listed because this job sets `prompt` and so runs in agent mode, which does not grant the tag-mode defaults (`Read`, `Glob`, `Grep`, `LS`); the headless SDK denies a tool that is not pre-allowed. Edit, Write, commits, pushes, and merge or review commands are disallowed.
3. **Not automated.** Small TDD tickets build on Sonnet. A big or unsplittable ticket may use Opus (`claude-opus-5-5`) as the builder by setting the model for that run. Fable 5.2 (`claude-fable-5-2`) only if a ticket stalls twice on Opus. Nobody automates that switch. The pilot is to judge review quality over a few pull requests. `github-actions[bot]` is on the review allow-list (`cursor[bot],claude[bot],github-actions[bot]`, never `*`) because a Claude Build follow-up commit was that actor and the review otherwise fails as "Workflow initiated by non-human actor: github-actions (type: Bot)" (PR #257, run 42748052627); this replaces the [2026-11-04](#2026-11-04--claude-follow-up-commits-are-claudebot-and-claude-may-edit-its-own-pr-news-193) bar on adding that bot, and permissions and tools stay read-only. From [2026-11-15](#2026-11-15--claude-follow-up-pushes-use-the-claude-app-token-news-237), a follow-up push is `claude[bot]`. The allow-list entry stays until a live push shows that actor.

This replaces point 2 of the [2026-10-31](#2026-10-31--claude-builds-small-builder-claude-tickets-on-claude-mention-via-github-news-180) decision, which left the builder on the action default and said not to pin a model.

**Why:** Small tickets should stay on Sonnet. Review of the diff against the ticket's acceptance criteria is the place to try Opus, read-only, and see whether the comments are worth it.

**What it rules out:** Leaving the builder unpinned, leaving review on Sonnet, a review that edits or pushes, a review that reads Jira, automating an Opus or Fable builder switch, changing triggers or the 100-turn cap, and copying this split to another repo.

## 2026-11-07 — Brief at / is the shell (NEWS-200)

**Decision:** The three grill answers for the Brief cutover are adopted. Kite Brief code stays in the repo until [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203).

1. **Brief path.** The Brief path is the SPA at `/`. `/latest/…` shared URLs are that same shell. `/shell` stays the placeholder.
2. **Full page load.** Leftover Kite links to Brief URLs are a full page load. Do not teach the Kite router that `/shell` is a batch id.
3. **Parity.** The parity source is the kite-smoke describes: Topic Brief, verdict view, shared links, keyboard, and blur/filter.

The acceptance is kite-smoke parity for keyboard, filters, shared links, the verdict view, blur, and the ported leaves, and it also keeps the reader behaviors already described for the served Brief: on-demand full stories, saved seen marks (including **Mark all as read**), links from a card to its articles, and the last-updated and next-refresh clock. `npm run dev` still serves Kite at `/` only because `WEB_BUILD_DIR` is unset. The image serves those behaviors on the shell.

`npm run dev` is still the server plus Kite vite, because `WEB_BUILD_DIR` is unset there, so local vite still serves Kite at `/` and Kite keeps client-side navigation. Kite full-page-loads `/` and `/latest/…` only when `PUBLIC_SHELL_OWNS_BRIEF=1`, which the image and the hermetic stack set together with `WEB_BUILD_DIR`. There, `/` and `/latest/…` are the shell Brief. Other pages (`/topics`, `/transparency`, `/filtered`, `/feedback`, `/contribute`, `/radar`, and dated batch paths) stay on Kite.

**Why:** The served app should open the shell Brief at `/` with the same topic sections, keyboard, filters, and shared links, without deleting Kite or changing the local dev entry.

**What it rules out:** Teaching the Kite router that `/shell` is a batch id, deleting Kite Brief code in this change, changing the `npm run dev` scripts, marking [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200) Done before merge, and starting [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201), [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202), or [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203).

## 2026-11-05 — SPA Brief foundation harness and express.json on /api (NEWS-194)

**Decision:** Phil authorized the Nov 5 launch prompt after work hours and was not in the implementation session. Each grill answer is the prompt's recommended answer.

1. **Unit tests.** Unit tests live in `apps/web` (`vitest`, `src/**/*.{test,spec}.{js,ts}`, `bun run test:unit`), and CI runs them. Claude leaf ports use `bun run --cwd apps/web test:unit`. `claude-build` installs `apps/web` first. Claude cannot `bun install`.
2. **JSON bodies.** `express.json()` is mounted on `/api` only. Other paths do not parse JSON bodies. `/api` routes still do.
3. **Home route.** The Brief stays at `/` on Kite until [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200). This change does not take `/`.

`$lib/brief` exports Brief card fixtures, `/api/feedback` bodies, less-like-this and remove-seed URLs, and a fetch mock for [NEWS-196](https://informedcrew.atlassian.net/browse/NEWS-196)–[NEWS-199](https://informedcrew.atlassian.net/browse/NEWS-199). No TopicBrief. Hosting stays the VPS and Tailscale. informed-brain stays unattached. No Map or Signals chrome. [NEWS-195](https://informedcrew.atlassian.net/browse/NEWS-195) (Map/Signals nav guard, piece (d)) is **Done**. Phil squash-merged PR #237 as `4664366`. Issue 236 is closed. The guard is on `main`. NEWS-194 does not change the guard. [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170) stays In Progress.

**Why:** Leaf ports need a harness and fixtures, and a global JSON parser would read bodies for shell and Kite pages.

**What it rules out:** Taking `/` in this change, porting TopicBrief, E2E, deleting Kite, Vercel, informed-brain, empty Map/Signals chrome, and letting Claude install dependencies.

## 2026-11-05 — SPA shell framework, hosting, and route split (NEWS-170 piece a)

**Decision:** Phil approved [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170) on Nov 2, chose the five-way split on Nov 5, and said launch piece (a) now. He was not in this session. Each grill question below takes the launch prompt's recommended answer, recorded as Phil's answer. [VISION.md](VISION.md) is unchanged: the running app stays the topic Brief until a later piece replaces that view. This change is the shell only.

1. **Framework.** SvelteKit (Svelte 5) with `@sveltejs/adapter-node`, the same shape as Kite. Phil's answer: SvelteKit, so Brief components, `FeedbackButtons`, and the Brief end-to-end suite port with the least rewrite in piece (b). adapter-node, not adapter-static, because Express already serves Kite's `handler.js` on one port, and a reload has to get the shell page from that handler.
2. **Hosting.** The shell stays on the VPS. Tailscale-only. The same Express serves it on one port. It does not move to Vercel. Phil chose all-VPS on Oct 30. Vercel would need a public path to a Tailscale-only API. Revisit once Briefs reaches parity.
3. **Where it lives.** A new `apps/web` workspace beside `apps/kite`. Kite keeps serving every view that has not moved, including the Brief. The two are routed side by side.
4. **How traffic splits.** Express sends a path the shell owns to the shell build and every other page to Kite, one route at a time. One port. A Kite view is removed only after its replacement passes the same end-to-end suite. That removal is piece (e).
5. **Placeholder.** `/shell` and `/shell/deep`. A minimal shell home and one deep link that survives reload. No Brief UI. The Brief stays at `/` on Kite. No Map, Signals, Finance, Situation, or Listen link.

The shell reads and writes only through the one API (`mvp/server`). This placeholder adds no data path. informed-brain over MCP stays unattached until Phil says go.

Pieces, in order, each its own pull request: (a) this shell; (b) Briefs module parity, blocked by (a); (c) Story Desk at its own link, blocked by (b); (d) a nav test that no Map or Signals route or tab exists, blocked by (a), and it can run beside (b) and (c); (e) remove the Kite Brief view after Phil sees (b). (b) through (e) are not filed in this change.

**Why:** The shell has to exist before Briefs can move, and the framework had to be written down before that code. Kite is already SvelteKit, so piece (b) should not start from a second UI stack.

**What it rules out:** A second repository, Vercel for this shell, adapter-static, taking `/` away from Kite in this change, a Brief UI in the shell, empty Map or Signals chrome, a second API, attaching informed-brain, and removing any Kite view.

## 2026-11-05 — /feedback list, citation links, and the stubbed end-to-end check (NEWS-192)

**Decision:** Ship the Feedback list and the citation links from these grill answers. The launch prompt took every recommended answer (Wednesday 2026-11-04, after 6 PM ET). [VISION.md](VISION.md) is unchanged. `/api/feedback` is unchanged. The triage prompt and `TRIAGE_JEV_BUDGET` (300) are unchanged.

1. **Where the link lives.** In the Brief refresh bar, immediately after Filtered out. One place. The label is Feedback. It is not in the footer and not on Topics.
2. **Edit on the list.** Like and Not relevant use the same toggle, comment box, 500-character counter, Save, and Cancel as on a card. Switching the other choice updates the saved choice and opens the comment box. Edit comment opens that box without changing the choice. The pressed button on the list does not remove the entry.
3. **Delete confirm.** Delete asks inline, “Delete?” with Yes and No, inside the entry. There is no browser confirm dialog.
4. **Citation for a deleted entry.** The advisory reason text stays. The `feedback:<id>` link becomes the plain words “feedback removed”. That check uses the one shared load of saved feedback. There is not a separate request for each citation.
5. **Highlight.** Opening `/feedback#<id>` scrolls that entry into view, focuses it, and marks it briefly. When reduced motion is requested, the mark does not animate and the scroll does not smooth-scroll.
6. **Order and paging.** Newest first, as the list from the server already is. No paging. One entry per story keeps the list small.

**Why:** The store ([NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169)), the prompt citation ([NEWS-190](https://informedcrew.atlassian.net/browse/NEWS-190)), and the card buttons ([NEWS-191](https://informedcrew.atlassian.net/browse/NEWS-191), `a212d92`, PR #233) had no list and no way to open a cited entry.

**What it rules out:** A second link placement, a browser confirm dialog, a request per citation, paging in this change, a server API change, feeding this feedback to News Desk Bot, and any change to [VISION.md](VISION.md).

## 2026-11-04 — Like / Not relevant on Brief cards: card state rules (NEWS-191)

**Decision:** The feedback UI is split: NEWS-191 is part a (buttons and comment box on Brief cards, Claude) and NEWS-192 is part b (`/feedback` page, citation links, E2E, Cursor). [VISION.md](VISION.md) is unchanged. `mvp/server` behavior is unchanged.

1. **Where.** A small component, `FeedbackButtons`, on every expanded Approved card and every Filtered card, next to Less like this. It only calls `/api/feedback`, so it can move to the SPA ([NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170)) as is. No new Kite store, no shared state outside the component file, no new dependency.
2. **One load.** The first card to mount does one `GET /api/feedback`. Every card shares it and matches by `itemId`. If the load fails, the next card to mount tries again. A click waits for that load first, so it never POSTs over feedback it has not seen.
3. **Click rules.** No saved entry: the click POSTs `{ itemId, signal }`. A saved entry with the other signal: PATCH the signal. The active button again: DELETE the entry. Buttons are `aria-pressed` toggles. A failed request leaves the buttons as they were and shows the error in place.
4. **Comment.** Opens after a POST or a switch. Save PATCHes `{ comment }`, Cancel closes with no request. The counter is live and the field stops at 500, the server limit. A server error for a client error (4xx) is shown as is, and the typed text is kept. A 5xx shows a generic line, so server internals stay out of the UI.
5. **Not a mute.** Not relevant never hides a story. Less like this stays the hard mute.

**Why:** The store and routes ([NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169)) and the prompt hint ([NEWS-190](https://informedcrew.atlassian.net/browse/NEWS-190)) had no way to be fed from the Brief.

**What it rules out:** A Kite store for feedback, a second GET per card, DELETE-and-POST to switch a choice, a `/feedback` page or citation links in this change, and E2E in this change.

## 2026-11-04 — Claude follow-up commits are claude[bot], and Claude may edit its own PR (NEWS-193)

**Decision:** Copy kindling's KIN-118/KIN-119 fix ([philga7/kindling PR #45](https://github.com/philga7/kindling/pull/45), merged `907fd00`). The NEWS-193 prompt took the recommended answers (Wednesday 2026-11-04, after 6 PM ET). [VISION.md](VISION.md) is unchanged.

1. **Commit path.** `claude-build` allows Edit, Write, `git add`, and `git commit`. The only pushes allowed are the exact commands `git push origin HEAD` and `git push -u origin HEAD`, with no flags. A bare `git push` is not allowed, and neither is `Bash(git push:*)`. Those two commands push the current branch. If that branch is `main`, the push is rejected by the ruleset below. Neither `claude[bot]` nor `github-actions[bot]` is a bypass actor. Pushes to `main`, force pushes, and remote branch deletes stay disallowed, including a force flag after the remote name, a refspec onto `main`, and `git push --delete`. No personal access token. Follow-up commits go out as `claude[bot]` on the action's app token, so CI and Claude Review run on them. Checkout v7 kept the workflow token in front of that app token; [2026-11-15](#2026-11-15--claude-follow-up-pushes-use-the-claude-app-token-news-237) is what makes the push use the app token. This replaces the part of the [2026-10-31](#2026-10-31--claude-builds-small-builder-claude-tickets-on-claude-mention-via-github-news-180) and [2026-11-01](#2026-11-01--one-claude-mention-starts-only-claude-build-the-builder-runs-node---test-and-bun-scripts-and-opens-its-own-prs-news-184-news-185-news-186-news-187-news-188) decisions that left commit and push on the action wrapper and kept Edit and Write off the allow list.
2. **allowed_bots.** Stays the explicit list `cursor[bot],claude[bot]`. `github-actions[bot]` is not added. Never `*`.
3. **`gh pr edit`.** Allowed on `claude-build` only, as `Bash(gh pr edit:*)`. The own-pull-request and title-and-body limit on `gh pr edit` is advisory. The tool pattern cannot see the pull request number or a later flag such as `--base`, `--add-reviewer`, or `--add-label`. `claude-review` does not get `gh pr edit`. `gh pr merge` and `gh pr review` stay disallowed.
4. **Settings.** No Actions approval setting change in this change. If a post-merge follow-up is still held, Phil decides whether to change the setting.
5. **Guardrails that stay.** No admin permission, no merge tool, and `--max-turns` at least 100. The rule that workflow files go to Cursor, and the work-hours hold, are advisory. Edit and Write are not limited by path or by the clock. The active ruleset `main requires CI` requires a pull request onto `main` and blocks force-pushes (`non_fast_forward`). This change does not edit that ruleset.

**Why:** PR #230 follow-ups `5b72f0d` and `7b7aff5` were pushed as `github-actions[bot]`. CI waited on "Approve and run", and claude-review failed with "Workflow initiated by non-human actor: github-actions (type: Bot)". kindling stopped seeing held runs after the same allow-list change.

**What it rules out:** `allowed_bots: "*"`, a bare `git push`, `Bash(git push:*)`, adding `github-actions[bot]` before a run shows that actor, a personal access token, `gh pr edit` on the review job, merge or review tools, pushes to `main`, force pushes, remote branch deletes, an admin permission, and a repo Settings or ruleset change in this pull request.

## 2026-11-02 — Claude builder max-turns is 100 (NEWS-190)

**Decision:** `--max-turns 100`. **Why:** Real Small tickets (about 3 TDD tasks plus docs) need more than 30 turns; 30 only fit one-line smoke tests. **What it rules out:** A 30-turn cap. [VISION.md](VISION.md) is unchanged.

## 2026-11-02 — Feedback store shape, one entry per item, and routes (NEWS-169)

**Decision:** Ship the store and routes for Like / Not relevant from these grill answers. Phil said go and took every recommended answer (Monday 2026-11-02; he is off, and the work-hours hold does not apply). [VISION.md](VISION.md) is unchanged. Buttons, the `/feedback` page, and prompt injection are not in this change.

1. **What an entry stores.** `mvp/data/feedback.json` holds `{ entries, updatedAt }`. Each entry is `{ id, itemId, signal: "like" | "not_relevant", comment, ts, snapshot }`. `comment` is trimmed and at most 500 characters (empty when omitted). `snapshot` is `{ headline, source, url, topics: [{ id, name }] }`, taken when the entry is saved: headline from the article title (publisher title, then "Untitled", when the title is blank); `source` is the outlet domain (lowercased, a leading `www.` and one trailing `.` removed) or the article's `sourceKind` when there is no domain; `url` is `publisherUrl` when it is `http:` or `https:`, otherwise `canonicalUrl`; `topics` come from the triage record when one exists, otherwise the article's `topicIds`, with names read from `topics.json` without seeding that file (a missing topic keeps its id as the name).
2. **Routes.** `POST /api/feedback`, `GET /api/feedback` (newest `ts` first), `PATCH /api/feedback/:id` (signal and comment only; `id`, `itemId`, `ts`, and `snapshot` stay), `DELETE /api/feedback/:id`. Session required, same as the other `/api` routes. `400` when the comment is over 500 characters or the signal is not `like` or `not_relevant`. `404` when `itemId` is not an article, or when the feedback `id` is unknown.
3. **One entry per item.** A new POST for the same `itemId` replaces the old entry (new `id`, new `ts`, new snapshot). `201` when it is new, `200` when it replaces.
4. **Store writes.** The same atomic temp-file-and-rename plus in-process queue the other `mvp/data` stores use (`writeJsonAtomic` and `enqueueFileWrite`).
5. **Not relevant is not a mute.** It never writes a mute rule or an undesired topic. "Less like this" stays the hard mute ([2026-10-23 — Take verdict, blocklist, and Like / Not relevant](#2026-10-23--take-verdict-blocklist-and-like--not-relevant)).
6. **News Desk Bot.** No. The 2026-10-23 decision already rules out feeding this feedback to News Desk Bot story spotting.

The triage prompt and `TRIAGE_JEV_BUDGET` (300) are unchanged. [NEWS-190](https://informedcrew.atlassian.net/browse/NEWS-190) injects selected feedback and cites `feedback:<id>`. [NEWS-191](https://informedcrew.atlassian.net/browse/NEWS-191) adds the buttons, the list page, and the end-to-end check.

**Why:** Brief items roll off, and the later selector (same source or topic) and list page still need to say what was liked. One editable entry per story matches a soft signal the operator can change. The route shape matches the topics API.

**What it rules out:** Sending this feedback to News Desk Bot, treating Not relevant as a mute, keeping more than one entry per item, and changing the triage prompt or the 300-call cap in this change.

## 2026-11-02 — the Claude build job installs lockfile dependencies before Claude (NEWS-189)

**Decision:** `claude-build` installs dependencies from the lockfiles in a workflow step before Claude starts. Phil said go and took every recommended answer (Sunday evening 2026-11-01; the work-hours hold did not apply).

1. **Where:** `actions/setup-node` with the npm cache, then `npm ci` at the repo root and `npm ci --prefix mvp/server`, before the Claude step.
2. **What:** only what `npm test` and `npm run test:kite` need. Kite stays on the existing frozen `bun install`.
3. **Allow list:** Claude still cannot install anything. `npm install`, `npm ci`, `bun install`, npx, and curl stay forbidden. The job runs `npm ci`. `Bash(npm ci)` is not an allowed tool.

This replaces the [NEWS-180](https://informedcrew.atlassian.net/browse/NEWS-180) allowance that left `npm ci` as the one network install Claude could run. Claude does not run it.

[VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction.

**Why:** Smoke test 2 (issue #222, PR #223) let Claude run `npm test`, which failed at once with `ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'`. Nothing installed `mvp/server` dependencies before Claude, and Claude cannot install them.

**What it rules out:** Letting Claude run `npm ci` or `npm install`; installing `_legacy/` or other workspaces on this job.

## 2026-11-01 — one @claude mention starts only claude-build; the builder runs node --test and bun scripts and opens its own PRs (NEWS-184, NEWS-185, NEWS-186, NEWS-187, NEWS-188)

**Decision:** One `@claude` mention starts only `claude-build`. The builder runs `node --test` and bun scripts, and opens its own pull requests as `claude[bot]`. Phil said go and took every recommended answer (Sunday 2026-11-01). One pull request, not two.

1. **Ruleset field:** the checked-in pull request rule includes `"required_reviewers": []`, where the live ruleset already has it. No rule behavior change. Phil's dry run of the existing apply script should then show no difference. No script change.
2. **Bun:** the build job installs Bun 1.4.3 with `oven-sh/setup-bun` and runs `bun install --frozen-lockfile --cwd apps/kite` before Claude. `bun install` stays disallowed for Claude.
3. **One job:** `claude-build` owns every `@claude` mention. The mention job is removed. Automatic review stays on `pull_request` only.
4. **Node tests:** the allow list adds `Bash(node --test)` and `Bash(node --test:*)` only. Not `Bash(node:*)`. Edit and Write stay as they are. No `Bash(git:*)`. npx, curl, and installs stay out.
5. **Pull request authorship:** issue #219's run did not fail for lack of `gh pr create` or a token. Tag mode's prompt told Claude to post a compare link. The workflow now tells Claude to run `gh pr create`, and `track_progress: true` keeps tag mode so the action's app token still commits as `claude[bot]`. No new personal access token. No token input on the action.

[VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction.

**Why:** The first smoke test (issue #219, Actions run 41274247667) could not run `node --test`, posted a compare link instead of opening a pull request (so PR #220 was not authored by `claude[bot]`), and a mention started two jobs. The checked-in ruleset omitted an empty `required_reviewers` list, so the dry run always differed. Phil can approve a `claude[bot]` pull request without the admin bypass.

**What it rules out:** A second Claude job on `@claude`; telling Claude to comment instead of installing bun; `Bash(node:*)` or `Bash(git:*)`; a personal access token or a token input so the pull request is authored as someone else; switching issues to agent mode to dodge the compare-link prompt (that mode does not create the `claude[bot]` branch); agents applying the ruleset.

## 2026-11-01 — main requires a PR, one approval, PR title and build checks; squash by PR title; no bot bypass (NEWS-178)

**Decision:** `main` requires a pull request, one approval, approval of the latest push, the **PR title** check, and **MVP build & typecheck**. A later push dismisses earlier approvals. Only squash merges are allowed, and the squash commit title is the pull request title. Force-pushes and deleting `main` are blocked. The only human bypass is the repository admin role, and only when merging a pull request. No bot or GitHub App is a bypass actor. The release deploy key remains a bypass actor so the release job can still push `chore(release)`. Phil answered the grill with the recommended answers (Sunday 2026-11-01). The deploy key is kept in addition so [NEWS-124](https://informedcrew.atlassian.net/browse/NEWS-124)'s release push still has a bypass once a pull request is required. The approval count is superseded by [2026-11-13 — No pull request approval; merges on Phil's ship word](#2026-11-13--no-pull-request-approval-merges-on-phils-ship-word).

1. **Required checks:** `MVP build & typecheck` and `PR title`, both from GitHub Actions.
2. **Pull request:** required. Without it a green branch can land on `main` by push.
3. **Approvals:** 1, and the latest push must be approved by someone else. The repository admin bypasses on pull requests only.
4. **Bypass:** admin role in pull-request mode, plus the existing release deploy key. Agents never use the admin bypass.
5. **Force-push and deletion:** both blocked.
6. **Stale approvals:** dismissed on push.
7. **Merge methods:** squash only.
8. **Squash defaults:** title `PR_TITLE`, message `PR_BODY`.
9. **How Phil applies it:** `.github/rulesets/main-requires-ci.json` and `scripts/apply-repo-settings.sh` (dry-run unless `--apply`).
10. **Claude review of builder pull requests:** `claude[bot]` is an allowed bot on the automatic review job.

[VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction.

**Why:** Bots must not merge their own green pull requests. The PR title check has to be required or a non-conventional squash title lands on `main` and cuts no release. The squash title has to be the pull request title or a one-commit pull request keeps its commit subject.

**What it rules out:** A bot or GitHub App bypass; merging with zero approvals; merge commits and rebase merges onto `main`; direct pushes and force-pushes by people; an admin bypass of direct pushes; agents applying the ruleset or using the bypass.

## 2026-10-31 — Claude builds Small builder-claude tickets on @claude mention via GitHub (NEWS-180)

**Decision:** Claude builds Small `builder-claude` tickets on `@claude` mention via GitHub; never merges; no auto-opened issues. Phil answered the grill with the recommended answers (Saturday 2026-10-31; the work-hours hold did not apply).

1. **Triggers:** `issue_comment`, `pull_request_review_comment`, and `pull_request_review` (`submitted`), plus `issues` (`opened`) only when the body contains `@claude`. No label or assignee triggers, so nothing auto-starts.
2. **Model:** the action default. Do not pin it with `claude_args --model`. Superseded for the model pin by the [2026-11-09](#2026-11-09--claude-builder-pins-sonnet-and-pr-review-pins-opus) decision. The builder now pins Sonnet.
3. **Max turns:** `--max-turns 100` (was 30 until 2026-11-02).
4. **Allowed tools:** the allow list is the repo npm test, lint, typecheck, and build scripts, plus read-only git status, diff, log, and show. Commit and push stay on the action's own wrapper. No network installs beyond `npm ci`.
5. **Concurrency:** one run per issue or PR, with cancel-in-progress off.
6. **CI reads:** `actions: read`, read-only, so Claude can see failing checks on its own pull requests.
7. **Work-hours hold:** leave it to Phil. The hold is a guideline. The workflow has no time-guard step. Only an `@claude` mention from an owner, member, or collaborator starts a run.

[VISION.md](VISION.md) is unchanged. This is dev tooling, not the product direction.

**Why:** A collaborator can ask Claude to build a Small ticket and get a pull request, with the same OAuth secret as the review workflow, without a second automation that opens issues or merges.

**What it rules out:** Label, assignee, and schedule triggers; auto-opened issues; merging, approving, pushing to `main`, or auto-merge from the workflow; pinning a model; a weekday time-guard step; `allowed_bots` and `allowed_non_write_users`; `pull_request_target`; checkout of an untrusted ref.

## 2026-10-31 — Pre-AI config blocklist and per-source criteria (NEWS-168)

**Decision:** Ship [NEWS-168](https://informedcrew.atlassian.net/browse/NEWS-168) from these grill answers. Each one is "Recommended, adopted (Phil can override in review)."

1. **Placement:** On each candidate before the Topics mute pass, before duplicate grouping of the keyword survivors (including a duplicate of an already-kept story), and before scrape, Jev, and Brief-summary work. A blocklisted copy of a kept story is `blocklist:<term>`, not a duplicate. A muted copy stays `muted:<id>` and is not added to the kept story's members. Recommended, adopted (Phil can override in review).
2. **Matching:** Case-insensitive on title plus snippet; word-boundary by default; `substring: true` opts into contains; no plural suffixes. Recommended, adopted (Phil can override in review).
3. **Config:** `blocklist` array of strings or `{ term, substring }` at top level and per source in `mvp/server/config/radar-sources.json`; optional per-source `criteria` (≤500 characters). A bad entry throws with file path, JSON path, and reason. Recommended, adopted (Phil can override in review).
4. **Topics mute stays separate.** Machine reason `blocklist:<term>`. Advisory `criteriaRef` for that drop is `rule:blocklist:<term>`. Recommended, adopted (Phil can override in review).
5. **Per-source criteria** is in this change, capped at 500 characters, cited as `source:<id>` when it drove a Jev judgment (not on blocklist-only drops). Recommended, adopted (Phil can override in review).
6. **Shipped list** is `"blocklist": []`. Example terms live in [TRIAGE.md](TRIAGE.md). No starter terms in the committed config. Recommended, adopted (Phil can override in review).
7. **Approach** was SDD. Recommended, adopted (Phil can override in review).

**Why:** Cheap junk can leave the pipeline before Jev and scraping spend. Topics mutes stay operator-driven; blocklist is config-only until a later UI. Per-source criteria gives curated RSS sources a short scoring note without changing topic keywords.

**What it rules out:** In-app blocklist editing, learned or AI-suggested blocklists, changing how Topics mutes work ([NEWS-87](https://informedcrew.atlassian.net/browse/NEWS-87)), seeding blocklist terms without Phil, and folding Like / Not relevant ([NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169)) into this ticket.

## 2026-10-31 — Spec and plain-English changelog stay, with a narrower rule (NEWS-175)

**Decision:** Keep both steps. Update [PRODUCT_SPEC.md](PRODUCT_SPEC.md) only when what a reader can do changes. Do not bump Last checked when the spec is unchanged. Keep [WHATS_NEW.md](WHATS_NEW.md). Write what is true at merge, or one line **No user-visible change.** for a tooling change. Deploy steps and post-merge steps stay in the pull request body. The next ship-loop pull request corrects a WHATS_NEW or PRODUCT_SPEC line that is no longer true, and lists that correction under "Also in this PR". Do not roll this out to other repos yet. Revisit after informed-news runs 5 more pull requests under this rule. Phil was not in the grill. Each answer is "Recommended, adopted (Phil can override in review)."

**Why:** Five pull requests merged after the Oct 26 trial landed on main (#210–#214). They carry seven ticket keys (NEWS-172, NEWS-173, NEWS-109, NEWS-110, NEWS-111, NEWS-112, NEWS-181) plus one keyless tooling pull request (#212). #207–#209 merged before that trial commit, so they are outside the count. Real scenario edits on #210, #211, #213, and #214 matched the product. The only Last checked bump with no scenario change was #212, which is the diff noise the trial asked about. #214's note said a laptop or phone could not open the Brief yet. That was true at merge and false later the same day, after Tailscale Serve was turned on. The failure was describing a post-merge step as the reader's present, not the changelog step itself.

**What it rules out:** A Last checked bump on an unchanged spec, changelog lines that describe steps still to be done after merge, a separate ticket for every stale line, and copying this rule to other repos on this evidence alone.

## 2026-10-31 — Private-network access and runbook (NEWS-111, NEWS-112, NEWS-181)

**Decision:** [VISION.md](VISION.md)'s direction did not change: still the topic Brief until the SPA. Ship [NEWS-111](https://informedcrew.atlassian.net/browse/NEWS-111), [NEWS-112](https://informedcrew.atlassian.net/browse/NEWS-112), and [NEWS-181](https://informedcrew.atlassian.net/browse/NEWS-181) from these grill answers. Each one is "Recommended, adopted (Phil can override in review)."

1. **Serve on the host:** Tailscale runs on the VPS host, not in the container, and serves the app with `tailscale serve`. Recommended, adopted (Phil can override in review).
2. **MagicDNS URL:** The app is reached on one MagicDNS HTTPS URL on the tailnet. Recommended, adopted (Phil can override in review).
3. **Cookie rule:** The session cookie is `Secure` only when the immediate peer is trusted and the request is HTTPS. Trusted means loopback or a non-public address (RFC1918, IPv4 link-local, IPv6 ULA), because Docker's proxy is the peer inside the container. A public address is ignored. Plain HTTP on localhost still logs in. `NODE_ENV` does not force `Secure`. Recommended, adopted (Phil can override in review).
4. **Bind check:** The runbook's public-access checks include `ss -ltnp` showing port 3001 on `127.0.0.1` only, and a failed request to the VPS public IP on 3001. Phil runs them. Recommended, adopted (Phil can override in review).
5. **Single env file:** One env file at `/opt/informed-news/.env`, mode `600`, owner `deploy:deploy`, outside the image. No Tailscale auth key in it. Recommended, adopted (Phil can override in review). [NEWS-230](https://informedcrew.atlassian.net/browse/NEWS-230) corrects the live file's owner to `root:root`.
6. **Repo path:** `/opt/informed-news`, branch `main`, owner `deploy`. Recommended, adopted (Phil can override in review).
7. **No override file:** The laptop uses the same compose command with `INFORMED_NEWS_ENV_FILE=./mvp/.env`. Recommended, adopted (Phil can override in review).
8. **Image tag:** The image defaults to `informed-news:local`; CI uses `informed-news:ci`. Recommended, adopted (Phil can override in review).

**Why:** Anyone on Phil's private network can read the Brief, as on a laptop, and the public internet cannot. Refresh, Topics, Filtered out, and other changes still ask for the password. The runbook is [RUNBOOK.md](RUNBOOK.md). The container is up on the VPS and published on `127.0.0.1` only. Tailscale Serve is not configured: the deploy user cannot change it, so that command is Phil's. Laptop and phone checks remain his.

**Update (later on 2026-10-31):** Phil turned Tailscale Serve on after merge. It is tailnet only and proxies to the app on the machine. A laptop or phone needs Tailscale installed. The steps, including an SSH tunnel fallback, are in [RUNBOOK.md](RUNBOOK.md).

**What it rules out:** A public URL, a public bind, a second compose override file, a Tailscale key in the app env file, and forcing `Secure` cookies by `NODE_ENV` (which would break plain-HTTP localhost login).

## 2026-10-29 — Hosting ahead of NEWS-168/169; container grill (NEWS-109, NEWS-110)

**Decision:** On 2026-10-27 Phil reordered hosting ([NEWS-109](https://informedcrew.atlassian.net/browse/NEWS-109)–[NEWS-112](https://informedcrew.atlassian.net/browse/NEWS-112)) ahead of [NEWS-168](https://informedcrew.atlassian.net/browse/NEWS-168) and [NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169). [VISION.md](VISION.md)'s direction did not change: still the topic Brief until the SPA; hosting is how that Brief stays up. Ship NEWS-109 and NEWS-110 from these grill answers:

1. **Image:** multi-stage `node:22-bookworm-slim`, `npm ci` in the build stage, non-root `node` at runtime.
2. **One port in the image:** Kite is built in the image and served by Express on one port. `npm run dev` stays two processes.
3. **Data volume:** Named volume `informed-news-data` mounted at `/app/mvp/data`. The Dockerfile creates that directory and `chown`s it to `node`.
4. **Health:** `GET /healthz` returns 200, no auth, no outside calls. Compose healthcheck `30s` / `5s` / `3` / `20s`.
5. **SearXNG URL:** SearXNG is reached only via `SEARXNG_URL` on the shared Docker network. Never default to localhost inside the container.
6. **SearXNG soft-fail:** `SEARXNG_URL` unset → Google News RSS only, one startup warning. An error or timeout skips SearXNG with one warning per refresh. The refresh still finishes.
7. **Topic search default:** Topic search stays on unless `TOPIC_SEARCH_ENABLED` says otherwise. Compose does not set that variable; the env file passes it through.
8. **Secrets:** Secrets only in the local env file, GitHub secrets, or the VPS env file. `.dockerignore` excludes `.env*` except `.env.example`, plus `mvp/data`, `node_modules`, and `.git`.
9. **Bind:** The published port is bound to `127.0.0.1` on the host. Inside the container the process listens on `0.0.0.0` so the published port works. Tailscale is NEWS-111.
10. **Compose isolation:** Compose project `name: informed-news`. Nothing is shared with Nanobot except the external network `nanobot-mem0`.
11. **CI timing:** CI builds and starts the container with no `timeout-minutes` and records build and start seconds.
12. **Deploy gate:** Deploy only after CI is green, and only when `VPS_HOST`, `VPS_SSH_KEY`, and `TS_AUTHKEY` are all set. Never print secret values. Deploying does not merge. If any secret is missing, the PR body lists the commands instead.

**Why:** An always-on Brief needs a container and a soft SearXNG path before Tailscale and the runbook; the citation-guard reorder had parked hosting after NEWS-169, and Phil pulled it forward.

**What it rules out:** A second SearXNG, a public port, secrets in the image, and failing the refresh because SearXNG is down.

## 2026-10-27 — Court-record checks grill (NEWS-173)

**Decision:** Ship [NEWS-173](https://informedcrew.atlassian.net/browse/NEWS-173) from the 2026-10-27 grill answers:

1. **Scope:** Reporter citations and CourtListener / RECAP URLs only. Display scope only: marks on cards, no new pipeline stage.
2. **Unresolved is Unverified:** A court cite that cannot be resolved shows **Unverified citation**, using the same advisory wording as an unverified link.
3. **Procedural flag, not a status:** A resolved record that is a procedural disposition carries a `procedural` flag and shows “Dismissed on procedure, not on the merits.” It is never a refutation and never a new status.
4. **Token:** `COURTLISTENER_API_TOKEN` in `mvp/.env`, server-only, optional. Empty skips court checks.
5. **Cache:** `citation-court-cache.json` under `mvp/data/`, retained 7 days with the other citation stores.
6. **URL equivalence:** Trailing slash, http vs https, and `utm_*` tags are equivalent. A mismatch and a missing source both still show unverified.
7. **Fail closed:** Timeouts, errors, and a missing token leave items unverified and never block a refresh.
8. **Install script and bun:** The install script does not download bun. If bun is missing it exits and says to install bun 1.4.3.
9. **Wider Google News hostname matching deferred:** Matching Google News hosts other than news.google.com is not part of this ticket.

**Why:** A court mark should say what we could not confirm without implying a ruling on the merits.

**What it rules out:** Verified / false badges for court records, treating procedural dismissals as refutations, blocking refresh on a CourtListener failure, and live network in tests.

## 2026-10-27 — Citation guard grill (NEWS-172)

**Decision:** Ship [NEWS-172](https://informedcrew.atlassian.net/browse/NEWS-172) from the 2026-10-27 grill answers:

1. **Fetched that run:** Same-hash stored text counts when this run registers it into the per-run source store. No re-HTTP scrape solely for the guard.
2. **Source definition:** Kept scraped body, duplicate-cluster member bodies, RSS/body text when that is what we have, and saved post text that is article content. An unresolved Google News URL is **not** a source.
3. **Unmatched links and quotes:** Keep and mark **unverified**; never present as fact; do not silently drop.
4. **Debunked:** No new badge. Without a linked refuting source among fetched sources, show **unconfirmed**. Transparency’s “no verified / false badge” stands.
5. **Scope now:** Pull quote, perspectives, talking points, timeline, card summaries, living-update notes. Not: parked claims-desk UI, Transparency copy, Topics form fields.
6. **Quote normalization:** Whitespace + curly/straight quote marks only. Case-sensitive. Ellipses and `[bracketed]` insertions are not normalized. Match against full stored source text.
7. **Per-run source store:** New gitignored file under `mvp/data/` via the shared JSON write helper. Retention **7 days** (align with Brief full-story / summary cache).
8. **Check log:** Persist under `mvp/data/`, keyed by story/article id; survives restart; old stories without a log still load. Fold match status into Brief / full-story payloads. Brief UI: unverified / unconfirmed marks only. Screen reader: polite advisory (“unverified link”, “unverified quote”, “unconfirmed”).
9. **NEWS-173 hook:** Citation `kind` on each checked item (`url` | `quote` | `claim`, reserve `court`) + resolver registry (kind → check). Source records: `url`, `text`, `fetchedAt`/`runId`, `contentHash`. Shared terminal states: `match` | `mismatch` | `missing-source` (display: unverified / unconfirmed as above).
10. **When:** Both refresh and on-demand generation. Failed checks mark items and continue — never block a refresh.

Clean-room: do not copy CaseCite (Elastic License 2.0). Court checks remain [NEWS-173](https://informedcrew.atlassian.net/browse/NEWS-173).

**Why:** Nothing quoted or linked should appear as fact unless a source retrieved in that run backs it.

**What it rules out:** Silent drops of unmatched items, verified/false/debunked badges, blocking refresh on check failure, live network in citation tests, and CaseCite ports.

## 2026-10-27 — Triage advisory verdict + Approved / Filtered / All

**Decision:** Ship [NEWS-167](https://informedcrew.atlassian.net/browse/NEWS-167). Each triage record keeps the machine layer (`status` / `reason`, with `reason: null` when kept) and, on new writes, an optional advisory layer: `verdict` (`approved` \| `filtered`), `confidence` (0–1), `reasonText` (prose ≤300), and `criteriaRef` (one string). All four are present together or all absent; pre-NEWS-167 rows omit them (no backfill). `criteriaRef` is one driving rule: non-AI `rule:mute:<id>`, `rule:duplicate`, `rule:budget` (and later `rule:blocklist:<term>`); Jev `global` \| `topic:<id>` \| `source:<id>`. Non-AI drops use `confidence: 1`. The Brief refresh bar gets an **Approved / Filtered / All** toggle beside the existing `/filtered` link: default **Approved**, ephemeral (not persisted). **Filtered** shows last-refresh drops with an advisory reason expander; `/filtered` (Filtered out) stays as the spot-check page. This supersedes the 2026-10-23 note that kept items still only carry `reason: null` as the live story for "why" — machine `reason: null` on kept remains, and advisory `reasonText` is now written on new records.

**Why:** Dropped items already had a machine reason; the gap was a prose / confidence / criteria record on both kept and dropped for the Brief, without a second scoring path or new Jev questions.

**What it rules out:** Backfilling old rows, persisting the Brief toggle, mixing Filtered cards into topic ranks, replacing `/filtered`, adding Jev questions for the advisory fields, and treating advisory text as ground truth.

## 2026-10-26 — Product spec and plain-English changelog on every ship-loop PR (trial)

**Decision:** Phil approved a trial on October 26, 2026. Every ship-loop pull request updates [PRODUCT_SPEC.md](PRODUCT_SPEC.md) in the same pull request as the code, so that file stays a plain-language list of what the product does now: features and user scenarios, with no implementation detail. The same pull request adds an entry to [WHATS_NEW.md](WHATS_NEW.md) for what changed for a reader of the app, or states that there is no user-visible change. `CHANGELOG.md` stays the semantic-release log and is not hand-edited for these notes. Review this trial after 5 tickets have merged since it landed ([NEWS-175](https://informedcrew.atlassian.net/browse/NEWS-175)). That review includes whether bumping **Last checked**, when the spec did not change, is worth the diff.

**Why:** Pipeline docs describe how refresh and scoring work. A reader of the app, and an agent about to change it, need a short list of what the product does and what just changed for that reader.

**What it rules out:** Using `CHANGELOG.md` as the reader-facing note, and merging a behavior change while `PRODUCT_SPEC.md` still describes the old product.

## 2026-10-26 — PR titles are Conventional Commits naming every ticket key

**Decision:** A PR title is a Conventional Commit with every ticket key in the scope, e.g. `fix(NEWS-131, NEWS-155, NEWS-174): …`. It takes the highest bump type in the batch: breaking (`!`) > `feat` > `fix` / `perf` > no-release types. If every ticket is a no-release type, use the first ticket's type. A title with no key is allowed only for an untracked `docs`, `chore`, `ci`, `test`, `style`, or `build` change. A **PR title** workflow (`scripts/check-pr-title.mjs`, no new dependencies) enforces this and re-runs when the title is edited. Phil adds it to the ruleset as a required check after it lands on `main`. Multi-ticket PRs still squash, with one Conventional Commit per ticket on the branch. Merge with the PR title as the squash subject (`gh pr merge --subject`, or the repo's squash default set to the PR title). Rules in [CONTRIBUTING.md](../CONTRIBUTING.md#squash-merges-and-semantic-release-harn-10) ([NEWS-155](https://informedcrew.atlassian.net/browse/NEWS-155)).

**Why:** semantic-release and the changelog read only the squash subject on `main`. [PR #191](https://github.com/philga7/informed-news/pull/191) (`NEWS-119, NEWS-120: …`) cut no release. [PR #205](https://github.com/philga7/informed-news/pull/205) squashed as `docs(NEWS-165): …` and the NEWS-171 subject never reached `main`. GitHub's default squash title for a one-commit PR is that commit's subject, not the checked PR title.

**What it rules out:** Keys only in the subject or a trailing `(NEWS-N)`, titles that leave out a key in the batch, a third-party title action or commitlint dependency, and rebase-merging multi-ticket PRs.

## 2026-10-26 — Citation guard after the verdict view

**Decision:** Phil approved [NEWS-172](https://informedcrew.atlassian.net/browse/NEWS-172) (citation guard: every link, link-backed claim, and quote in a Brief or update must match a source fetched that run, or show as unverified) and [NEWS-173](https://informedcrew.atlassian.net/browse/NEWS-173) (court citations via CourtListener citation lookup and RECAP). They run in that order right after [NEWS-167](https://informedcrew.atlassian.net/browse/NEWS-167) and before [NEWS-168](https://informedcrew.atlassian.net/browse/NEWS-168). The rest of the combined order is unchanged, so hosting is now item 8 and the SPA item 9 ([ROADMAP.md](ROADMAP.md#combined-order-oct-23-2026-citation-guard-added-oct-26)).

**Why:** It puts Phil's evidence standard into code: nothing quoted or linked appears as fact unless a source retrieved in that run backs it. Court checks build on the per-run source store that NEWS-172 adds.

**What it rules out:** Copying CaseCite code (Elastic License 2.0; NEWS-172 is clean-room), live CourtListener calls in CI, and treating a procedural dismissal as refuting a claim.

## 2026-10-23 — The running app stays the topic Brief until the SPA

**Decision:** Until [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170), the running product is the Kite Brief plus `mvp/server`: topics drive sources and filtering, there is no review queue, Jev scores in triage, and Ollama writes Brief verbiage for stories that are shown. Today's pipeline order is the one in [TRIAGE.md](TRIAGE.md).

**Why:** Epic L already shipped that path. The SPA is a later module swap, and agents were treating feature docs as the only place a binding choice could live.

**What it rules out:** Putting a review queue back on the default path, and treating the SPA as the product that is already running.

## 2026-10-23 — Take verdict, blocklist, and Like / Not relevant

**Decision:** Take three Radaric items on the Brief side, in this order: persist a triage verdict, confidence, reason, and criteria reference, with an Approved / Filtered / All view ([NEWS-167](https://informedcrew.atlassian.net/browse/NEWS-167)); a config blocklist that runs before any AI call ([NEWS-168](https://informedcrew.atlassian.net/browse/NEWS-168)); Like / Not relevant, with an optional comment, fed into later triage prompts ([NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169)). Like / Not relevant steers this app's triage prompts only. It does not feed News Desk Bot story spotting. "Less like this" stays the hard mute. The advisory fields are not the live triage record — machine `status` / `reason` are. *(NEWS-167 shipped 2026-10-27: advisory fields on new writes; see [2026-10-27](#2026-10-27--triage-advisory-verdict--approved--filtered--all).)*

**Why:** Dropped items already carry a reason, and "Less like this" already creates hard mutes. The gap is a verdict on kept items, a cheap blocklist in front of Jev, and a soft signal that can be edited.

**What it rules out:** A second scoring path, training a model on the feedback, and sending that feedback to the bot that spots stories.

## 2026-10-23 — Fold the rest of Radaric into tickets that already exist

**Decision:** Source presets and OPML import fold into parked [NEWS-67](https://informedcrew.atlassian.net/browse/NEWS-67). Watchers (plain language, hourly / daily / weekly, through topic search) fold into [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84) and wait for hosting. Cross-publisher clustering folds into [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57) and is designed inside Story Desk.

**Why:** Those ideas already had a home. New tickets would split one source-admin surface, one watcher surface, and one grouping design.

**What it rules out:** A new epic for presets, a new epic for watchers, and a clustering feature beside Story Desk.

## 2026-10-23 — Defer category chips and YouTube; skip X, merged articles, and Track a question

**Decision:** Defer category chips and YouTube channels until the three triage items have shipped. Skip X as a Radaric ingest, skip cloning merged-article writing, and skip Track a question. Track a question belongs to informed-brain.

**Why:** Chips and YouTube are extra source surface. X history already has a separate path ([BIRDCLAW.md](BIRDCLAW.md)). Merged-article writing and a question tracker are different products.

**What it rules out:** Building those five in the news-section queue.

## 2026-10-23 — The SPA lives in this repo

**Decision:** The SPA shell is [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170), in philga7/informed-news. It replaces Kite one view at a time: Briefs, then Story Desk. Map ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)) and Signals ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) stay on hold with no empty tabs. The Briefs module matches today's Brief on keyboard, filters, shared links, and accessibility before that Kite view is removed. `apps/kite` keeps serving a view until its replacement passes the same end-to-end suite. Framework, folder, hosting, and the route split are recorded in the [2026-11-05 SPA shell entry](#2026-11-05--spa-shell-framework-hosting-and-route-split-news-170-piece-a). The guardrails in this entry still stand.

**Why:** A second repo would split the Brief store from Story Desk. Kite's keyboard, filter, shared-link, and accessibility work is the bar the replacement has to clear.

**What it rules out:** A new repository, a thinner Briefs module that drops that bar, and empty Map or Signals links.

## 2026-10-23 — Story grouping is designed once, inside Story Desk

**Decision:** Story Desk is the one place cross-publisher grouping is designed. Group approved items only. A group needs at least 2 distinct publishers. Precision is at least 80% on 30 labeled items. Phil labels that set. Groups link to Briefs. Today's duplicate grouping stays as [TRIAGE.md](TRIAGE.md) specifies it (same URL, same headline, or similar headlines before Jev). That step is dedupe of one story. It is not this grouper.

**Why:** Triage already collapses syndication copies. A second clusterer for "same developing story across outlets" would fork the design, and an unlabeled precision number cannot be checked.

**What it rules out:** A separate clustering project, writing merged articles, an agent labeling its own clusters, and removing the triage duplicate step.

## 2026-10-23 — The raw layer has no AI

**Decision:** RSS and topic-search ingest stay free of model calls. Watcher query expansion is a scoring step on [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84), used when watchers are built after hosting.

**Why:** The raw layer is the feed of items. Scoring is where Jev, and later a watcher query expansion, spend model calls.

**What it rules out:** An LLM on RSS or topic-search ingest.

## 2026-10-23 — One API, one MCP, and bot reachability is open

**Decision:** One API and one MCP server sit in front of raw, scoring, and output. The SPA and the bots are clients. Bot reachability is open until hosting [NEWS-109](https://informedcrew.atlassian.net/browse/NEWS-109) through [NEWS-112](https://informedcrew.atlassian.net/browse/NEWS-112) chooses how a bot reaches a Tailscale-only MCP. The app scores FLASH, PRIORITY, and ROUTINE. The bots deliver those alerts. That scoring build is unscheduled.

**Why:** Two APIs or two alert scorers would split the same items. The network path depends on the hosting design, which is not started.

**What it rules out:** A Story Desk-only server, a public MCP URL chosen in this decision, and a second alert system in the bots.

## 2026-10-23 — News section order, hosting after the feedback loop

**Decision:** The combined order is [NEWS-131](https://informedcrew.atlassian.net/browse/NEWS-131) and [NEWS-155](https://informedcrew.atlassian.net/browse/NEWS-155), then [NEWS-165](https://informedcrew.atlassian.net/browse/NEWS-165) and [NEWS-171](https://informedcrew.atlassian.net/browse/NEWS-171), then [NEWS-167](https://informedcrew.atlassian.net/browse/NEWS-167), [NEWS-168](https://informedcrew.atlassian.net/browse/NEWS-168), and [NEWS-169](https://informedcrew.atlassian.net/browse/NEWS-169), then hosting [NEWS-109](https://informedcrew.atlassian.net/browse/NEWS-109) through [NEWS-112](https://informedcrew.atlassian.net/browse/NEWS-112), then the SPA candidate [NEWS-170](https://informedcrew.atlassian.net/browse/NEWS-170). [NEWS-139](https://informedcrew.atlassian.net/browse/NEWS-139), [NEWS-128](https://informedcrew.atlassian.net/browse/NEWS-128), and [NEWS-121](https://informedcrew.atlassian.net/browse/NEWS-121) stay on the dev-tooling queue after item 2 and do not block items 3 through 7. Hosting gates the Story Desk MCP, Watchers, and Epics B and C. The [NEWS-93](https://informedcrew.atlassian.net/browse/NEWS-93) design stands: Hostinger, the existing SearXNG, Tailscale only, a chmod-restricted env file, and no v1 backups beyond the Docker volume. Epic B ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)), Epic C ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)), and cross-domain correlation (no ticket; it needs stored history) stay on hold.

**Why:** The Oct 10 hosting deferral waited on all remaining product work. The news section is the work that should land before the VPS, and the MCP is useless to the bots until that VPS is up.

**What it rules out:** Starting the SPA, Signals, Map, or Watchers before hosting, and holding hosting until every later idea is done.
