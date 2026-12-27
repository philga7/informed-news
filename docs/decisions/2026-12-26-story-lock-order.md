# One order for locking more than one story (NEWS-329)

**Decision:** Phil, Dec 26, 2026: a fixed lock order, not a retry. A writer that holds more than one story row takes them **branches before hubs, then by id in byte order** (`COLLATE "C"`), at the strongest lock it will need on each, so none is upgraded later. In `putStory`: the post's own story `FOR UPDATE`, its hub `FOR SHARE`, the target of a new link `FOR KEY SHARE`. A link already stored takes no lock on its target.

**Why:** Two agents re-posting stories that link each other each held their own row and waited on the other's, and Postgres failed one of them. Id order alone is not enough, because a reassign has always taken a hub's branches and then the hub. The reassign now sorts by the same rule, which matters when a branch has branches of its own.

**What it rules out:** A new writer that locks a hub before one of its branches, or several stories in any other order. It does not cover the admin's feature action, which still takes the story being featured and then the one featured before, or the one-off claim of unattributed rows.
