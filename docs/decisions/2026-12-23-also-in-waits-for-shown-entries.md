# "Also in" waits for a shown entry (NEWS-504)

**Decision:** Phil, Dec 23, 2026. A story's "Also in" list leaves out a tag that has entries when none of them is shown, meaning not removed and dated at or before the server's now.

- **Both sides.** The rule holds for the story being read and for the other story that shares the tag.
- **Everyone.** It is the same for every viewer, the writer and the admin included.
- **No entries.** A tag that no entry uses keeps showing.
- **Accepted limit.** The database does not record whether a tag was saved on the story itself or came with an entry. So a tag saved on the story also waits while every entry that uses it is dated ahead, and goes when they are all removed.

**Why:** An entry's tags are saved on its story at once. Without the rule, a tag showed up to about 24 hours before the entry that brought it. When every entry with the tag is removed, the reason for listing it is gone.

**What it rules out:** A new column that records how a tag arrived. Showing the tag early to the writer or the admin.
