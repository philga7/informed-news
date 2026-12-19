# What's new

Plain-English notes for someone who reads the app. Newest first.

Each ship-loop pull request adds a fragment in [whats-new.d/](whats-new.d/README.md) for what is true at merge for that reader, or adds none. A collect pull request (`npm run docs:collect`) folds the fragments in under their dates. A line that is no longer true is listed in the PR body and corrected by hand in the next collect pull request. Deploy steps stay out of these notes.

This is not the release log. Releases are recorded in `CHANGELOG.md` by semantic-release. Do not hand-edit `CHANGELOG.md` to mirror these notes.

## 2026-12-19

On Topics, the Brief's Settings button (language, stories, about and filters) is now called "Brief settings", so it is not confused with the Settings link in the header. Old #settings links still open it.

The admin has an **Admin** link in the header, which opens the Accounts page. From there the admin invites a reader (the temporary password shows once, with Copy), resets a password, and disables or re-enables an account. No one else sees the link, and anyone else who opens the page gets "404 Not Found".

When the news service can't be reached, Home and story pages now say so plainly, with a "Try again now" button, and try again by themselves (after 30 seconds, 60 seconds, then every 2 minutes). A device that is offline says "You're offline", and a server fault says "Something went wrong on our side". If the service drops after Home has loaded, you keep what you had, with a line saying when it was current, and Follow and Hide are off until it is back. Sign-in now tells a network failure apart from a wrong password.

First sign-in now opens a short picker: choose the stories (and, if you like, topics) you want to follow, or skip it. Home with nothing followed shows a "Your stories" box with the four most recently updated stories and a Follow button on each, and What's moving starts on All.

Morning stays on the operator's account. Any other account is sent no Morning cards, no Weather on the trackers line and no weather-alerts time, and its Morning pages and Market lines answer not found, so the operator's places, tickers and holdings never reach another reader's browser. The operator who turns Morning off in Settings gets the same.

## 2026-12-18

On Home's Breaking rows, a label's panel says "This update: 1 source." only when the row shows a source name or a link.

Stories you followed before followed-only counts arrived now start the same way a new follow does: only their latest 3 updates count as new, not every update they ever had.

If your account is disabled and later turned back on, every device that was signed in before stays signed out: sign in again with your password. Your follows and read places are as you left them.

There is a Settings page for every reader, linked from the header. Choose which Home panels you see (each saves as soon as you tap it, on every device), change your password (your other devices are then signed out), or sign out.

Home is the same page for every account. "What's moving" has a Yours/All switch: Yours shows the stories you follow and the Breaking news about them, and it is where Home starts when you follow a story. Your choice is remembered in this browser. "Developing stories" is now "Stories · following first".

Every label on an update is now a button. Tap it to see what that label rests on, how many sources the update has, and a link to how labels are set. Esc or a tap elsewhere closes it. The same label works on Home's Breaking rows. Each update on a story page also has a quiet Report link that opens an email with the story and update already filled in.

A bot that was turned off can now be turned back on. Its existing token works again, and no new token is made.

A disabled account can now be re-enabled. It signs in again with the password it had, and its follows and read places are as it left them.

On the dashboard, a "+N new" count now shows only on stories you follow; other stories show how long ago they were updated. When you follow a story you have not read before, its latest 3 entries start as new (all of them when it has fewer than 3). A story you have already read part of keeps its place.

Refresh, Add story, Remove, Less like this and Edit topics are now for the admin only. The topics, mute rules and Brief are shared by everyone, and a refresh spends the operator's budget, so other signed-in readers no longer see these controls, and the server refuses those changes from them. Every reader can still read the Brief and the topics, follow or hide a topic, give feedback, and mark stories read.

## 2026-12-16

CFP rows on Home now link to the story itself, not to Citizen Free Press's own page. The link is named for the site it opens, marked as found through CFP, for example "nbcnews.com (CFP)". A row whose source can't be found still links to CFP and reads "Citizen Free Press". Rows already on Home keep their old links.

## 2026-12-15

- The site also opens on the open web at news.informedcrew.com (live since 2026-12-17), served by Cloudflare and talking to the API at news-api.informedcrew.com, with no Tailscale needed. Links to a story, a topic or an old Brief address open there as they do on the Tailscale address, which stays as it is (NEWS-423).
- After 10 failed sign-in tries from one place in 15 minutes, or 20 for one account, the sign-in page and the Topics password field say "Too many failed sign-ins. Try again later." until the 15 minutes are up. A successful sign-in is never counted (NEWS-422).
- No user-visible change. The repo no longer carries an SSH key pair, and a test now fails if a private key is ever tracked (NEWS-421).
- One update to a story can now send up to 500 of its sources, up from 200, so a long-running story like the Iran war keeps updating when its writer sends the whole list each time (NEWS-427).

## 2026-12-14

**No user-visible change** from the recent-entries read for agents (NEWS-420): an agent checking a story can now read its latest entries, so the Claude runner sees the whole recent timeline before it checks a story.

**No user-visible change** from the OSINT job (NEWS-419): the weekday OSINT card can now be written by a script on the VPS that asks Claude, reading only a fixed list of sources, in place of News Desk Bot. It stays with the bot until the switch.

