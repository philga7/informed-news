---
name: news-ship-loop
description: >-
  Informed News ship ritual for NEWS Jira items: transition In Progress, choose
  /tdd or /subagent-driven-development per Approach rule, confirm follow-up
  Jira items with the user, push/open PR, squash-merge to main when asked, mark
  Done, delete the SDD plan. Use when starting or finishing a NEWS-* ticket,
  opening/merging a feature PR, closing an epic after children are Done, or
  when the user says ship / merge the PR / close the ticket.
---

# NEWS ship loop

Codifies how Informed News work moves through **Jira ↔ git ↔ GitHub**. Does not replace product invariants in `AGENTS.md` or Atlassian connection details in `.cursor/rules/jira-news.mdc`.

**Companion skills / rules**

| Piece | Role |
|-------|------|
| `/tdd` | Focused red → green build (see Approach) |
| `/subagent-driven-development` | Multi-task build + review loop on a feat branch |
| `/fix-ci` | Diagnose and fix failing PR checks (CI-green path) |
| `ci-watcher` agent | Watch PR checks; report pass/fail + failure links |
| `/get-pr-comments` | Summarize review feedback on the active PR |
| `.cursor/rules/jira-news.mdc` | Always `project = NEWS` + `cloudId` |
| `.cursor/rules/no-subagent-timers.mdc` | End turn on background Tasks; no timer waits |
| User git / `gh pr` rules | Commit/PR formatting when those steps run |

This skill stays the **only** entry point for shipping NEWS work. `/fix-ci` and `ci-watcher` are helpers invoked from the CI-green step below — do not treat them as alternate ship rituals.

## When to use

- User names a **NEWS-*** item to implement (often with `/subagent-driven-development`)
- User asks to **open / merge a PR** for that work
- User asks to **close / Done** a story or epic after ship
- Controller would otherwise improvise Jira status or merge steps

## Hard stops (ask first)

Same spirit as SDD: do **not** push to a shared branch, open a PR, or merge to `main` unless the user asked (or an explicit standing instruction in the same turn). Marking Jira **Done** after a successful merge the user requested is part of this skill.

**Also ask first:** creating new NEWS issues from review leftovers — propose, wait for confirm, then file (see § Follow-up Jira gate).

## Atlassian defaults

- MCP: `atlassian-v2` (`https://mcp.atlassian.com/v2/mcp`; project entry in `.cursor/mcp.json`)
- Site: `https://informedcrew.atlassian.net`
- **cloudId:** `ebcd227d-1f6d-4a54-a6d7-cfe70e377a50` — pass on every call
- Project: **NEWS** only
- Common transitions (team-managed): **In Progress** `transitionId: "21"`, **Done** `transitionId: "41"`. `transitionJiraIssue` takes `transitionId` or `transitionName`. If a transition fails, call `listJiraIssueTransitions` and use the matching id.
- Reads (`searchJiraIssuesUsingJql`, `getJiraIssue`) return a compact view by default. Pass explicit `fields` or `view: "evidence"` when you need descriptions, labels, or comments. Rich text is markdown or html, not ADF.

## Loop

```
gate ticket ready
  → In Progress
  → plan + feat branch + /tdd or /subagent-driven-development
  → follow-up Jira gate (propose → user confirms → file or none)
  → update docs/PRODUCT_SPEC.md and add a docs/whats-new.d fragment (and a docs/decisions file when something is decided) on the feat branch
  → delete SDD plan on the feat branch
  → (user) push + PR
  → (user) squash-merge + delete branch
  → Done
  → (optional) epic Done when all children Done
```

### 1. Start work on a NEWS story

