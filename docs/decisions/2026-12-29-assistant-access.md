# Read-only access for AI assistants (NEWS-509, NEWS-544)

**Decision:** Phil, Dec 29, 2026, "Go with all four recommendations", and later that evening the Settings drawing, "Build it as drawn":

1. **Where it runs.** On the site's own server, at `/mcp` on the API's public name, behind a key or a sign-in. It is not a program the reader installs.
2. **How an assistant connects.** First with an access key made in Settings (NEWS-544). Then with a sign-in, which the Claude apps need (NEWS-545).
3. **Private stories stay out,** the reader's own included.
4. **Who has it.** The operator's account at first. One setting, `ASSISTANT_ACCESS=everyone`, opens it to every account.

The builder's rulings: a key ends with the account's sessions, so a new password, a reset or a disable ends it for good. The operator's key reads as an ordinary reader, never as the admin. What an assistant asks for is not logged. The site now records when it received each entry, because "what's new since yesterday" must find a late report of an older event; entries from before have no such time, and none is made up. Text from entries is sent marked as source material, since it comes from outside and an assistant could mistake it for instructions. Morning, CFP, Breaking and the topic Briefs are left out of the first version.

**Why:** A reader's assistant can use the site's record with its labels and links kept, on any computer, with nothing to install. Shared stories alone mean a leaked key gives away nothing private.

**What it rules out:** writing or marking anything through a key, the admin's view through a key, a private story sent to an assistant, a key that outlives a password change, and a key stored or shown again after it is made.