**No user-visible change** from the BLUF job (NEWS-418): the morning BLUF card can now be written by a script on the VPS that asks Claude, in place of informed-news Bot. It stays with the bot until the switch.

**No user-visible change** from the Claude runner (NEWS-417): tracked stories can now be checked by a script on the VPS that asks Claude, in place of Story Desk Bot. Each story moves to it one at a time, starting with US borders.

**No user-visible change** from the CFP feeder (NEWS-416): Citizen Free Press items can now be posted to the CFP block by a script on the VPS. Nothing posts them until it is switched on.

**No user-visible change** from the Market feeder (NEWS-415): the Market card can now be posted by a script on the VPS instead of Grok Bot. It stays with Market Bot until the switch.

**No user-visible change** from the feeder base and the Weather card feeder (NEWS-414): the Weather card can now be posted by a script on the VPS instead of Grok Bot. It stays with Weather Bot until the switch.

Home's Developing chips now show only the categories that hold stories, instead of all 24 with most at 0. The Stories page still lists every category.

**No user-visible change** from reading a story's close date with the story itself (NEWS-409): a story page reads its story, close date and removal in one query.

**No user-visible change** from a browser test for Stories' Include closed (NEWS-408).

Reloading Home no longer moves CFP and Quiet. Home now waits a moment for your topics, so the Topics heatmap appears with its tiles already in place instead of growing or shrinking after the page shows.

**No user-visible change** for readers from handing a tracked story to another agent (NEWS-411): the operator can now move a story, with its branches, from one bot to another with `npm run checks -- reassign`.

Reloading Home or a story page while signed in no longer moves the header. Search now appears together with Refresh and the update times once the page has loaded, instead of first and then sliding over, and the browser now keeps the shell's fonts, so a reload uses them straight away instead of checking them again.

A corrected Morning post keeps its day: a correction to Friday's Market brief posted on Saturday still shows "latest on file: Fri" and links Friday's page, instead of reading as today's.

Topic names on Home's Topics heatmap now wrap only between words. A word too long for its tile, such as "Government" on a narrow phone, ends in "…" instead of breaking in the middle; the full name is still read out and shows when you hover.

On a phone, the header no longer grows when its update times arrive: the times line's room is kept from the first paint. Signed out, the date line sits in that same row, so the header is a little taller.

**Closed stories.** A story that is over can now be closed. It leaves Home and keeps everything: on Stories, check **Include closed** to list closed stories (each shows when it closed and its final summary), and a closed story's page shows a Closed box with the final summary in place of NOW. Search still finds them. If the story starts moving again and is reopened, it comes back everywhere.

**No user-visible change** from the due-read index (NEWS-402): the site finds an agent's due stories faster as closed and finished ones pile up.

**Stories you follow now come first** on the Stories page and in Home's Developing list, newest first among themselves, then the rest as before. Filters still only narrow the list. Press Follow and the story moves to the top as soon as the list reloads, a moment later; Unfollow puts it back. The trackers line, Quiet, What's moving and search keep their order.

**Story categories** are set up: World and one for each topic (Iran, Israel, Government Shutdown and the rest). They appear as category pills on Stories and as chips over Developing on Home, each with how many stories it holds, so stories that bots tag with them can be filtered by them. The operator can add more with `npm run categories`.

## 2026-12-13

**No user-visible change** for readers from due checks: an agent can now ask the site which of its tracked stories are due a check (`GET /api/ingest/due`).

**No user-visible change** for readers from `npm run checks`: the operator can list the tracked stories' next checks, make one due now, or skip one.

**No user-visible change** from the roadmap test: the Next order check now also pins the Round 4 ticket links (NEWS-379 to NEWS-387).

**Search** is here. Press ⌘K on a Mac (Ctrl-K on Windows and Linux) on any page, or use the Search button in the header, to find stories you can see by title or NOW line, your topics by name or keyword, and the outlets cited in the last 30 days. An empty box offers quick links to Home, Stories, Topics, Sources and today's four Morning pages. Use the arrow keys and Enter to open a result, ⌘-Enter or Ctrl-Enter for a new tab, and Esc to close. On a phone, the magnifier beside Refresh opens it as a full-width sheet. Hidden stories and topics are never searched, and neither are private stories you can't see.

**No user-visible change** from removing the dashboard's old My topics box layout, which the Topics heatmap replaced; All topics and topic pages keep their My topics column as it was.

The header's update times use shorter words on a computer screen, "Updated 9:00 PM · CFP 9:02 PM · alerts 9:59 PM · next 9:00 AM", so the row has room for Search and the live chip. The header also keeps its height while it loads, so the page no longer moves down a few pixels when the times and Refresh appear. On a phone the times line is unchanged.

**No user-visible change** from the builder notes: `CLAUDE.md` now spells out the PR title rule (ticket keys in the scope, never in the subject).

## 2026-12-12

The dashboard's My topics list is now a **Topics heatmap**: one tile for each topic you have not hidden, the ones you follow first, each showing "N shown · M out" and shaded a deeper blue the more stories it showed in the last two days (no tint at 0). Tap a tile to see its counts and why it is shown on one line under the grid; tap again to close it. The › on each tile opens the topic's page, and All topics › opens the full list. When nothing has shown a story in two days it says so. Hidden topics never appear, not even while it loads. Follow, Hide and Unhide are on All topics and the topic pages.

