# The shell follows live (NEWS-435)

Supersedes [the shell deploys from GitHub on each release](2026-12-15-shell-deploys-from-github-on-release.md) (NEWS-432) on when the shell deploys; the GitHub job itself stays.

**Changed Dec 19, 2026 (CI/CD pilot):** the bullet "Phil's approval click goes" no longer holds. Phil put the required reviewer back on `shell-production` (`philga7`, `can_admins_bypass: false`) as Gate 3 of the pilot, alongside the version guard; the rest of this decision stands. See [CLAUDE.md](../../CLAUDE.md#originator-and-gates-pilot) and [RUNBOOK "Deploying the shell"](../RUNBOOK.md#deploying-the-shell-news-435).

**Decision:** Phil decided on Thu Dec 17, 2026 (about 3:55 PM ET), taking every recommended answer, that the public shell on Cloudflare deploys only to a version the live API already runs:

- **No deploy on release.** `release.yml` cuts the tag and stops. It no longer calls `deploy-shell.yml` (NEWS-432 did). The order for every release is QA → live → shell.
- **A version guard is the gate.** `deploy-shell.yml` runs by hand only (`workflow_dispatch`, inputs `tag` and `rollback`). Before checking anything out, it reads `<PUBLIC_API_BASE>/healthz` and refuses unless the `version` there is the tag (`live API is at vA, not vB: promote live first`). A failed read refuses too.
- **Rollback skips the guard, but only goes back.** `rollback: true` puts an older shell back without the guard, since an older shell on a newer API is the normal rollback case. A tag newer than the version live reports still refuses, so rollback can't be used to get ahead of QA, and so does an API that can't be read or doesn't answer with JSON, since the shell is built against that address. The run's summary says the guard was skipped.
- **Phil's approval click goes.** The `shell-production` environment keeps its `main`-only branch rule but loses the required reviewer: with the guard in place, a second human gate adds a wait and no safety. This is a GitHub setting Phil changes himself.
- **Grok Bot runs the deploy** after live is promoted and checked, with `gh workflow run deploy-shell.yml -f tag=vX.Y.Z`, using a fine-grained GitHub token limited to this repo with Actions read and write only, kept on Grok Bot's machine. Phil can still run it from Actions.
- **One API address.** A repo variable `PUBLIC_API_BASE` holds the API origin. The guard reads it, and the workflow passes it to the static build (`build:static`), so the two can't point at different APIs. `build:cloudflare` keeps its fixed address for builds by hand.
- **`/healthz` shows the running version**, `{"status":"ok","version":"X.Y.Z"}`, from the same `readAppVersion()` the brief uses. `status` stays first and unchanged, so the Docker health check (`r.ok`) and the HetrixTools keyword `"status":"ok"` keep matching. A public version number is of little value to an attacker, and it is what the guard needs.

**Why:** v0.103.0 and v0.104.0 both reached news.informedcrew.com before QA finished, because the only thing between a new tag and production was Phil's approval click. The live API moves only after QA passes ([Promote, don't rebuild](../RUNBOOK.md#promote-dont-rebuild)), so tying the shell to what live reports keeps production from getting ahead of QA without relying on anyone remembering the order.

**What it rules out:** deploying the shell from a release or a tag push; triggering the deploy from the VPS automatically; a second approval gate; reading the version from a private route. The QA rebuild (a QA Worker on the same static build and a QA API under informedcrew.com) is separate, a design item before testers.
