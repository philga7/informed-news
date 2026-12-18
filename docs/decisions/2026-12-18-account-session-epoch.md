# Re-enabling an account doesn't bring back its old sessions (NEWS-466)

**Decision:** Phil took every recommended grill answer on Fri Dec 18, 2026 (about 2:52 PM ET):

- **Where the epoch lives.** A `session_epoch integer not null default 0` column on `users` (schema v11, added only; no row rewritten). A session's stamp is made from the password hash and the epoch, so the session itself carries no new field.
- **Rollout.** At epoch 0 the stamp is exactly the one sessions held before v11, so deploying it signs nobody out.
- **When it bumps.** Disabling an active account adds 1. Enabling does not, and disabling an account that is already disabled does not either. A password reset keeps ending old sessions through the hash, as before.
- **Out of scope.** An open `/api/stream` connection re-checking the account after a disable stays a separate follow-up.

**Why:** before this, a disable only set `disabled_at`, and a cookie made before it worked again after a re-enable, as long as the password had not changed (found in review of NEWS-451, #459). The admin Accounts page (NEWS-463) adds a Re-enable button, so this lands first.

**What it rules out:** a session table or a new cookie field for this; signing every account out at deploy; bumping the epoch on enable or on a repeated disable; treating re-enable as a password reset (the old password still signs in).