The Market card on the dashboard now shows a small line beside S&P, Nasdaq and VIX: how each has moved over the last 7 days with a Market brief. A day with no brief (a weekend, say) shows as a dashed grey gap. The figures are unchanged: a fall is still red with a minus sign. If the lines can't load, the figures show on their own and the card does not move.

The dashboard now updates live while you have it open. New items wait at the top of What's moving behind "↑ N new · show", so nothing jumps while you read; tap it to put them in. Counts change in place, and nothing you have not read is marked as read. A small chip beside the update times says LIVE, RECONNECTING…, OFF (with the time of the last good read) or PAUSED while the tab is hidden; tap it for a one-line explanation, and press Escape to close it. If live updates can't connect, the page still checks every 5 minutes.

The dashboard's Breaking box is now **What's moving**: one list, newest first, of the last day's Breaking items and every developing story with something new for you. A Breaking row shows how long ago it was next to its time, the headline, its label and source. A story row shows its status, "+N new", the headline, its NOW line and how far you had read. The "ago" times update once a minute, quietly. The list shows 8 rows, then Show all. The note about Telegram pings is gone with the old Breaking box.

With a keyboard or a screen reader, the dashboard now goes in the order you see on a phone: trackers, What's moving, Morning, Developing, My topics (now the Topics heatmap), CFP, Quiet.

## 2026-12-11

**No user-visible change** from the test speed-up: the story timeline's tests now run their five-second timer on a fake clock instead of waiting it out.

Stories, Sources, All topics and each topic page now show grey placeholder shapes while they first load, instead of a blank page under the header: filter pills and list rows on Stories, outlet rows on Sources, and topic pills, story cards and the My topics column on the topic pages. The topic placeholders show no topic names, so a topic you hid never flashes. Switching the range on Sources still keeps the old list until the new one arrives.

The dashboard has a new layout. Under the trackers line, the four Morning cards sit in one slim row: BLUF and OSINT show their first two sentences, Weather shows three places with the temperature now and today's high and low plus any alert, and Market shows just its figures; each card's full page still has everything. Below that, Breaking (now What's moving) and Developing stories fill the wide left column, and My topics (now the Topics heatmap), CFP and Quiet sit in a narrower column on the right. Each Developing story is now one line (status, headline, new count or age, Follow and Hide); the NOW line is on the story page. CFP opens with 5 rows (plus every new one), and Quiet is folded until you open it. On a phone the order is trackers, Breaking (now What's moving), Morning, Developing, My topics (now the Topics heatmap), CFP, Quiet.

While the dashboard or a story page loads, grey placeholder shapes now hold each block's place, so the page no longer sits blank under the header and the blocks don't jump when the data arrives.

Sources keeps its range and open rows when you come back from a story with Back: All time stays on All time, and every outlet you had open stays open. Clicking **Sources** in the header while you are on Sources resets it to Last 30 days with every row closed.

## 2026-12-10

The OSINT Morning card's body text is now the same color as the Market and BLUF bodies, instead of dimmer.

**No user-visible change** from the next-order update. What gets built next is written down. The pages of the app are unchanged.

The Weather card's table now fills the whole card on the dashboard, so the last day column sits near the card's right edge instead of leaving a gap.

The Morning cards on the dashboard match the mockup: data in Geist Mono on a cool grey palette; Weather shows the high bright and "/low" dim (blue at 32° or under) with hairlines between places, and "+1" in its header while it has news; Market shows a down move in red with a true minus; "latest on file" is amber; and each card's link says what the full page adds, such as "Full page: all locations, all days" or "Full page · Wed Nov 11 · 4 sections".

The browser tab says "Topics · Informed News" on All topics, and "<topic> · Topics · Informed News" on a topic page. The header's date and update times now appear a moment after the page loads, in your own time zone, instead of flashing a server time first.

Following or hiding a story or topic, on the dashboard, the story page or any other page, no longer lets the background refresh run at the same time. Links keep their own colors on Filtered and Stories, and on a phone the Filtered scope buttons, story titles, the story page Write link and the Sources story link are 44px tall to tap.

## 2026-12-09

Each Morning card on the dashboard now opens a full page for its day: click the card, or **Full page ›** at its foot. The page shows the whole post: Weather's forecast for every place and day with its written summary, every Market quote and note, the OSINT desk briefs, and for BLUF the day's other cards and Breaking list. Step to the previous or next day, switch to another card for the same day, or pick a day from the last week. A day with no post shows the latest earlier one, marked "as of".

The header keeps itself current (the clock ticks, and the times and run status re-read every few minutes and when you return to the tab), the name links home, and a closed **More** shows its ▾ at any width.

## 2026-12-08

The app fits a phone. On a narrow screen every page stays one column and never scrolls sideways: the header has the name and Refresh, then the four links, then one short "Updated" line you can tap for the other times. Pill rows scroll sideways on their own, story rows put the status, +N and time on top, a story's side panels fold under the timeline, Sources rows are two lines, and the writing screen folds its optional fields under **More**. Buttons and links are big enough to tap. A very long word no longer pushes the dashboard wider than the screen, on any screen.

