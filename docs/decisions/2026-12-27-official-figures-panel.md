# Official figures sit in their own panel, which only their feeder writes (NEWS-34)

**Decision:** Phil, Dec 27, 2026, on the first slice of Signals:

1. **Story.** The Iran conflict hub gets the first official figure.
2. **Figure.** US commercial crude oil stocks, from EIA's own weekly survey.
3. **Owner.** Official figures go in a separate "Official figures" panel. Only the feeder writes it. The Claude runner and Story Desk keep the story's existing Figures panel.

The builder's rulings: the panel's id ends in `:p-official`, and the runner leaves any panel with that ending alone. The feeder posts only when the number changes, and adds no entry to the timeline.

**Why:** An agent that posts its Figures panel whole would erase an official row in it. A box of its own also lets a reader tell an official number from one an agent found.

**What it rules out:** Official and agent-found figures in one panel, an agent correcting an official figure, and a feeder taking over a story's casualty and cost counts.
