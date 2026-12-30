# QA on the ping, live and the shell on green (NEWS-435)

**Decision:** Phil, Tue Dec 29, 2026 (about 8:22 to 8:30 PM ET), for every release after v0.149.0:

- **QA starts on the ping.** When a release tag and its QA prompt are ready, Claude tells Grok Bot's informed-news bot directly. The bot starts QA then, without waiting for Phil.
- **Live and the shell follow on green.** If every QA check passes, the bot promotes live, checks it, and then runs Deploy shell with the same tag. The order stays QA → live → shell.
- **A failure stops it.** Any failed check stops the release where it is and is reported to Phil.
- **A stricter QA prompt wins.** If a release's prompt says to stop earlier, such as before live, the bot follows the prompt.
- **No GitHub approval.** The required reviewer on the `shell-production` environment is lifted. The branch rule (`main` only) and the live-version guard stay.

This replaces Gates 2 and 3 as the CI/CD pilot set them on Dec 19, 2026. Gates 1 and 4 stay: Phil decides every merge, and what gets worked on next.

**Why:** Phil wants a release he has told Claude to ship to go through without a second and third wait for him. QA, the image id check and the live-version guard still stand between a tag and production.

**What it rules out:** waiting for Phil between a green QA and live, or between live and the shell; carrying on past a failed check; merging without Phil; putting the bot's webhook address or key in this repo. It does not cover the RUNBOOK steps that need Phil's approval for their own reasons, such as a database move, an env change on the VPS or switching a feature on.
