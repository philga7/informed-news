# World events: fewer calls to Claude (NEWS-557)

**Decision:** Phil, Dec 31, 2026: cut the World events feed's Claude cost further now, without waiting for a full day's spend.

1. **An event waits up to 15 minutes before Claude is asked,** so one call covers several. When one is due, every event then waiting goes with it. An event four outlets report goes at once. The wait is a setting, `WORLD_WAIT_MINUTES`, and 0 turns it off.
2. **Claude's "minor" and "known" are remembered for 48 hours.** A new group whose middle is at least **0.96** alike to such an event's posts is skipped and logged as `minor (local)` or `known (local)`, until the new reports alone come from twice as many outlets as Claude judged. A real development reads differently, so it falls under 0.96 and is asked about.
3. **The model stays the same.** A cheaper Claude model is a separate choice, because it changes who judges the news and writes the headline.

**Why:** each call costs about the same before it holds a single post: the instructions, the posted headlines and the model's thinking. A replay of 24 hours of saved posts (Dec 29 to 30) through the real code, a run every 5 minutes, shows calls are what to cut:

| | Before | After |
|---|---|---|
| Calls to Claude | 50 to 55 | 30 to 31 |
| Posts sent | 147 to 161 | 135 to 142 |
| Cost, estimated | $0.33 to $0.36 | about $0.22 |

The wait gives nearly all of it. The memory skipped 3 to 10 groups, each one a repeat of its event when read. The replay guesses Claude's verdicts and its answers' length, so the run log is what to go by. Two events of the replay were not posted after the change: one was still waiting when the replay ended, and one was not an event (outlets on how CNN's Havana reporter works).

On the first dry run's posts, two parts of one event were mostly more than 0.95 alike (half of them more than 0.97), and two different events at most 0.956, so 0.96 can only miss a repeat there, which costs one more question.

**What it gives up:** news two or three outlets have is up to 15 minutes later in What's moving, about 10 on average.

**What it rules out:** dropping an event for good because Claude once called it minor, and the local model deciding what is minor by itself.