0. If the user did not name a key, pick from [docs/ROADMAP.md](../../../docs/ROADMAP.md) (not from open To Do alone).
1. Fetch the issue (`searchJiraIssuesUsingJql` / `getJiraIssue`) — confirm summary, acceptance, parent epic. The default view is compact, so pass explicit `fields` or `view: "evidence"` for the description, labels, or comments. Rich text is markdown or html, not ADF.
2. Transition to **In Progress** (`transitionJiraIssue` with `transitionId: "21"`, or `transitionName`, or the id from `listJiraIssueTransitions`).
3. Sync `main`, create `<originator>/feat/news-<N>-…` (`claude/`, `grok/` or `phil/`, and add the matching `builder-claude`, `builder-grok` or `phil` label to the PR; CLAUDE.md "Originator and gates (pilot)") (never implement on `main` without explicit consent).
4. **Approach** — before building, choose per ticket and state `ticket → approach → one-line reason`:
   - Use `/tdd` when the ticket touches one module or seam, adds no new public interfaces or dependencies, and fits in about 3 tasks or fewer.
   - Otherwise use `/subagent-driven-development`.
   - In a batch, choose per ticket; mixed batches are fine.
   - An explicit `Approach:` line in the prompt always overrides this rule.
5. If using SDD: write/commit the SDD plan under `.cursor/plans/`; run `scripts/sdd-workspace` + ledger.
6. Execute the chosen approach until final review is clean. Obey **no-subagent-timers**.
7. **Product spec and what's new** (required, same branch as the code). See § Product spec and what's new. Do this before push, so the pull request contains it.

### 2. Follow-up Jira gate (before ship)

After SDD final review is clean (or a focused build is ready to ship), **before** push/PR/merge — and again when presenting finish options if anything new appeared:

1. Triage leftovers that must not die with the branch:
   - Final-review Critical/Important items parked or deferred as out-of-scope for this PR
   - Deferred minors that need product tracking
   - Mid-epic discoveries that should become additional NEWS items (per `AGENTS.md` / roadmap rules)
   - Infra / process gaps found while shipping (e.g. CI not gating merges)
