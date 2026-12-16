# The public shell deploys from GitHub on each release (NEWS-432)

**Decision:** Phil chose on Tue Dec 15, 2026 (about 9:41 PM ET) to deploy the shell on Cloudflare from a GitHub Actions workflow, `.github/workflows/deploy-shell.yml`, instead of Cloudflare's Workers Builds or hand deploys alone. It updates the tooling line of [the shell on Cloudflare](2026-12-15-shell-on-cloudflare-not-vercel.md), which said deploys are by hand.

- `release.yml` calls it with the new `vX.Y.Z` tag after semantic-release cuts a release (a tag push can't start it: the release commit says `[skip ci]`). A run by hand from `main` with a tag redeploys or rolls back. Branches, pull requests and tag pushes never deploy.
- The build is host-neutral (`bun run --cwd apps/web build:cloudflare`, kept as an artifact). Only the last step is Cloudflare's (`wrangler deploy`, pinned, with a token scoped to the account and the `informedcrew.com` zone in the repo secret `CLOUDFLARE_API_TOKEN`).
- Phil also said this workflow change is done in Claude, not handed to Grok Build.

**Why:** the public shell moves only with a release, as the VPS moves only to a tag, so the shell and the API stay in step. Phil does not want the deploy path tied to Cloudflare: with the build in GitHub, another static host replaces one step.

**What it rules out:** Workers Builds (deploys on every push to `main`, and ties the pipeline to Cloudflare); deploying from a branch or a pull request; preview deploys.
