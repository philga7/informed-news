# The OSINT source list drops Reuters and AP (NEWS-474)

**Decision:** Phil chose on Fri Dec 18, 2026 (about 2:18 PM ET) to remove the `Wires` group (reuters.com, apnews.com) from the OSINT card's fixed source list, `feeders/osint/sources.json`, with no replacement and no automatic dropping of sites in the job. The list is now News Desk's 17 feeds in four groups. This narrows the source list agreed on Dec 14 (NEWS-419).

**Why:** the OSINT job failed every run from its first morning (Dec 18) with HTTP 400. Once failed Claude calls carried Anthropic's message (NEWS-470), a dry run showed it: "The following domains are not accessible to our user agent: ['apnews.com', 'reuters.com']". Both sites block Anthropic's crawler, and the web search tool refuses the whole request when `allowed_domains` names one, so with them on the list the card can never post.

**What it rules out:** listing reuters.com or apnews.com again while they block Anthropic's crawler (a test checks the list); having the job drop refused sites and retry on its own (a separate ticket, if ever wanted); adding a replacement wire source without a dry run first.