2. Present a short list: proposed issue type (Bug / Task / Story), parent epic (prefer Epic **K** [NEWS-83](https://informedcrew.atlassian.net/browse/NEWS-83) for bugs/intake; Epic **L** [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84) or the active epic for in-epic follow-ups), one-line summary, and why — or explicitly **None**.
3. **Do not create issues until the user confirms** which items (all / some / none).
4. After confirmation: create in **NEWS** only, link **Relates** to the shipped key, update [docs/ROADMAP.md](../../../docs/ROADMAP.md) (and `AGENTS.md` / `.cursor/rules/news-roadmap.mdc` when Current next changes). Commit those docs on the feat branch before PR; if discovered after merge, land them in a small `docs(NEWS-N)` PR (direct pushes to `main` are rejected; see § `main` requires CI).

Skipping the *ask* is the defect. “None” after an honest triage is success.

### Ticket description shape (when creating NEWS issues)

Use plain language. Prefer this shape (keep it short):

```
## Summary
<2–3 sentences: context + goal>

## Size
S | M | L

## Acceptance criteria
- [ ] …

## Edge cases / constraints
- …
```

Focus on why/what, not implementation. Do not invent architecture in the ticket body.

### Product spec and what's new

The Oct 26, 2026 trial is over. The rule below is the standing rule ([docs/DECISIONS.md](../../../docs/DECISIONS.md), [docs/ROADMAP.md](../../../docs/ROADMAP.md)). Do not roll it out to other repos yet. Revisit after informed-news runs 5 more pull requests under this rule.

Every ship-loop pull request follows both steps in the same PR as the code:

1. [docs/PRODUCT_SPEC.md](../../../docs/PRODUCT_SPEC.md) — plain-language list of what the product does now. Features and user scenarios. No implementation detail. Update it only when what a reader can do changes, and edit the scenarios. If behavior did not change, leave the file unchanged. Do not bump **Last checked** on an unchanged spec.
2. A [what's-new fragment](../../../docs/whats-new.d/README.md) — one file, `docs/whats-new.d/NEWS-<n>.md`, first line `date: YYYY-MM-DD` (the day you write it; the collect PR may correct it to the merge day), then what is true at merge for a reader of the app. A change with nothing for readers adds **no fragment** and writes no "No user-visible change." line. Deploy steps and post-merge steps stay in the pull request body. No commit jargon and no ticket-key lists in the text. **Never edit `docs/WHATS_NEW.md` in a feature pull request** (NEWS-425). When a line is no longer true: a stale `PRODUCT_SPEC.md` line is corrected in this PR, and a stale `WHATS_NEW.md` line is listed in the PR body under "Also in this PR" and corrected by hand in the next collect PR. List both under "Also in this PR".
3. A [decision file](../../../docs/decisions/README.md) when the change records something Phil decided — `docs/decisions/YYYY-MM-DD-<slug>.md`, first line `# <title> (NEWS-<n>)`. **Never edit `docs/DECISIONS.md` in a feature pull request.**

**Collect step.** After a batch ships, open one separate docs pull request (`docs(NEWS-<n>): collect what's new and the decisions index`, or no key) that runs `npm run docs:collect`. It folds the fragments into `WHATS_NEW.md` under their dates, deletes them, and regenerates the index in `DECISIONS.md`. It is the only pull request that edits those two files. Phil ships it like any other; nothing is pushed to `main`, and `.github/workflows` is not involved. Tests check only that the files are well formed, never that the index is current.

Leave semantic-release's `CHANGELOG.md` and its config alone. Do not hand-edit `CHANGELOG.md` to mirror `WHATS_NEW.md`.

The PR test plan includes the spec and what's-new items. Tick the spec item when scenarios changed, or when the file was left unchanged because behavior did not change. Tick the what's-new item when the fragment is in the diff, or when the change has nothing for readers and adds none. The CI item stays unticked until the green Actions run is linked.

### 3. Ship to GitHub (only when asked)

1. Ensure working tree is clean of secrets (never commit `mvp/.env`, `mvp/data/*.json`).
2. Confirm `docs/PRODUCT_SPEC.md` is updated and the what's-new fragment (and decision file, if any) is on this branch (see § Product spec and what's new).
3. `git push -u origin HEAD`.
4. `gh pr create` with:
   - **Title:** a Conventional Commit listing every ticket key in the scope, e.g. `fix(NEWS-131, NEWS-155, NEWS-174): …`. Use the highest bump type in the batch: breaking (`!`) > `feat` > `fix` / `perf` > no-release types; if every ticket is a no-release type, use the first ticket's type. The **PR title** check (`scripts/check-pr-title.mjs`) fails anything else. A key-less title is allowed only for an untracked `docs` / `chore` / `ci` / `test` / `style` / `build` change. See [CONTRIBUTING.md § Squash merges](../../../CONTRIBUTING.md#squash-merges-and-semantic-release-harn-10).
   - **Why every key:** a multi-ticket PR squashes to one subject on `main`. The per-ticket commits stay in the PR, but semantic-release and the changelog see only the title, so a key missing from the title is missing from `main`. PR #205 squashed as `docs(NEWS-165): …` and lost the NEWS-171 subject that way.
   - Body: Summary + Test plan + `Closes NEWS-N` when the PR fully completes the story. When the prompt asked for a grill, record each question and the user's answer in the body.
   - Test plan includes:
     - [ ] `docs/PRODUCT_SPEC.md` updated in this PR when behavior changed (scenarios edited). Left unchanged when behavior did not change. No **Last checked** bump.
     - [ ] `docs/whats-new.d/NEWS-<n>.md` has what is true at merge for a reader, or there is no fragment because nothing changed for readers. `docs/WHATS_NEW.md` and `docs/DECISIONS.md` are not edited. A stale `PRODUCT_SPEC.md` line is corrected in this PR, a stale `WHATS_NEW.md` line is listed in the PR body for the collect PR.
     - [ ] CI green (**MVP build & typecheck**), with the Actions run URL — tick only when that link is present
5. Opening the PR starts **automatic Claude Code review** (`.github/workflows/claude-review.yml`, Opus, comments only, against the acceptance criteria in the linked GitHub issue body and the pull request body first, then against `CLAUDE.md` "When reviewing a PR"; the job has no Jira access). Resolve findings (push re-runs it) before Phil's ship request — never merge without that request.
6. When the user asks to **merge**:
   1. **CI green** — invoke `/fix-ci` and/or the `ci-watcher` agent (do not improvise a parallel check ritual). Required check: **MVP build & typecheck** (see `main` requires CI). Watch until settled; on failure, `/fix-ci` applies the smallest fix and re-checks.
   2. **Link the green run before ticking CI** — from `gh pr checks` / `gh run view`, record the passing GitHub Actions run URL in the ship notes (and the PR body test-plan CI item). Do **not** mark the CI test-plan box until that green run link is present.
   3. **Refuse merge on red/pending** — do not run `gh pr merge` while a required check is failing, cancelled, or still pending. Tell the user the blocking check names/status and stop. GitHub rejects the merge anyway.
   4. **Only merge when required checks are green** and the green run is linked. Before merging, confirm the PR shows as mergeable without the admin bypass: `gh pr view <n> --json mergeStateStatus -q .mergeStateStatus` is `CLEAN` or `UNSTABLE`, not `BLOCKED`. `UNSTABLE` is a non-required check still running or failing, which GitHub still merges without the admin bypass. Then `gh pr merge <n> --squash --delete-branch --subject "$(gh pr view <n> --json title -q .title) (#<n>)"`. Passing `--subject` keeps the checked PR title as the squash subject even when the PR has one commit (GitHub otherwise uses that commit's subject).
   5. The admin role is a bypass actor in the ruleset but is not used for merges. Only the release deploy key bypasses, and only for the release commit. Merging on red needs the user to change the ruleset themselves; do not do it for them.
7. `git checkout main && git pull --ff-only origin main`

### `main` requires CI

The repository ruleset rejects any update to `main` without a passing **MVP build & typecheck** check, so there are no direct pushes to `main`, for people or agents. Everything, including plan deletes and roadmap fixes, lands through a PR. Details and key rotation: [CONTRIBUTING.md](../../../CONTRIBUTING.md#main-requires-ci-ruleset).

### 4. Close the Jira item

1. Transition the story to **Done** (`transitionJiraIssue` with `transitionId: "41"`, or the id from `listJiraIssueTransitions`).
2. The SDD plan file (`.cursor/plans/news-….plan.md`) should already be gone: delete it as the last commit on the feat branch before the PR merges. If one slipped onto `main`, remove it in a small `chore(NEWS-N)` PR.
3. If the user asks to close a **parent epic**: verify children are Done (JQL), then Done the epic.

### 5. Controllers must not skip

| Step | Skip? |
|------|--------|
| In Progress at start of build | No |
| Follow-up Jira gate ask (propose or None) | No |
| Create follow-ups without user confirm | Yes — stop and ask |
| CI green via `/fix-ci` / `ci-watcher`; green run linked before ticking CI; refuse on red/pending | No |
| Done after user-requested merge | No |
| Push/PR/merge without user ask | Yes — stop and ask |
| Plan delete on the feat branch before merge | No (unless user says keep it) |
| `docs/PRODUCT_SPEC.md` updated in the same PR when behavior changed; left unchanged when it did not. No **Last checked** bump | No |
| A `docs/whats-new.d/NEWS-<n>.md` fragment for what is true at merge (none when nothing changed for readers). A stale `PRODUCT_SPEC.md` line is corrected in that PR, a stale `WHATS_NEW.md` line is listed in the PR body for the collect PR | No |
| Edit `docs/WHATS_NEW.md` or `docs/DECISIONS.md` in a feature PR | Yes — add a fragment or decision file; the collect PR folds them in |
| Hand-edit `CHANGELOG.md` for the reader-facing note | Yes — leave it to semantic-release |

## Examples

**User:** “Do NEWS-54 via /subagent-driven-development”  
→ In Progress → plan/branch → SDD → follow-up Jira gate → update `docs/PRODUCT_SPEC.md` and add the what's-new fragment → stop at finish options (do not merge until asked).

**User:** “Merge the PR to main”  
→ (if gate not done yet, run it first) → plan already deleted on the branch → required checks green → squash-merge → pull main → Done on the NEWS key.

**User:** “Close NEWS-48”  
→ confirm children Done → Done on epic.

**After NEWS-89 final review:** propose prune-store / UX bug / tech-debt tickets → user confirms → file NEWS-100–102 (+ ROADMAP) → then ship when asked.
