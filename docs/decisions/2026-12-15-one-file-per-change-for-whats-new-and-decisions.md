# One file per change for WHATS_NEW and DECISIONS, collected in a separate pull request (NEWS-425)

**Decision:** Phil decided on Tue Dec 15, 2026, taking every recommended answer from the grill:

- A pull request adds its own files and never edits the shared ones. What's new: `docs/whats-new.d/NEWS-<n>.md` (first line `date: YYYY-MM-DD`, then the reader-facing text). Decisions: `docs/decisions/YYYY-MM-DD-<slug>.md` (first line `# <title> (NEWS-<n>)`).
- The files are collected in a **separate docs pull request** after a batch ships, with `npm run docs:collect` (`scripts/collect-whats-new.mjs`). It folds the fragments into `docs/WHATS_NEW.md` under their dates and deletes them, and regenerates the index between the markers at the top of `docs/DECISIONS.md`. No workflow changes, and nothing is pushed to `main`; Phil ships the collect pull request like any other.
- A change with nothing for readers adds no fragment: the "No user-visible change." entry is dropped.
- Tests check the structure of the files and never whether the index is current. A freshness check would fail every pull request that adds a decision and bring the conflicts back.

**Why:** In nearly every batch, the merge conflicts landed in `WHATS_NEW.md` and `DECISIONS.md`, because each pull request edited the top of the same file and each later one needed `origin/main` merged in and CI re-run.

**What it rules out:** A feature pull request editing `WHATS_NEW.md` or `DECISIONS.md` (this one was the last), collecting inside `release.yml`, and rewriting the old entries.
