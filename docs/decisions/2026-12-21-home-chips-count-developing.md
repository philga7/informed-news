# Home's category chips count Developing stories only (NEWS-413)

**Decision:** Phil chose this on Mon Dec 21, 2026, about 7:53 PM ET. Home's category chips, and their numbers, come from Home's Developing rows. A category whose only stories are Quiet gets no chip. The number does not change with "Only trackers with news". A chosen chip stays while it is chosen, even at 0, and the order is unchanged. The server's counts and the Stories page pills stay as they are, so they can be higher than Home's chips.

This supersedes the line in the Stories page entry of [DECISIONS.md](../DECISIONS.md) that the Stories pills and the dashboard's Developing chips always give the same counts, and reads NEWS-407's "categories with at least one story" as at least one Developing story.

**Why:** the server's count includes Quiet stories, but Home's chips filter Developing only (Quiet is its own box). A category with only Quiet stories got a chip that left Developing empty.

**What it rules out:** filtering Quiet from Home's chips, and keeping the server's counts on Home.
