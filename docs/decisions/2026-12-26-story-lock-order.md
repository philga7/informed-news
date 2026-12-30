# One order for locking more than one story (NEWS-329)

**Decision:** Phil, Dec 26, 2026: a fixed lock order, not a retry. A writer that holds more than one story row takes them **branches before hubs, then by id in byte order** (`COLLATE "C"`), at the strongest lock it will need on each, so none is upgraded later. In `putStory`: the post's own story `FOR UPDATE`, its hub `FOR SHARE`, the target of a new link `FOR KEY SHARE`. A link already stored takes no lock on its target.

**Why:** Two agents re-posting stories that link each other each held their own row and waited on the other's, and Postgres failed one of them. Id order alone is not enough, because a reassign has always taken a hub's branches and then the hub. The reassign now sorts by the same rule, which matters when a branch has branches of its own.

**What it rules out:** A new writer that locks a hub before one of its branches, or several stories in any other order.

**Since NEWS-529** (Phil filed it on Dec 27, 2026), the admin's feature action and the one-off claim of unattributed rows follow the same order. The feature action locks the story being featured (`FOR UPDATE`) and the one featured before (`FOR NO KEY UPDATE`). It still takes its own advisory lock first, so no other story can become featured between its read and its locks. The claim locks every unattributed story `FOR NO KEY UPDATE` before it updates them.

**Since NEWS-536**, a reassign never waits for a branch lock while it holds the hub. A branch can be added while its first statement waits for the hub, and that branch is not locked yet. The reassign reads the branch ids without locking, and if there is a new one it rolls back and starts again, three times at most. After that it answers a conflict (409 on the admin route) with nothing changed.

**Since NEWS-540**, posts of one story id take turns: before it locks a story row, a post takes a transaction advisory lock made from the id (the two-key form, so it can't match the feature or schema lock). A second first post of a branch then finds the first one's row and locks it before the hub, not after. A post takes one such lock and no other writer takes it, so no circle of waits can pass through it. Posts of different stories don't wait, except two ids that share a hash. A first post that met another writer's is still told to retry.
