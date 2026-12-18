# The admin guard fails closed (NEWS-445)

**Decision:** Phil accepted on Fri Dec 18, 2026 (about 9:15 AM ET) the four choices built into the admin-only guard on shared writes (topics, mutes, Refresh and the Brief actions):

- **Accounts off** (no Postgres): the only sign-in is the MVP password, which is the operator's, so a signed-in session that names no account is the admin. A leftover cookie that names an account is not.
- **`OPERATOR_EMAIL` unset with accounts on:** there is no admin, so the guard refuses everyone. There is no fallback admin.
- **Database down:** when the guard can't check the account, the request is not the admin's (`404`), including for the operator's own session. This matches the dashboard's `viewerFrom` rule.
- **No session or an agent token:** `401` from the session guard, which runs first, not `404`.

**Why:** Every choice fails closed. A reader can never reach a shared write by accident, at the cost of the operator losing those controls while the database is down or the email is unset. Accounts-off keeps the e2e stack, the accountless tests and a DB-less dev server working.

**What it rules out:** Any other way to get a session with no account while accounts are off (an invite link, a shared reader password). Adding one means revisiting the accounts-off rule in `mvp/server/src/auth/admin.ts`.
