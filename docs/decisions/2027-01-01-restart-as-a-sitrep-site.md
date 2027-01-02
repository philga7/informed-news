# The site restarts as a sitrep site, and the old code is removed (NEWS-573)

**Decision:** Phil, Jan 1, 2027: replace the site with a new one, where each story is a sitrep page, and restart the code. The repo's process stays.

- **New site, keep the stories.** The stories, entries, labels, links, figures and dates in Postgres move over. Topics, the Brief and Morning do not.
- **Map first.** Every story page opens with one large visual that suits the story: a map, connections, steps or a number. Most detail is folded and opens on a click or tap. The look is Phil's Ledger design system.
- **The old database.** Stories and entries move to the new site. The rest is deleted after the switch, not before (Phil, Jan 2, 2027).
- **Weather and Stocks** get pages of their own that can be customized. Only Phil sees them at first.
- **Updates** are to come sooner, cost less and need less work from Phil. How is settled when the updater is built.
- **The wipe.** The old server, shell, feeders, end-to-end tests and archives leave the repo. `apps/web` starts again with one page, a health check and the database connection. Release `v0.166.0` marks the last old code.
- **Until the switch, live stays on v0.166.0.** The VPS checkout stays on that tag, because the feeders run from it. No release of the new code goes to QA or live before Phil says to switch.

- **A fix to the live site before the switch** is made on a branch from `v0.166.0`. CI and semantic-release run only for `main`, so its tests are run by hand, and Phil tags the fixed commit by hand (`v0.166.1`). It deploys by that tag, as the [runbook](../RUNBOOK.md) describes. The `v0.166.N` numbers after `v0.166.0` are kept for these fixes, so the first release from `main` must be a `feat`, which makes it `v0.167.0`. A `fix` there first would take `v0.166.1` too, and one of the two releases would fail. Releases from `main` are the new site and are not for live. Until that first one, `/healthz` on the new site also says `0.166.0`, so the version alone does not tell the two apart.

**Why:** story pages are what Phil uses. Updates arrived late and cost too much, and working out what each story's page needed was too much work.

**What it rules out:** building on the old code, and deploying the new code over the old site before the switch. It deletes no stored data, and it changes none of the standing rules: evidence labels, no claim verdicts, no secrets in the repo, and no merge without Phil.
