# Monitor the Situation (feeder)

The rules the Monitor the Situation feeder (`feeders/mts/`, [NEWS-552](https://informedcrew.atlassian.net/browse/NEWS-552)) follows. The item's shape is [INGEST.md](../INGEST.md#breaking). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders). Why it is for the admin only is in the [decision](../decisions/2026-12-30-monitor-the-situation-in-breaking.md).

- **Source:** `https://monitor-the-situation.com/v1/events`, the last 24 hours of events as JSON, every 5 minutes with a free key.
- **What posts:** an incident as it happens (`is_live` true), at severity 3 or more (of 5) and confidence 56 or more (their "Verified"). A reaction, a statement, or an event they can't class never posts. `MTS_MIN_SEVERITY` and `MTS_MIN_CONFIDENCE` change the two limits without a release.
- **Our label, never their score:** a report by an official agency (USGS, NOAA, GDACS) makes it Official, linked to that report. One publisher makes it Single outlet. Several make it Working, because the reports they count may repeat each other. Nothing is labelled Reported.
- **Links:** the first news report (a post on X only when there is no other), and "Events by Monitor the Situation" to the event's page, the credit their terms ask for. An event with no report to link waits.
- **Only the admin sees it.** Every item is sent `adminOnly`, so other readers, search, stories and other agents never get it. It names no story and goes on no timeline.
- **Once each:** the id is `mts:<their id>`, and the state file keeps the newest 5,000 posted. A later change of title or score changes nothing. An event that grows past the limits posts then, with the time it was first recorded.
- **First run:** the last hour only, and nothing older is ever posted.
- **Failure:** one retry at least a minute later, longer when they ask for it, up to two minutes. A refused key is not retried. An empty answer is a failure. Telegram gets one line for the first failure in a row.
