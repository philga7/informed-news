# Every source has a record, and every feed reports its runs (NEWS-551)

**Decision:** Phil, Dec 30, 2026, on the three choices in the design ("Let's go with what we know best."): all five plain feeds report (Weather, Market, CFP, EIA, BLS), not only the two figures; a stopped feed shows on the admin Agents page and as one line on Home for the admin alone; and a new source can't go live until its terms are settled, while Market (Yahoo Finance) and CFP (Citizen Free Press), whose terms are unclear, stay up marked "settle before other readers".

The builder's rulings: the records are one file, `feeders/sources.json`, which the feeders' tests and the server both read. The site keeps one row per feed, replaced by each report, with no history. "Not running" is worked out when the page is read, from the feed's cron line and a three-hour grace, so it does not depend on the feed that died. A run that stops before reading its source never clears a failure. A feed whose runs only ever stop early shows as not reading after five days, long enough for a holiday weekend. Rows are counted over the whole feed before anything is picked out, so a quiet place on a map (NEWS-35) will not read as a broken feed. A lost report never fails a run.

**Why:** a run that fails sends a Telegram line, but a cron that stops sends nothing, and the Agents page cannot show the figure feeders working. Open-Meteo's licence asks for a link beside its data and the site had none.

**What it rules out:** a feeder that reads an address with no record, a new feed with unsettled terms, and reports from the Claude jobs, which read the web and not one source. The terms are a plain reading, not legal advice.
