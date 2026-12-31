# Breaking events come from news outlets and US agencies directly (NEWS-553)

**Decision:** Phil, Dec 30, 2026: Monitor the Situation's API is free for personal use only, so read the sources behind it instead, "so that I'm not solely reliant upon CFP". From the options he chose "Direct sources, our own headlines": an event posts when two outlets or one official agency report it, Claude writes the headline, and we link their reports. On the [design](https://claude.ai/artifact/EXiP6DMDq5Y7z6oobYBNqV) he chose "Build it, trial for me first", with up to $1 a day of AI inside the $5 cap.

This replaces the [Monitor the Situation decision](2026-12-30-monitor-the-situation-in-breaking.md) of the same day (NEWS-552). That feed was never switched on, and its code is removed.

The builder's rulings: the outlets are read through their verified Bluesky accounts, which need no key and carry Reuters and AP, who have no open feed of their own. Words shared between posts pick the candidates, so Claude is asked only about posts that may match. Two outlets make an event Working and never Reported, because both may be repeating one source. The headline is checked against the posts for copied wording and for numbers they lack.

**Why:** world events had one source on Home, CFP. Agencies and outlets read directly can be shown to every reader.

**What it rules out:** showing an outlet's own words or pictures, opening its site to read more, and an event becoming a story entry by itself. The terms are a plain reading, not legal advice. X is still not read (NEWS-123).
