# The Sitrep Bar, with a line Claude writes at each check (NEWS-523)

**Decision:** Phil, Dec 30, 2026, picked version A of the drawing ("Build A, with the bold line"): the top of the NOW box gets a bold line of one or two sentences written with each check, its label, when the story was checked and is next due, and a "How we know" button that opens in place. The NOW text, its fold and the Brief stay as they were.

The builder's rulings: the line and the record of the check are one story panel (kind `check`) that the runner posts with every check, so there is no schema change and no extra Claude call. The site works out the line's label from the entries it rests on, the weakest winning, as for briefs. The record counts only for the check it was made at, so a later check by an agent that keeps none reads "not recorded" instead of showing old facts as new. It holds how many searches were made and the host names the results came from, never the words searched for. Late means an hour past due, the Checks page's rule. The runner refuses a line whose numbers are not in the entries it cites, and drops the line, not the check.

**Why:** a new reader should see in one look where a story stands, how fresh that is and what it rests on. The NOW text is a paragraph and says none of the last two.

**What it rules out:** a line whose label Claude picks, a check time or source the site did not record, showing the searches themselves, and a bar on a closed story. Version B, the check time and the box without a line, was not chosen.
