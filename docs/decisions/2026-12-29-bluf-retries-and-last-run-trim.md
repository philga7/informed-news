# BLUF: up to three retries, and a trim at a sentence end on the last run (NEWS-539)

**Decision:** Phil, Dec 29, 2026, after no BLUF was posted in that morning's window because every reply was over 320 characters. This replaces two parts of [the Dec 18 decision](2026-12-18-bluf-retry-and-end-of-window-alert.md) (NEWS-471), which allowed one retry and ruled out trimming:

- **Up to 3 retries in one run instead of 1.** Each says the latest measured length, the 320 limit and the 300 target. The refused text is still not sent back. The spend cap and the deadline are checked before each one.
- **A trim on the last run only.** When every reply is over 320 on a run at 7:50 AM ET or later, or with `--any-time`, the job posts the longest run of whole leading sentences that fits 320. The result must pass the same checks as any BLUF. Runs before 7:50 never trim.
- **When the retries stop early:** the spend cap means no trim, as Phil's prompt says. The run's 5-minute Claude deadline still allows the trim on the last run. The ticket did not cover the deadline; this was the builder's choice, listed for Phil before he gave the go.

**Unchanged from NEWS-471:** `BLUF_MAX = 320`, the link and 3-sentence checks, one post a day, and the failure line only when the window ends with nothing posted, once a day.

**Why:** On Dec 29 every run's reply and its retry came back at 321 to 423 characters, so the day had no card until a manual run at 10:18 AM ET. The prompt already asks for 300 characters and Claude still overshoots. A BLUF that loses its last sentence is better than none, but only when no later run can write a whole one.

**What it rules out:** cutting inside a sentence; trimming before 7:50 AM ET; trimming a reply refused for a link, too many sentences or being empty; trimming when the spend cap stopped the retries; sending Claude its refused text back; raising the 320 limit.
