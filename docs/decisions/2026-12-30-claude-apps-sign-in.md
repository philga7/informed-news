# A sign-in for the Claude apps (NEWS-509, NEWS-545)

**Decision:** Phil, Dec 29, 2026, on the drawing of the approval page and the Settings box: "Build it as drawn". It came with one limit he was told about: only Claude's own apps are accepted at first. This is the second step of [Read-only access for AI assistants](2026-12-29-assistant-access.md), and every limit there still holds.

The builder's rulings: the site's own server signs readers in, with the accounts it already has, and no outside sign-in service is added. Claude's published client and its one callback are fixed in the code, so nobody can register another and the server fetches nothing. Someone who isn't signed in can't make the server store anything. Claude's access lasts an hour. Each renewal replaces the refresh token, and an old one used again ends the connection, except within 60 seconds of its use, so that a lost reply doesn't cut the reader off. A connection nobody uses for 90 days ends. The tenth most recently used connection is the last one kept.

**Why:** The Claude apps have no place for a pasted key on a personal account. A sign-in on the site also shows the reader who is asking and where the answer goes before anything is shared.

**What it rules out:** another app signing in this way without a new decision, an answer sent anywhere but Claude's callback, open registration of clients, and a connection that outlives a password change.
