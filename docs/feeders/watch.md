# Story watcher rules (feeder)

The rules the story watcher (`feeders/watch/`) follows. Phil chose it over a headline feed on Jan 1, 2027 ([decision](../decisions/2027-01-01-news-triggers-checks-cfp-goes.md)). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

**It only keeps a list for now.** Every 5 minutes it works out which stories' next checks the news would move up, and writes that down. It changes no check, posts nothing, and no reader sees it. The list is there to judge the rules and the watch words before anything acts on them.

## What it reads

- **18 news outlets' own posts**, from their verified Bluesky accounts (`outlets.mjs`). Reposts and replies are left out. No key, and no outlet's site is opened. Fewer than 12 outlets answering fails the run.
- **The site's open, shared stories**, as its own agent. Private stories, drafts, closed and removed stories are not read. A story is read again only when its title, last check or latest entry changed.
- **No AI service.** The model on the VPS turns texts into vectors. Nothing leaves the VPS, and nothing is paid.

## When an event counts for a story

1. Posts of the last 12 hours that say nearly the same thing (0.9 alike on average) are one event. At least two outlets must be among the posts that were in no event before, and one of those posts must be under 2 hours old.
2. At least half its posts hold one of the story's watch words (`words.mjs`).
3. Its middle is at least 0.84 close to the story's title with the start of its NOW line, or to one of its latest 10 headlines. The closest story that passes both tests gets it.

A post deleted by then is not used.

## When the check would stay

- it is already due, or due within an hour;
- this story's check was moved up less than 4 hours ago, or twice that day (ET);
- six checks were moved up that day.

These events are listed too, with the reason. Of several events in one run, the one the most outlets report comes first.

## The list

One line of JSON for each event about a story, in `watch-list.jsonl` in the state directory: the story, whether its check would move and why not, how close it was, and each outlet's first report with its link. `--list` prints it by day.

On 2,033 real posts from Dec 29, 2026 to Jan 1, 2027, these rules gave 6, 5 and 4 moved checks for Dec 30, 31 and Jan 1 to 2:30 PM ET.

## Not built yet

- **Moving a check,** and watch words on each story's Edit page.
- **A backup for when Bluesky is down.** The outlets' RSS feeds were planned, each only if its terms allow it.
