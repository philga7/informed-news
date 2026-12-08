# NEWS-343 (with NEWS-321, NEWS-352, NEWS-324): write a private story in the site

Step 5 of the UI-first order (ROADMAP row 16). Approach: SDD, built inline in the session, one fresh sub-agent review of the whole branch before the PR. TDD within each task. Data before UI.

Branch `feat/news-343-write-private-stories`. One commit per ticket, plus this plan's add and delete commits.
PR title: `feat(NEWS-343, NEWS-321, NEWS-352, NEWS-324): write private stories in the site`.

Status: **confirmed by Phil, Tue 2026-12-08 about 10:40 AM ET**: rule A (refuse at the door, read strictly), the password-only session is flagged and refused, and the scope and acceptance stand as proposed.

## Checked before planning (Tue 2026-12-08, about 10:30 AM ET)

- Step 4 merged: #384 squash `b49db91`, v0.74.0. CI on `main` green, including the container build and start (run 47840438257). Later commits #385 and #386 are docs only, with CI and Release green.
- No open PRs, so none touches `StoryTimeline.svelte`, `CfpList.svelte`, `dashboardRead.ts` or `breakingRead.ts`.
- The Jira text and comments of NEWS-343, 321, 352 and 324 match the handoff.
- Drawings read: NewStory, YourStory, Stories (button and Mine), PhoneWrite (step 6 only).

## What the store already gives (no schema change: stays v7)

- `putStory`, `putEntry` and `softRemove` take a `Writer`, and `{ userId }` works. A story a user writes has `created_by_user_id` and `written_by_user_id` set to that user. With `ownerUserId` set to that user, it is private.
- Agents cannot touch it. Another writer posting the story id gets 409 (`story id … is taken`). Its entries and Breaking items get 422 `missing`. Agent remove and correct get 404, and so does the ingest read-back (`hiddenFrom`). Tests pin each of these for a user-created story.
- An entry citation with no `sourceId` carries its own `url` and `label`, so the form's source links need no `story_sources` rows.
- Gap: `putStory` only adds categories. Edit details needs a category to be removed, so there will be a small store function to set a story's categories.

## Future-time rule (proposed; Phil confirms before its tests)

**Recommended:** refuse it at the door, and read strictly.

- "Now" is the server clock. A time more than **2 minutes** after it is in the future. A day-only entry is in the future when its date is after the server's UTC date plus one day, because a reader's local today can be one calendar day ahead of UTC.
- **Writes refuse the future (422):**
  - the user entry route (NEWS-343): the form also says so before sending;
  - agent ingest, for an entry's `occurredAt` and a Breaking item's `occurredAt` (NEWS-324). `docs/INGEST.md` "Times" gains one paragraph.
  - Neither touches stored rows, a range end (`occurredUntil`), CFP, Morning or story dates.
- **Reads keep NEWS-346's rule, ignore, don't clamp:**
  - the Home and Stories rows (NEWS-352) take their time and sort from the newest unremoved entry at or before now. A story whose only entries are in the future reads like a story with no entries.
  - The Breaking read stays at or before now (NEWS-324): an item up to 2 minutes ahead shows once its time comes, and anything further ahead is refused, so the sender is told.
  - The story timeline still lists every entry.
- Recorded in DECISIONS as one entry naming NEWS-343, 352 and 324.

Alternatives offered: (B) accept at ingest and read strictly, so `INGEST.md` is unchanged, the form only warns, and NEWS-324 is closed by recording that the delay is intended; (C) reads count up to now plus a tolerance (shown unclamped), which reverses NEWS-346.

## Tasks

