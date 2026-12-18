# Re-enable an account, and admin account routes (NEWS-451)

**Decision:** Phil approved on Thu Dec 17, 2026 (the AdminAccounts board of the Round 5 drawings, [NEWS-444](https://informedcrew.atlassian.net/browse/NEWS-444)) that a disabled account can be re-enabled, and that the admin manages accounts from the site as well as with the `npm run users` script:

- **Re-enable clears `disabled_at`.** The account signs in with the password it had, or with a reset one. The users script gains `enable --email <email>`, and the site gains `POST /api/admin/users/:id/enable`. This replaces "There is no command to re-enable a disabled account yet" in the [accounts decision](../DECISIONS.md) (NEWS-254).
- **Admin routes.** `GET` and `POST /api/admin/users` list and create accounts, and `POST /api/admin/users/:id/disable`, `…/enable` and `…/password` disable, re-enable and reset one. They reuse the users script's store functions. Only the admin (the `OPERATOR_EMAIL` account) gets through; any other signed-in account gets `404`. Create and reset return a generated password, shown once. The list adds each account's follow counts.
- **A seam for Supabase Auth.** Create and reset go through one issuer, so Supabase Auth ([NEWS-424](https://informedcrew.atlassian.net/browse/NEWS-424)) can replace how a password is made without changing the routes' shape.

**As built (NEWS-451, Dec 18, for Phil to confirm at review):**

- A session made with the MVP password alone reads the list but changes nothing (`403`), as it reads but does not write a private story (NEWS-343).
- The admin's own row cannot be disabled or have its password reset from the site (`409`), matching the drawing, which shows no actions on "your account".
- `started` is false while an account follows nothing and has no read place; a hide alone does not count.
- Re-enable keeps the account's password, so a session cookie made before the disable works again. The RUNBOOK says to set a new password as well when the disable was for a lost device or a leaked password.

**Why:** Round 5 brings readers beyond Phil, and the AdminAccounts board puts account management in the site, with a Re-enable action on a disabled row. Its routes did not exist; only the users script did.

**What it rules out:** a sign-up page or invite link (accounts stay invite-only); deleting an account; any admin role beyond the `OPERATOR_EMAIL` account. The pages themselves are the admin shell tickets.
