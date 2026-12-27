# Opt-in live telemetry for geographic stories (NEWS-34, NEWS-35)

**Decision:** Phil, Dec 26, 2026. Signals ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) and Places ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)) may include live telemetry, inside those two Epics and not as a new one:

- **Only for stories about a place or a theater, and only when it is turned on for that story.** It is off for every other story.
- **Only what falls in the story's area:** each pull is limited to a bounding box.
- **From public feeds:** `adsb.lol` (aircraft), AISHub (ships), FAA NOTAMs (airspace notices), USGS (earthquakes), NOAA (weather) and NASA FIRMS (heat detections).
- **A list first.** A map is an optional tab.

**Why:** For a story about a strait or a border, what moved there is evidence. For most stories it is noise, so it is opt-in.

**Feed terms, checked Dec 26, 2026. Settle each one before its feeder is built:**

- **AISHub** gives an API key only to a station that shares its own live AIS feed, allows one request a minute, and does not allow passing its raw data to others ([join](https://aishub.net/join-us), [API](https://aishub.net/api)). As it stands we can't use it: we would need our own receiver, and an answer on whether showing positions to readers counts as passing data on.
- **FAA NOTAMs:** access to the new NOTAM service is by request to the FAA ([FAQ](https://www.faa.gov/about/initiatives/notam/faqs)).
- **adsb.lol** says it will require an API key, given to those who feed it data ([API](https://github.com/adsblol/api)). That page states no license for the data.
- USGS, NOAA and NASA FIRMS were not rechecked. Slice 3 of NEWS-34, the sources file, records terms and credit for every source.

**What it rules out:** Telemetry on a story that did not opt in, a map as the first view, tracking a named person's aircraft, a strike guessed from a heat detection, and telemetry shown without its source and time.

**Replaces:** in NEWS-35, "live ship and flight tracking" under Out of scope, for stories that opt in. The rest of that list stands, and so does the floor of one pull every 30 minutes until Phil changes it. The ticket is [NEWS-521](https://informedcrew.atlassian.net/browse/NEWS-521). The [Dec 23 review](2026-12-23-osint-projects-review.md) stands: no sidecars, small feeders of our own.
