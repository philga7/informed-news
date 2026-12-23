# Topics and the Brief need a sign-in (NEWS-365)

**Decision:** Signed out, the site shows a sign-in link instead of the topics, and the server returns no topic data. Phil decided it on Dec 21, 2026.

1. **Pages.** All topics, topic pages and Filtered out each show one link, "Sign in to see your topics", "Sign in to see this topic" or "Sign in to see filtered stories", in the form of the story page's "Sign in to see this story". It comes back to the same address. There are no topic names, counts, stories, Brief settings or Add story. A topic page says the same for a topic that does not exist, so the page does not tell which ids are real.
2. **API.** Every route in `mvp/server/src/services/briefRoutes.ts` except the overview is behind the session guard and answers signed out with the guard's own `401 { ok: false, error: "Unauthorized" }`.
3. **Overview.** `GET /api/brief/overview` still answers signed out, with only `{ ok: true, version, signedIn: false }`. It reads no store for that answer.
4. **"Signed in"** is the guard's account check from [NEWS-256](https://informedcrew.atlassian.net/browse/NEWS-256) (`isSignedInSession`), not the cookie flag. A disabled account, or a session from before a password change, is signed out here too.
5. **Unreachable is not signed out.** When the service can't be reached, the page keeps its own message and does not ask for a sign-in.

**Why:** Topic names and counts say what the reader is watching. The site has a public address now, so "anyone who can open it can read it" no longer means only Phil's private network. Hiding the topics on the page alone would leave them readable from the API.

**What it rules out:** reading the Brief without a sign-in, from a page or a script; a signed-out overview that carries topics, counts, notices, key status or refresh times; and a public Brief route added ahead of the guard.

**Not changed:** the landing page and its one featured story ([NEWS-486](2026-12-19-public-featured-story.md)), `/how-it-works` and `/healthz`.

**Replaces, in [DECISIONS.md](../DECISIONS.md):**

- 2026-12-06, My topics and topic pages (NEWS-312): a signed-out reader reaching All topics and topic pages from the header, the topic counts on the public overview, and the keywords being the only part held back from a signed-out reader.
- 2026-12-03, UI-first screens approved (NEWS-340): "signed-out access stays".
- 2026-11-12, Brief refresh banner (NEWS-218): the overview's `keysOn` and last fetch for a signed-out caller. They now need a sign-in; `version` and `signedIn` do not. The rest of that entry stands.
- 2026-10-31, private-network access (NEWS-111, NEWS-112, NEWS-181): "Anyone on Phil's private network can read the Brief". The network rules there stand.
