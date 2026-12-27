# Home's Stories and Quiet panels are opt-in (NEWS-518)

**Decision:** Phil chose on Sat Dec 26, 2026 (Option A) to take the repeats off Home. This changes the defaults in [Home panel settings](2026-12-18-home-panel-settings.md) and [One Home for every account](2026-12-18-one-home-for-every-account.md); the rest of both stands.

- **`stories` and `quiet` start off, for every account.** That includes accounts that already exist and never chose, the password-only sign-in, and a first settings read that fails. `trackers` is the only panel that is always on. `moving`, `topics` and `cfp` still start on.
- **Each has its own toggle in Settings.** `PUT /api/me/settings` now takes `stories` true or false. Hiding `trackers` is still 422.
- **An account that follows nothing keeps the "Your stories" box**, whatever its settings say.
- **Home keeps a way to the full list.** With the Stories panel off, a "Browse all stories ›" link to `/shell/stories` takes its place.
- **"Only trackers with news" shows only with the Stories panel**, because that list is all it narrows.

**Why:** a followed story with news was in the trackers line, in What's moving and in Stories · following first on one screen. The first two answer "what moved"; the Stories page is the directory.

**What it rules out:** a data migration. Rows exist only where a choice differs from the default, so an account that had turned Quiet off and on again counts as never having chosen, and Quiet is off for it now.