On the dashboard, Quiet now comes last when the page is one column, and the Morning heading no longer shows "6–8 AM".

Weather leaves the trackers line once you have scrolled past the Weather card, as CFP does. Jumping to the card alone does not clear it, and a newer forecast brings it back.

A story page no longer lists an entry dated ahead, or counts it as new, until its time comes. A day-only entry counts from the start of its date in UTC, so one for today can wait a few hours in zones ahead of UTC.

Sources shows the year on dates from an earlier year, such as "Nov 8, 2025".

Signed out, the Brief on All topics and topic pages no longer shows **Mark as read** or **Mark all as read**.

You can write your own private stories. **New private story** on the Stories page starts one: a title, a status, and optionally a summary and categories. Its writing screen lets you add entries (a date, a label and a headline; details, what changed, tags and source links if you want), fix an entry with **Correct** (a new entry that says what it corrects), and take one down with **Remove** and a reason. **Edit details** changes the title, status, summary and categories, and **Remove story** takes the whole story down with a reason. Only you and the admin can see these stories. **Mine** on Stories lists just yours, and your story's page has a **Write** link back to the writing screen. Leaving with unsaved typing asks first. Writing needs a sign-in with your email; signing in with the site password alone can read but not write.

A story page now shows when an entry corrects an earlier one, and when a later entry corrects it.

An entry dated a few minutes ahead no longer shows as "just now" or moves its story to the top of Home and Stories. It counts once its time has come. An entry or Breaking item sent more than 2 minutes ahead of the site's clock is now turned away, so the sender is told instead of it staying hidden.

## 2026-12-07

**No user-visible change.**

**No user-visible change** from this note. The pages of the app are unchanged.

A story page now says "Refresh failed. Try again." when a refresh you start there fails, and "Log in on Topics to refresh" when you are signed out, the same as the dashboard. Every shell page shares one refresh in the header; nothing else about Refresh changed.

There is a **Sources** page. **Sources** in the header lists the outlets your stories cite, most cited first, with each outlet's group, how many citations and stories, and when it was last cited. Open a row to see the articles and the stories that cite them. It covers the last 30 days, or **All time**. It shows what was cited, not a rating.

There is a **Stories** page. **Stories** in the header lists every tracked story you can see, quiet ones and branches included, with the most recently updated first. Filter it by category, by status (Developing, Active, Stalled, Waiting) or to the ones with news. Each row has Follow and Hide, as on the dashboard. In a story's breadcrumb, Stories and each category now link there.

"Stories updated" in the header no longer shows a time later than now. An entry posted with a time a few minutes ahead used to move it forward; that entry now counts once its time has come.

The Add story box on All topics and topic pages is readable again. Its heading and labels were pale grey on white; they are now dark text.

The My topics box on the dashboard now matches the mockup: a rounded card that lists four topics, the ones you follow first, with an **All topics** link when more are left. Each topic shows "N shown · M filtered out" on the same line as its name, with the shown number brighter, and a topic with nothing shown is dimmed. "why shown" is still closed until you open it.

## 2026-12-06

Topics now have pages. **Topics** in the header opens All topics: the topic Brief, with a row of topic pills and your **My topics** list beside it. Each topic has its own page with its stories from the last two days, how many were shown and how many were filtered out. All the Brief's tools are still there: Add story, keyword filters, More, full stories, Like, Less like this and Mark as read. Editing your topics moved behind **Edit topics**.

My topics also fills its box on the dashboard. Each topic shows "N shown · M filtered out" and a "why shown" line you can open, which names the topic's level and a few of its keywords, and says "nothing new since" a day when a topic has been quiet for more than two days. **Follow** lists a topic first; **Hide topic** takes it out of My topics and All topics for you only, and "1 hidden topic · Show" brings it back. Hiding does not stop fetching.

Opening the site shows the dashboard, the same page as the shell home, whether you are signed in or not. The older Brief address now opens All topics, and an old shared story link opens its topic's page with that story open. Signed out, All topics and topic pages stay readable, and signing in brings you back to the same page. Edit topics and Filtered out link back to All topics.

## 2026-12-05

