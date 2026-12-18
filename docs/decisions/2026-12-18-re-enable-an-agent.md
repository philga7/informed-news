# Re-enable an agent, and admin agents and categories routes (NEWS-453)

**Decision:** Phil approved on Thu Dec 17, 2026 (the AdminAgents board of the Round 5 drawings, [NEWS-444](https://informedcrew.atlassian.net/browse/NEWS-444)) that a disabled agent can be turned back on, and that the admin manages agents and categories from the site:

- **Enable re-enables the same token.** `agents enable --name <name>` and `POST /api/admin/agents/:name/enable` set `enabled` back to true. No new secret is made or shown. This replaces "disable is final for now: there is no enable" in the [agents decision](../DECISIONS.md) (NEWS-263). `rotate` still does not re-enable.
- **Admin routes.** `GET /api/admin/agents` (with when each agent last wrote), `POST /api/admin/agents/:name/disable | enable`, and `GET` and `POST /api/admin/categories`. Making and rotating tokens stay in the CLI. Categories follow the categories CLI's rules and are only added.
- **Last wrote** comes from the newest row the agent wrote, by that row's own time, with no schema change.

**As built (NEWS-453, for Phil to confirm at review):**

- Same guard as the accounts routes (NEWS-451): `404` to anyone but the `OPERATOR_EMAIL` account, `403` on changes from a session made with the MVP password alone.
- "Last wrote" uses a story entry's or Breaking item's `occurred_at`, a Morning card's `posted_at`, a CFP roundup item's `roundup_at` and a CFP footer note's day. An entry written now about an earlier moment counts as that moment, so the time can lag a backdated post. A real write time would need a schema change; none is made here.
- Disabling a disabled agent, or enabling an enabled one, answers `200` with the agent as it is.

**Why:** Round 5 brings readers beyond Phil, and the AdminAgents board shows a disabled token with a way back. Only the CLI existed, and it could not undo a disable.

**What it rules out:** minting or rotating a token from the site; deleting an agent or a category; renaming a category.
