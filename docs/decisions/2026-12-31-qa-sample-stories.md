# Sample stories on QA, and no brief that assumes fresh ones (NEWS-351)

**Decision:** Phil, Dec 31, 2026. A command, `qa-seed`, puts made-up stories on QA's first two followed topics: cards, citation marks, full stories and Filtered cards. They are fixtures checked in with the server, their titles start with "[Sample]", and they drop off after two days like any story. The command runs only where `INFORMED_NEWS_INSTANCE=qa`. Every QA brief either runs it before its browser checks or names the paid-provider step up front: which providers, one Refresh, and the keys taken out again.

**Why:** QA's provider keys are off by design, so its feed had been empty since Nov 12, 2026. The v0.161.1 pass stalled on checks that needed stories, and three were skipped to ship. The server's built-in sample is a single card, and it shows only when no article is stored.

**What it rules out:** copying live's data to QA, seeding when the server starts, telling QA by its port (both containers listen on 3001), and a pretend Refresh. A check of Refresh itself still needs the paid step.