1. **NEWS-321** `refactor(NEWS-321): share the user-scroll listeners`. `lib/dashboard/userScroll.ts` gets `trackUserScroll({ onUserScroll, onWindowScroll, onPageHide })`, which returns a teardown. It moves `GESTURE_HOLD_MS`, `SCROLL_KEYS`, and the wheel, touch, key and pointer logic out of both components. Failing helper tests come first. The existing timeline and CFP tests pass unchanged. No behaviour change.
2. **NEWS-352** (server, then shell if needed). Failing `dashboardRead` tests come first: a future-dated newest entry does not set `latestEntryAt` or move the story ahead, and past rows are unchanged. Home and Stories share `readStoryList`, so they agree. The fix is in the `latest` CTE (`occurred_at <= now`).
3. **NEWS-324** (after Phil's answer). Failing tests come first: an ingest of an entry or Breaking item more than 2 minutes ahead is 422, and one inside the tolerance is accepted and read once its time comes. The 24-hour bound, private rule and hide rule tests stay green. The shared check is `futureMoment(now)` in the store, used by user writes and ingest. Docs: `INGEST.md`.
4. **NEWS-343 routes** (`mvp/server/src/dashboard/privateStoryRoutes.ts`, mounted behind the session). The site makes every id.
   - `POST /api/my-stories` creates `{ title, status, nowSummary?, categoryIds? }`. It is always a hub, private to the signed-in user, who is also its writer. Answers 201 `{ id }`.
   - `PUT /api/my-stories/:id` edits details (title, status, summary, categories). Other story fields are kept. A changed summary sets `nowUpdatedAt`.
   - `POST /api/my-stories/:id/entries` adds `{ occurredAt, precision, headline, label, body?, changes?, tags?, sources?: [{url,label}], corrects? }`. `corrects` is the Correct button. Answers 201 `{ id }`.
   - `POST /api/my-stories/:id/entries/:entryId/remove` and `POST /api/my-stories/:id/remove` take `{ reason }`. They are soft removes, and the NEWS-265 reason rules apply.
   - `GET /api/my-stories/:id` is the writing screen's read: details, categories, `mine`. Entries come from the existing timeline read.
   - Who may write: only the owner. A session with no account, or a password-only session (per Phil's answer), gets 403. The admin, for another user's story, gets 403 (`only the owner can change a private story`). Any other user gets 404, the same as an id that does not exist. A shared story gets 404 here, because only the admin edits shared stories and that is not this ticket. A removed story gets 422 `story … is removed` on every write.
   - Validation: the `parseItem` field rules, labels and statuses from `vocabulary.ts`, and source links http(s) only. A source label that is empty becomes the link's host. Categories must exist (422).
   - Reads: add `mine` (owner is the viewer) to `DashboardStoryRow`. Tests show that a user's private story is hidden from other users, with a 404 or absent, on the dashboard, `/api/stories`, `/api/sources`, the timeline, the rail and the ingest read-back, and is visible to the owner and the admin.
5. **NEWS-343 shell.**
   - Stories: "New private story" in the heading line, a link to `/shell/stories/new`, shown to an account holder who can write. "Mine" joins the step 4 pills in `storyFilters.ts`.
   - `/shell/stories/new` is the NewStory artboard: title, status, summary, category pills, Create, Cancel. It goes to the writing screen on create.
   - `/shell/story/<id>/write` is the YourStory artboard:
     - the header has PRIVATE, the note, Edit details (which reuses the New story form, filled in) and Remove story (an inline reason);
     - the NOW summary;
     - "Add an entry" open above the timeline. Date and time start at now, local; an empty time means a day-only entry; the label select uses the eight fixed labels; what changed is one per line, tags are comma separated, and "Add another source" adds source rows;
     - the timeline (`StoryTimeline`, with an owner-only actions snippet): Correct (the entry form filled from the old entry, with "Correcting: <headline>") and Remove (an inline reason, "Remove entry" and "Keep it").
   - The normal story page gets a "Write" button for the owner. The admin and other users see none.
   - Leaving with unsaved typing warns, through `beforeNavigate` and `beforeunload`. There are no drafts.
   - The shell's form classes are reused, and no dialog is used. Phone: the optional fields sit in one block that step 6 can fold, as PhoneWrite draws.
6. **Docs:** PRODUCT_SPEC, WHATS_NEW (Dec 8), DECISIONS (the future rule; step 5 as built, which supersedes "There is no user-session remove or correct route" in the NEWS-265 entry for the owner's own private story), ROADMAP (step 5 row, row 16, the folded tickets), ROUTE_MAP (`/shell/stories/new`, `/shell/story/<id>/write`), INGEST (Times, if rule A).
7. **Verify and review:** server tests with Postgres, test:repo, test:shell-build (asserting the shell for the two new pages), shell unit and check in UTC, America/New_York and Asia/Tokyo, and the local Playwright suite. Browser checks at 1280, 390 and 375px as the owner, another user, the admin and the password-only sign-in, plus a seeded future entry and Breaking item. Then one fresh sub-agent review of the branch, the PR, and claude-review.

## Acceptance (proposed)

- [ ] A user with an account creates a private story (hub only), adds entries, corrects one and removes one with a reason, edits details, and removes the story with a reason.
- [ ] The owner and the admin see it on Home, Stories (and "Mine" for the owner), Sources, the story page and the rail. Every other user gets 404 or nothing on every read, the ingest read-back included.
- [ ] The admin cannot change another user's private story (403). Another user gets 404. The password-only sign-in and a session with no account get 403. An agent cannot post, correct or remove it.
- [ ] Entries are never edited, and a correction shows on the original.
- [ ] The future-time rule holds for the form, the rows (352) and Breaking (324), as recorded in DECISIONS.
- [ ] Unsaved typing warns before leaving. Times are stored in UTC and default to now, local.
- [ ] NEWS-321 changes no behaviour.
- [ ] Every test listed in task 7 passes, and CI is green with a run link.

## Ledger

- 10:30 AM ET: background checks done; plan written; waiting for Phil.
- 10:40 AM ET: Phil answered: rule A, the password-only flag, scope as proposed. Jira comment 10554; the four tickets are In Progress.
- 10:45 AM to 11:00 AM ET: built tasks 1 to 5 inline, with TDD per task. For NEWS-343, the route tests were written right after the route module, not strictly before it; they were run and confirmed against it.
- 11:05 AM ET: a fresh sub-agent reviewed the branch: 0 must-fix, 2 should-fix (old password sessions; "+N new" counted future entries), 5 nits. All were fixed except the reminder to delete the plan, which is the last commit.
- 11:30 AM ET: all suites green. Server 1511, test:repo 157, shell 718 in each of the 3 zones, check 0, shell-build 2, Playwright 59. Browser checks done at 1280, 390 and 375 in 4 roles.
