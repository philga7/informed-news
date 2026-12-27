# Public showcase story pages, with the working tools behind login (NEWS-444)

**Decision:** Phil, Dec 26, 2026. After the infrastructure pause, some story pages open without a login, as the way new readers find the site:

- **Open to anyone:** a showcase view of a story that updates live, with clean link previews (Open Graph) and an RSS feed.
- **Behind login or a paid plan:** tracking several stories, alerts, the full panels, and the read-only MCP server ([NEWS-509](https://informedcrew.atlassian.net/browse/NEWS-509)).

Nothing is built yet. The ticket is [NEWS-524](https://informedcrew.atlassian.net/browse/NEWS-524). Until it ships, the signed-out site stays as it is: the landing page, How this works, and the one featured story.

**Why:** A reader who can open a real, current story sees what the labels and sources are worth before signing up. A frozen sample or a sign-in wall can't show that.

**To settle before building:** which stories are showcased and who picks them, which parts of a story page the open view leaves out, and what is free with a login and what is paid (there is no billing today).

**What it rules out:** A private or removed story on an open page, preview or feed; signed-out access to the full panels or to MCP; and a static copy that goes stale.

**Changes when built:** [A public read for the featured story](2026-12-19-public-featured-story.md) (NEWS-486) rules out any other public story read and more than one featured story. The showcase replaces those two limits. Its other rules stand, including the cache, the rate limit and the check that keeps private stories out.
