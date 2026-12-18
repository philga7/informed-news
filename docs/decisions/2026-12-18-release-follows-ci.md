# Release follows CI; the tests run once per merge (NEWS-475)

**Decision:** Release no longer runs its own validation. It starts when the CI run for a push to `main` finishes and runs semantic-release only if that run passed, on the commit CI tested. Pre-Release Validation (`.github/workflows/pre-release-validate.yml`) and its `_legacy/mvp-web` build are retired. CI runs the shell work and the server work as parallel jobs; the required check **MVP build & typecheck** is a gate job that passes only when every CI job passed, so the ruleset is unchanged. A newer push to a pull request cancels that pull request's older CI run and Claude review; a run on `main` is never cancelled.

**Why:** every merge ran the full test suite twice (CI and Pre-Release Validation, each with its own Postgres), and the release waited on the second copy. One run on `main` is still kept, because the ruleset does not require a branch to be up to date before merging, so the merged commit is tested only there. The legacy build was an artifact for Vercel, which no longer hosts anything.

**What it rules out:** a release that has not passed CI on `main`; re-running the tests in the release workflow; cancelling a CI run on `main`. A Docker layer cache for the container check is left out for now, because buildx's builder image comes from Docker Hub, which CI moved off after the 429s on 2026-12-16.
