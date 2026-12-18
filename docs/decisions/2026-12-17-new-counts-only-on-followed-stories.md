# New-entry counts only on followed stories (NEWS-449)

**Decision:** The dashboard read (`/api/dashboard`) gives a `newCount` only for stories the viewer follows; every other story has `newCount: 0` and shows its age. When a reader follows a story that has no stored read place (no `read_up_to`), the follow route sets one so that only the story's latest 3 entries count as new. A story with fewer than 3 entries counts them all; a story with none stores nothing. A read place the reader already has is never changed, and unfollowing keeps it.

**Why:** Phil decided on Dec 17 (Round 5, HomeOne board): a +N on every story is noise for a reader who follows a few. Starting a new follow with 3 entries new gives a useful first view instead of "everything ever".

**What it rules out:**
- Dropping counts on the Stories page and search for now: they keep true counts, because the Stories row says "nothing new" from a zero count and would be wrong for an unfollowed story with unread entries. The tester Home ticket (NEWS-459) can revisit.
- Counts on unfollowed stories (the trackers line and What's moving list followed stories only).
- Quiet still follows the true count: an unfollowed story with unread entries stays in Developing, with count 0.
- The read place is the time of the 4th newest unremoved entry dated at or before now, so entries that share that exact time are not counted as new.
- A story with no entries gets no read place at follow, so its first entry counts as new.
- With 1 to 3 entries the stored place is 1 ms before the oldest entry rather than no place, so later entries do not all count (a story that grows to 10 entries starts the follower at 3 new, not 10).