The story page now matches the Round 2 mockup at the top: a breadcrumb ("← Home", then Stories and the story's categories), the status in a coloured box on one line with when it was updated and how many entries it has, and the NOW summary in its own box. Long words and links in the title, the hub line and that line now wrap instead of pushing the page sideways.

A link from a Telegram message now says so: a blue "Opened from Telegram · jumped to the entry it was about" note sits at the top with a Dismiss button, and the entry it was about is marked "From Telegram". Dismiss hides the note and a reload does not bring it back. If you were signed out, signing in now brings you back to the same story and entry.

When you open a long story at a linked entry, the +N now clears once you have scrolled and both the newest and the oldest new entry have been on screen, whichever way you scrolled; before, it could stay or need a scroll back up. The caught-up line reads "✓ Caught up. The +N is cleared." The facts line says "1 entry" for a story with one.

On the timeline, a tag called Official no longer gets a second Official chip. With a chip on, "show more" keeps going until another matching entry appears, the footer counts matching entries, and it goes away when none are left. When the last "show more" removes the footer, the keyboard focus moves to the first new entry, and "No entries match." is read out by screen readers.

In the story's side column, a seats bar can show the whole chamber, with the empty seats at the end and the "to govern" mark in its true place. A story that runs past 60 days shows entries per week, and past a year entries per month.

## 2026-12-04

The dashboard now matches the Round 2 mockup: boxed blocks, Developing beside Quiet, CFP beside My topics, and boxed Morning cards with a wider Weather card. Every shell page has the same header, with a status dot (green after a good run, red after a failed one), when stories, CFP and weather alerts last updated, the next run, Refresh, and today's date.

"N trackers have news" now counts CFP and Weather too, and each tracker is a link to its story or block. CFP leaves the line once its +N clears. A new "Only trackers with news" switch narrows Developing to stories with new entries and is remembered in your browser.

Breaking shows "Telegram pings open the story at the new entry" when it has items. CFP's +N no longer counts removed rows. "Refresh failed" goes away once a later run succeeds. A Follow, Hide or Unhide failure now shows next to the button you used, and after hiding a story "Hidden. Undo" sits where it was. A branch whose hub was removed still says which story it is part of, without a link. Weather place names no longer break in the middle, and the cards drop to two columns, then one, so the forecast table fits its card on screens 375px and wider. The operator's account sees "Removed on <date>: <reason>" above removed stories, entries and Breaking items.

## 2026-12-03

The dashboard, sign-in and other shell pages now sit flush with the edge of the window. When the whole dashboard fits on screen, CFP’s +N clears after about five seconds.

Once a story is removed, a bot cannot add a new branch under it or a new related-story link to it, and following, hiding or marking it read answers Story not found for everyone but the operator.

Removed items now say so instead of showing data unavailable. A removed story's page shows one line with the date and reason. A removed update shows that line in its place on the story, and a removed CFP row shows it in its place on the dashboard. A removal line is never marked new or counted. The operator's account still sees a removed story and its removed updates as they were; a removed CFP row is one line for everyone.

A bot can correct an update it owns, or remove a story or an item it owns. On the dashboard, a removed story stays visible only to the operator's account. Morning shows the latest card that was not removed.

A story link that names an entry still opens on that entry, highlighted. If that entry value is blank, or not an id, the story opens at the top with no error.

On a story page, a column on the right now shows the story's seats, upcoming dates, how many entries landed each day, the sources cited in those entries, and related stories. A panel with nothing to show is left out. On a narrow screen that column sits under the timeline. A private story, or a story you hid, does not appear under related stories, and the page does not say one was left out.

**No user-visible change.** A second agent still cannot post an update on a private story, including when the story becomes private at the same moment.

**No user-visible change.**

**No user-visible change.** The pages of the app are unchanged. A bot that reads an item back now also sees the name of the bot that wrote it.

**No user-visible change.** The app works as before. Only the names of the developer test commands and two server files changed.

The order of the remaining screen work was recorded. **No user-visible change** from that.

## 2026-12-02

On a story page you can now filter the timeline: one chip at a time for a tag or for Official entries, and a "New only" switch if you have an account. The page opens with the newest 10 entries (more when needed to show everything new), and a line at the bottom shows 10 older ones at a time. A filter that hides a new entry does not mark it as read.

On a phone, the dashboard's Morning cards now stack one above the other, and the Weather table stays inside its card instead of making the page scroll sideways. If the table is ever wider than its card it scrolls inside the card, and long place names or weather lines wrap.

The dashboard home now shows the Breaking block: every Breaking item from the last 24 hours, newest first, each with its time, headline, a label chip (such as Official or Reported) and its source. The headline opens the story, at the entry when there is one. The source name opens the original page. A row about a private story says Private, and hiding a story removes its Breaking rows.

The dashboard home now shows the CFP block: the newest roundup items with their time, topic, source link and status, a blue mark and +N on what you have not read, a read-up-to line, Show all, and the footer. Scroll past the line and the +N clears. A CFP item can now be posted as confirmed.

**No user-visible change** from two server fixes: a `CORS_ORIGINS` entry written with a trailing slash, such as `https://news.example/`, now allows that origin (NEWS-293), and a story's two read times are now saved in one step (NEWS-289).

## 2026-12-01

The old Kite pages are gone. The app is now the dashboard and the Brief only: `/` and `/latest/…` are the Brief, `/shell` is the dashboard, and Topics and Filtered out are at `/shell/topics` and `/shell/filtered`. Any other address, including `/about`, `/transparency`, `/feedback`, and the old `/radar`, now shows a plain not-found. The Brief refresh bar no longer has a Feedback link and the footer no longer has Transparency. Your Like / Not relevant choices are still saved and still shape the next refresh; in a Filtered reason the `feedback:<id>` citation is now plain text instead of a link. Running locally, `npm run dev` now starts the server and the dashboard.

**No user-visible change.** The operator's `npm run users` now works in the container image.

The dashboard now has a sign-in page at `/shell/sign-in`. Enter your email and password to sign in as your account and land on `/shell`; the email can be in any case. A wrong password and an email with no account get the same refusal. Signed out, `/shell` and a story page now link to this page instead of Topics. Topics keeps its MVP password field.

On a story page with an account, a box above the timeline now lists what changed since you last opened the story. Its heading is "What changed since you last opened this story", and on the right it shows when you last opened it and how many entries are new (for example "Wed 10:00 PM ET → now · 2 entries"). Each new change is a line marked +, newest entry first; an entry with no change bullets shows its headline. When the story has an "unchanged" note, it follows as a line marked =. The box stays for that visit after the dashboard +N clears, and is not shown when you have no account, no stored read place, or nothing new.

On a story page, a long string with no spaces, such as a web address, in the NOW line or in an entry's text, headline, tag or source name now wraps inside the card, so a phone no longer scrolls sideways.

On a story page, the story's Updated time in the header now ends with the short zone name (such as ET), like the last-opened time and the timeline.

Topics and Filtered out now open inside the dashboard, at `/shell/topics` and `/shell/filtered`, with the dashboard's dark look and its Home and Topics links. They do what the old pages did: add, edit, move and remove topics, add and delete mute rules, see what the last refresh dropped and why. Links to Topics and Filtered out in the dashboard, the story page and the Brief now go to these pages. Following or hiding a topic and the shown and filtered counts on the dashboard are not part of this change.

## 2026-11-30

**No user-visible change.** The story timeline's muted grey stays as the Round 2 design draws it.

On a story page, the "you last opened" time in the header now ends with the short zone name (such as ET), matching the divider in the timeline.

The story page timeline now follows the Round 2 design: a boxed card with a date column beside each entry. Each entry shows its weekday and date, then the time in your zone with a short zone name (such as ET), and no longer says how long ago it was. New entries have a blue bar, the highlighted entry is boxed, and source links are small tags with an arrow. On a phone the date sits above each entry.

**No user-visible change.** Pushes to the repository no longer deploy to Vercel.

**No user-visible change.** A story's timeline read now also carries the story's "unchanged" note and earlier summary, or null when none is set. No page shows them yet.

## 2026-11-29

On a story page, when no read place is stored yet, every entry is now marked NEW, as on the dashboard, with no "you last opened" divider. A story page too short to scroll now clears the dashboard +N and says you are caught up about five seconds after the new entries are in view, including when opened with `?entry=`. Leaving sooner leaves the count, unless you try to scroll the page (without `?entry=`), which clears it at once. Selecting text does not clear it early.

The bare address `/latest` now opens the Brief, the same as `/`. It used to show a not-found page. Links like `/latest/world/1` work as before.

**No user-visible change.** Pull request checks no longer install, check or build the Kite app, and the container image is built and started only on pushes to `main`.

On the dashboard at `/shell`, a Follow, Hide, or Unhide that fails now says so and leaves the list as it was. A Refresh that fails or never starts says "Refresh failed. Try again.", or "Log in on Topics to refresh" when you are signed out. An older failed request for a story no longer shows after a newer request for the same story; a failure for a different story always shows. Follow and Hide buttons are named with the story title for screen readers. The hidden list's control reads show or hide and can close the list as well as open it. The last fetch time adds the short weekday when it is not today.

**No user-visible change.** The server now sends cross-origin (CORS) headers only to origins listed in the optional `CORS_ORIGINS` setting. With it unset, browser pages on other origins can no longer read API responses.

**No user-visible change.** For the operator, `users list` now prints each account's id first, so it can be given to a bot as the owner of a private story.

**No user-visible change.** A story's timeline and the read-marker check load faster on long stories. The page and its answers are unchanged.

## 2026-11-28

On the dashboard at `/shell`, a developing, quiet, or branch title opens that story's page at `/shell/story/<id>`. On a branch, the hub name opens the hub's story. Hidden titles in the foot are not links. Follow and Hide stay on each row.

The story page uses the same Home and Topics header as the dashboard. Signed out, it asks you to sign in on Topics. It shows status, when the story was updated, cadence when there is one, entry count and oldest date, and when you last opened it when known. The NOW line is the current summary. Follow and Hide work on the page; hiding stays there and can be undone. Entries are newest first, with local time and relative age on timed entries and a UTC date only on day entries. With an account, newer entries than your last place are marked NEW, with a divider under that block. Scrolling past the whole block clears the dashboard +N, and the page says caught up and how many cleared. On a later visit when nothing is newer, it says caught up without a count. A link with `?entry=<id>` highlights that entry. A sign-in with no account sees shared stories only, without follow, hide, or new marks. A private story opens for its owner and the operator and says Private; anyone else sees Story not found.

**No user-visible change.** A bot can now ask the server for the list of stories it may see, each with its status and latest update, so it does not repeat an update. The Brief is unchanged.

## 2026-11-27

The Brief and the dashboard now use the Geist typefaces: Geist Sans for text and headings, and Geist Mono for times, kickers, uppercase labels, counts, badges and buttons. The fonts load from the app itself.

## 2026-11-26

The dashboard is at `/shell`, on a dark page with dividers rather than boxes. Signed in, you see which stories have news, the developing stories, and the morning cards (a short brief, weather, the market figures, and a watch line). You can follow a story or hide it. Hiding takes it off your list, and you can show the hidden titles and put one back. The home page was still the Brief then. Since 2026-12-06 the home page is the dashboard and the Brief is on All topics. While a refresh is running, the Brief says so, including after you reload, and the last fetch time is in your local time.

Bot tokens: no user-visible change. Each bot that sends stories to the server now has a token of its own, which can be turned off or replaced without touching the others, and the server records which bot wrote each story, update and item. The Brief is unchanged.

Bot token command: no user-visible change. The operator command that manages bot tokens now also runs inside the server's container. The Brief is unchanged.

## 2026-11-25

**No user-visible change.** Which status label each value on Grok Bot's pages becomes, and who writes each Morning card, are written down. The Brief is unchanged.

**No user-visible change.** The server's read-back of a Morning item now names its card `card`, the same as when it was posted. A post that points at a story, update, source or hub that does not exist now gets an error naming that field and id, with no database detail. The Brief is unchanged.

**No user-visible change.** Sample Breaking items, CFP items, and Morning cards from Grok Bot are now saved as test data, so the new dashboard can be tested and built against real content. Nothing loads them into the app. The Brief is unchanged.

## 2026-11-24

**No user-visible change.** The plan for how bots and readers will add and change stories, when anything is deleted, and how a story moves into the site is written down. The Brief is unchanged.

## 2026-11-23

**No user-visible change.** Two real Iran stories are now saved as test data, so the new dashboard can be tested and built against real content. Nothing loads them into the app. The Brief is unchanged.

**No user-visible change.** The plan for the sample stories the new dashboard is built against is written down. The Brief is unchanged.

**No user-visible change.** The last open choices about following, hiding, and private stories on the new dashboard are written down. The Brief is unchanged.

**No user-visible change.** Grok Bot can now send stories, story updates, Breaking items, CFP items, and Morning items to the server, which keeps them for the new dashboard. Nothing shows them yet. The Brief is unchanged.

## 2026-11-20

**No user-visible change.** The server can now hold user accounts, each reader's place on the new dashboard, and what each reader follows or hides. Signing in on Topics still takes the password. The Brief is unchanged.

## 2026-11-17

**No user-visible change.** The choice of what each reader can follow, hide, or keep private on the new dashboard is written down. The Brief is unchanged.

## 2026-11-16

**No user-visible change.** The database can now hold what the new dashboard and story pages will show. Nothing reads it yet. The Brief is unchanged.

**No user-visible change.** CI now type-checks the Playwright test files and their test-stack helpers. The Brief is unchanged.

**No user-visible change.** The decisions behind the new dashboard and the order it will be built in are written down. The Brief is unchanged.

## 2026-11-15

**No user-visible change.** A follow-up from Claude on an open pull request runs the same checks as the first push. The Brief is unchanged.

**No user-visible change.** VPS checkout updates are done by release tag. The Brief is unchanged.

**No user-visible change.** Release checks on main can run the database tests again, so a version can be cut. The Brief is unchanged.

**No user-visible change.** QA signing in as its own database role is an operator step. The Brief is unchanged.

**No user-visible change.** The QA database refuses connections from roles other than the QA role. The Brief is unchanged.

## 2026-11-14

**No user-visible change.** The Brief is unchanged. Wiring QA to its database is an operator step. A QA command cannot start its own database. Stopping one copy of the app leaves the shared database network in place.

## 2026-11-13

**No user-visible change.** Recording the dashboard direction does not change the Brief.

## 2026-11-12

The Brief shows the app version. After you sign in, it also says whether the provider keys are on and how the last fetch ended. Refresh is only there once you are signed in. If the keys are off, the button is disabled and the status line says the provider keys are off. While a fetch is running, the button stays disabled. Opening the Brief during that fetch keeps “Refreshing…”, checks until the fetch finishes, then shows the result, and does not start another fetch.

## 2026-11-11

On the Brief, if the model answers a full-story request with a response the app cannot read, the card now says the full story could not be built because the AI response was malformed. Before, it showed the generic “could not be loaded right now” message. It does not retry on its own, and you can try again.

On the Brief, opening a story right after a refresh is more likely to load its summary and full story. The server now waits longer for the model when you open a story, and, if the first attempt times out, cancels it and tries once more with a fresh request. “Could not be loaded right now” still appears when the model really can't be reached.

The Brief's status line now checks whether the scoring (TypeSafe) and summary (Ollama) keys are set on the running app right now. After you turn the keys on, loading or reloading the Brief no longer says “not configured” because of an earlier refresh that ran without them. With a key missing, the line still says so.

On the Brief, if the connection drops and the refresh you just started has already finished successfully by the time the page checks, **Refresh** now treats it as done: the Brief reloads with the new stories and no “Refresh failed” message. A run that really failed, or one that never started, still shows “Refresh failed. Try again.”

Full stories from publisher pages that start with a very large block of script data (common on some news sites) no longer lose their article text. The app now ignores that script code before reading the first million characters of the page.

On the Brief, **Refresh** no longer says “Refresh failed” just because the connection dropped while the server was still working. The button keeps saying “Refreshing…”, and the Brief reloads with the new stories when the run finishes, without a manual page reload. “Refresh failed. Try again.” now appears only when the run really failed or never started.

**No user-visible change.** The separate QA copy does not change the live Brief or its login. The notes above are earlier changes from this date.

## 2026-11-10

On the Brief, stories you read stay marked as read after you reload the page. Opening a story now marks it as read. **Mark as unread** now clears the mark on the server, not just on the page. If a read or unread mark can't be saved (for example when you are signed out), the Brief shows a short error and puts the card back as it was.

On the Brief, opening a second card while another is still open no longer loads its full story on its own. It shows **Load full story**, and one click loads just that story. The notices under the topics, such as whether summaries are available, are now fetched fresh each time the page loads instead of reused from a saved copy.

Which model reviews a pull request does not change the Brief.

## 2026-11-09

On the Brief, a card opened together with others no longer says “Loading full story…” forever. It shows a **Load full story** button, and the loading line appears only while that story is really loading. The page also has one main heading, **Informed News**, for screen readers.

On the Brief, a story you mark as read now shows a **Read** label and a muted look, and screen readers hear the change. **Mark all as read** does the same for every story on the page. If the read mark can't be saved, the Brief says it applies to this page only. A read story still stays on the page until the next refresh.

## 2026-11-07

The Brief is on the shell. Since 2026-12-06 it is on All topics and the topic pages, and the home page is the dashboard; old shared links open the story's topic page. It has the same topic sections, keyboard, filters, including full stories, saved read marks, article links, and the refresh clock.

## 2026-11-05

A shell page is at `/shell`. The Brief was still the home page then. Since 2026-12-06 the home page is the dashboard and the Brief is on All topics. Opening `/shell/deep` and reloading stays on that page. There is no Map or Signals page.

The Brief refresh bar has a **Feedback** link beside Filtered out. It opens a list of the Like and Not relevant choices you saved, newest first, with the headline, outlet, story link, topics, choice, comment, and when you saved it. You can switch a choice, edit the comment, and delete an entry after you confirm. It needs a sign-in. Not relevant still does not hide a story.

When a story’s advisory reason cites one of those entries, the citation is a link to that entry. After you delete it, the reason text stays and the citation says feedback was removed.

**No user-visible change.** The Brief was still the home page then. Since 2026-12-06 the home page is the dashboard and the Brief is on All topics.

## 2026-11-04

Brief cards now have **Like** and **Not relevant** buttons, next to Less like this, on expanded Approved cards and on Filtered cards. Pick one to save it; pick the other to switch; pick the active one again to clear it. After you choose, an optional comment box (up to 500 characters, with a live count) lets you say why. Your choice is remembered when the Brief loads. It needs a sign-in. Not relevant never hides a story; Less like this still does.

## 2026-11-02

Like and Not relevant feedback you save now steers later refreshes. Your most recent feedback, favoring the same outlet or topic, is shown to the scoring step as a soft hint. A story the feedback shaped can show a feedback reference in its advisory reason. Not relevant never hides a story by itself, and a deleted entry stops being used on the next refresh.

Separately, how long a background code change may run is a builder setting and is not part of the Brief.

## 2026-10-31

The always-on Brief is running on the private machine, and it is not on the public internet. A laptop or phone can open it when Tailscale is installed on that device. Reading the Brief does not ask for the password. Refresh, Topics, Filtered out, and other changes still do.

**No user-visible change.** The junk list and per-source notes are server config only, and the writing rule for these notes plus container logs when a health check fails do not change the Brief.

## 2026-10-29

Stories can stay saved on an always-on copy of the Brief, and search still runs from Google News when the extra search service is missing. On this date, another device could not open that copy yet.

**No user-visible change.** Cloud-agent setup now installs bun 1.4.3 when it is missing instead of failing.

## 2026-10-27

- Court citations on a card are now checked. A case that cannot be found, or a link to a CourtListener opinion page, shows **Unverified citation**, and a case that was dismissed on procedure carries the note **Dismissed on procedure, not on the merits**. A matched court docket keeps the original link and also offers the CourtListener record. Open a mark for a short explanation and, where there is one, that record link. These are advisory notes, not verdicts.
- Fewer false **Unverified** links: the same page with or without a trailing slash, http versus https, or a tracking tag no longer counts as a mismatch. A mark that no longer applies after a later check is cleared from the card.
- The Brief refresh bar has an **Approved / Filtered / All** toggle beside Filtered out. Every visit starts on Approved. Filtered lists what the last refresh dropped, with a short advisory reason you can open. All shows Approved topics and then that Filtered list. The Filtered out page is unchanged.
- Cards can show **Unverified** for a link or quote that did not match a source from that run, or **Unconfirmed** for a claim without a linked refuting source. These are advisory marks only — not verified, false, or debunked badges. Matching items show no mark.

## 2026-10-16

Reading the Brief is steadier.

- Keyword filters in Brief settings can blur or hide stories on the topic Brief, including stories waiting under More. A story you have open stays visible while its summary or full story loads, and after a refresh, until you close every open story. Expand all skips stories that are still blurred.
- Keyboard movement follows the stories on screen and stays on the same story when the list changes. Enter activates a button or link you have focused, instead of opening the selected story. A blurred story is described by the words that filtered it, and opening it shows the title. Success and information notices are announced politely to screen readers.
- A shared link whose story is missing returns you to the latest Brief with a short notice. On a shared story, the title is ordinary text, and the usual keys do not collapse it. Opening that same shared link again after View latest stories follows it again.
- When Topics or Add story cannot complete a save because the server failed, they ask you to try again.
- Refresh no longer collects new posts from X. Posts that were already saved can still appear.
