# Issue tracker: Jira (NEWS)

Issues and specs for this repo live in the **NEWS** project on Jira Cloud (`https://informedcrew.atlassian.net`). Use the Atlassian MCP server for all operations; there is no `gh issue` / GitHub Issues workflow here. Connection defaults: [`.cursor/rules/jira-news.mdc`](../../.cursor/rules/jira-news.mdc). Ticket body shape when filing: [news-ship-loop](../../.cursor/skills/news-ship-loop/SKILL.md) (§ Ticket description shape).

## Conventions

- Pass `cloudId: ebcd227d-1f6d-4a54-a6d7-cfe70e377a50` on every call. Scope JQL with `project = NEWS`. The MCP server is `atlassian-v2` (`https://mcp.atlassian.com/v2/mcp`).
- **Read an issue**: `getJiraIssue` with the key (e.g. `NEWS-91`). On v2, `getJiraIssue` and `searchJiraIssuesUsingJql` return a compact view by default, so pass explicit `fields` or `view: "evidence"` when you need descriptions, labels, or comments. Rich text is markdown or html, not ADF.
- **List / search issues**: `searchJiraIssuesUsingJql`, e.g. `project = NEWS AND status != Done ORDER BY rank`. Same compact-view rule as **Read an issue**.
- **Comment on an issue**: `addOrEditJiraIssueComment`. The body is markdown or html, not ADF.
- **Change status**: `listJiraIssueTransitions`, then `transitionJiraIssue` with `transitionId` (In Progress `"21"`, Done `"41"`) or `transitionName`. Status changes follow the ship ritual in [`.cursor/skills/news-ship-loop/SKILL.md`](../../.cursor/skills/news-ship-loop/SKILL.md); do not invent other transitions.
- **Create an issue**: `createJiraIssue` in NEWS only, and only after the user confirms the proposed issue (see the follow-up Jira gate in `news-ship-loop`).
- **Link issues**: `createJiraIssueLink` (e.g. **Relates** from a follow-up to the shipped key).

## Finding the ticket for a branch or PR

Work references NEWS keys rather than `#123` numbers:

- Commit subjects and squash-merged PR titles start with the key: `NEWS-91: retire review flow …`, `feat(NEWS-52): …`, `fix(news-52): …` (match case-insensitively).
- Feature branches usually carry the key (e.g. `feat/news-90-…`).
- PR bodies use `Closes NEWS-N` when the PR completes the story.
- While a story is in flight, its SDD plan lives at `.cursor/plans/news-<n>-….plan.md`. Read it alongside the Jira issue; the plan is deleted from `main` after Done.

Fetch the issue with `getJiraIssue` and treat its description (plus acceptance criteria and comments) as the spec. Pass explicit `fields` or `view: "evidence"`, because the default view is compact and omits those. Rich text is markdown or html, not ADF. Epic context and ordering live in [`docs/ROADMAP.md`](../ROADMAP.md).

## When a skill says "publish to the issue tracker"

Propose the NEWS issue (type, summary, description) to the user and wait for confirmation before calling `createJiraIssue`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.
