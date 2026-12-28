# Signing out ends the session on the server (NEWS-371)

**Decision:** Phil chose the approach on Dec 10, 2026 and settled the two open points in the backlog review of Dec 26, 2026.

1. **Signing out ends that session only.** Each sign-in puts a random id (`sid`) and its time (`iat`) in the signed cookie. Signing out lists the id in `revoked_sessions` (schema v18; one new table, no row rewritten), and the session check refuses a listed id. The account's other sessions go on. A sign-in with the site password alone works the same way.
2. **A session lasts 7 days from its sign-in, checked by the server.** Nothing renews it: a password change keeps this session's id and time. Rows older than 7 days are deleted at the next sign-out, since those sessions are refused for their age.
3. **When the database is down, topics and the Brief stay up.** A session the server cannot check is trusted for that request, as decided on Nov 20. What needs the database (stories, follows, settings, search, the live stream) answers `503` to a session that could not be checked, also when the database is already back (NEWS-526, Dec 28, 2026). It is not `401`, because the session may be fine, and the cookie stays as it is. Admin actions and a password change refuse such a session too, as before. The checks that need no database always apply, also with accounts off: a session with no id or time, or older than 7 days, gets `401`.
4. **Sign-out always clears the cookie and answers `{ ok: true }`.** If the record cannot be written, the failure is logged by its code only.
5. **The record is tried even just after a failed check.** The 10-second wait that spares pages a dead database does not apply to it, and a write that fails does not start that wait. Otherwise a short database fault would leave a sign-out unrecorded, and a failed write would switch the session checks off for everyone.
6. **Only signing out clears the cookie (NEWS-528, Dec 28, 2026).** A refused session gets `401` and the cookie stays. That answer can arrive after a new sign-in or a password change has set a newer cookie, and the browser would delete the newer one. A cookie with a bad signature still loses its signature cookie; the cookie library does that.

**Why:** the session is a signed cookie and the server kept nothing about it, so a copied cookie worked after its owner signed out, with no end date. Topics and the Brief are flat files, so refusing every session in an outage would take down pages that do not need the database.

**Accepted limits:**

- A copy of a session that was signed out, or a disabled account's session, can use topics and the Brief during a database outage and for up to 10 seconds after a failed check (`PREPARE_RETRY_MS`), when no session is checked. It can do nothing else (NEWS-526).
- After one failed check, signed-in readers can see "can't be reached" on Home and story pages for up to 10 seconds, even if the database is already back (NEWS-526).
- A sign-out that could not be recorded leaves a copy working until the session is 7 days old. The same goes for a server with no database.
- Signing in again without signing out first starts a new session and does not end the one before it: only signing out ends a session. A copy of the earlier one works until it is 7 days old.
- An open live stream is not cut at once. It checks the session again when it reconnects, within 10 minutes. If the session cannot be checked then, the stream does not open again until it can.
- Restoring a database backup loses the sign-outs recorded after it was made.
- Sessions from before this change have no id, so everyone signs in once more after the deploy.
- A browser keeps a refused cookie until it signs in again, signs out or the cookie expires. During a database outage, and for up to 10 seconds after a failed check, that browser gets what a copy of the session gets, routes that change shared Brief state included (NEWS-528).
- A site-password session made while the operator account could not be looked up has no stamp. When it is refused because that account is disabled or missing, the server records it as signed out, so a re-enable does not bring it back (Phil, Dec 28, 2026; NEWS-528). If it sends nothing that needs a sign-in while the account is disabled, or none of its requests could be checked and recorded, it still becomes the operator's after the re-enable, within its 7 days. The same goes for a saved copy of its first cookie, even if the browser's own later cookie was refused.

**What it rules out:** refusing every session while the database is down; a sign-out that ends the account's other sessions; renewing a session as it is used; a timer that cleans the table; a full session table.
