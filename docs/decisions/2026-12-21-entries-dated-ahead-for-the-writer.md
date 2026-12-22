# The writer sees entries dated ahead (NEWS-361)

**Decision:** Phil, Dec 21, 2026, 7:53 PM ET. A private story's writer sees an entry dated ahead straight away on the writing screen, marked with when it goes live. This changes one line of the Dec 8 rule ("One rule for times after now" in [DECISIONS.md](../DECISIONS.md)), which hid such an entry from the writing screen too.

- **Readers' rule unchanged.** The Home and Stories rows, the story page timeline, the rail and the +N still leave out anything after the server's now, for everyone, the writer and the admin included.
- **The writing screen** lists entries dated ahead with the others, newest first, each marked "shows at <time>" in the viewer's time and zone. Correct and Remove work as on any other entry. The note after Save says the entry is listed below and when it shows.
- **The read.** `GET /api/stories/:id/timeline?ahead=1` adds entries dated after now only when this session may write the story: its owner, who created it in the site, signed in by email. Anyone else who asks gets the normal answer, with no error and no hint. That covers the admin on someone else's story, a story an agent wrote for the reader, every shared story, and the password-only sign-in.
- **When the time comes** while the screen is open, the mark goes within half a minute, by the viewer's clock. The entry is already in its place, so nothing is loaded again.

**Why:** A day-only entry is stored at 00:00 UTC of its date. A writer in Tokyo at 8:00 AM who adds one for today could not see, correct or remove it until 9:00 AM; saved just after midnight, or further east, the wait is up to about 14 hours. Readers do not need it sooner, so the one rule for reads stays.

**What it rules out:** Counting a day-only entry once its date has begun anywhere, or in the viewer's zone. Showing entries dated ahead on any other screen, or to the admin on another user's story.
