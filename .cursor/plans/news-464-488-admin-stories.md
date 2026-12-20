---
name: NEWS-464 + NEWS-488 admin Stories page with Feature on landing
overview: Shell-only admin Stories page on the NEWS-452/486 routes, with the NEWS-488 row action. Built inline in a Claude session (CLAUDE.md "SDD in a Claude session"); one reviewer sub-agent before the PR.
todos:
  - id: t1-client
    content: adminStoriesClient.ts (read, every action, filter, row-action rules) + unit tests
    status: completed
  - id: t2-page
    content: AdminStoriesBody/Page, route /shell/admin/stories, frame tab link, page unit tests
    status: completed
  - id: t3-e2e-docs
    content: Playwright spec at 1280/390/375/320, PRODUCT_SPEC, ROADMAP if needed, whats-new fragment
    status: completed
---

# Ledger

| Task | State | Notes |
|---|---|---|
| T1 client | done | TDD, tests first |
| T2 page | done | Feature toggle (NEWS-488) in the row actions |
| T3 e2e + docs | done | e2e is local only (not CI) |

Delete this file on the branch before merge (ship loop).
