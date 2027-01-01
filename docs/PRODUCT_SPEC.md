# Product spec

Plain-language list of what Informed News does now. Features and scenarios only. No implementation detail.

A ship-loop pull request edits this file when what a reader can do changes. If behavior did not change, leave the file unchanged.

The home page is the dashboard, on the shell at `/` and at `/shell`. The topic Brief is on All topics (`/shell/topics`) and on a page per topic (`/shell/topics/<topic>`). The old Brief addresses, `/brief` and shared `/latest/…` links, open those pages. Your topics decide what is searched for and what is left out. There is no review queue and no step where you accept a story onto the Brief.

## Sign in

You sign in on the sign-in page at `/shell/sign-in` (email and password). Leave the email blank there to sign in with the site password alone; the line under the email field says so. The password-only field labeled “MVP password,” which used to be on Topics, now shows only inside Edit topics (the admin's Categories & topics tab), when the session ends while you are editing. Signing in is what unlocks topics and the Brief, filtered-out stories, on-demand summaries, on-demand full stories, and remembering what you have read; for the admin, it also unlocks refresh, adding or removing a story, Like and Not relevant, and “Less like this” (below). **Log out** is at the foot of Edit topics, and **Sign out** is on Settings. Signing out ends that sign-in on the server too, so a saved copy of it stops working; your other devices stay signed in. A sign-in lasts 7 days, then you sign in again.

The topics, the mute rules and the Brief are shared by every reader, and a refresh spends the operator's budget. So **Refresh**, **Add story**, **Remove**, **Less like this**, **Like** and **Not relevant**, **Edit topics** and its topic and mute forms are for the admin only: the account named by `OPERATOR_EMAIL`, or, on a server without user accounts, the site password's sign-in. Anyone else signed in does not see them, and the server answers those writes, and a request for the saved Like and Not relevant list, with “not found,” as it does for someone else's private story. Reading the topics, the mutes and the Brief, Follow and Hide on a topic, and marking stories read stay open to every signed-in reader.

**Scenario:** Given you are signed in with an account that is not the admin's, when you open Home, a story page, All topics, a topic page or Edit topics, then there is no Refresh, Add story, Less like this, Like, Not relevant, Remove or Edit topics, and Edit topics has no topic or mute forms; a write sent anyway is answered “not found” and changes nothing.

**Scenario:** Given you are the admin, when you open the same pages, then Refresh, Add story, Less like this, Like, Not relevant, Remove, Edit topics and its forms are there as before.

**Scenario:** Given the admin's session ends while Edit topics is open and a change is sent, then the tab shows the password form and no topic list.

**Scenario:** Given you enter the wrong password, when you submit, then you stay signed out and see “Login failed. Check the password and try again.”

**Scenario:** Given you are the admin, when you choose Log out in Edit topics, then the topic list is cleared and the password form returns.

Pages that need a sign-in show a **Sign in** link in their place, such as “Sign in to see your topics”. If your session ends while a page is open, its controls say **Log in on Topics** instead. Both go to the sign-in page at `/shell/sign-in`, which brings you back to the page you were on.

Accounts are invite-only, one email and password each. The operator makes them with the `npm run users` script; there is no sign-up page. The sign-in page at `/shell/sign-in` takes an email and a password (or the password alone when the email is blank) and sends them to `POST /api/login`; the password field in Edit topics still sends only the password. When the operator's account is named in the server settings, that password signs in as that account. Each account's place on the dashboard (how far it has read each story, CFP, and Weather, and what it follows or hides) is kept on the account. The dashboard at `/shell` shows the stories and what you follow or hide. How far you have read shows there when a place is already stored. Opening a story on its timeline page and scrolling past every new entry moves that place forward for the story. On the dashboard, scrolling past the CFP read-up-to line moves your CFP place forward. If the dashboard fits on screen without scrolling, waiting five seconds moves that place forward.

**Scenario:** Given an account exists, when you sign in with its email and the right password, then you are signed in as that account. The email is matched in any case.

**Scenario:** Given you sign in with an email that has no account, or with the wrong password, then you stay signed out and get the same refusal either way.

**Scenario:** Given 10 failed sign-in tries from your network in 15 minutes, or 20 for your account, when you sign in again, even with the right password, then you are told "Too many failed sign-ins. Try again later." until 15 minutes after the first failed try. A successful sign-in clears the count for that account. Failures on the site's public address do not count against signing in to the same account over Tailscale. This holds for the sign-in page and the Topics password field.

**Scenario:** Given you are on the sign-in page at `/shell/sign-in`, when you enter an account's email (in any case) and the right password, then you are signed in as that account and land on `/shell`, or back on the page that sent you there when one did; given a wrong password or an email with no account, you stay on the page and get the same refusal either way.

**Scenario:** Given the operator disables your account, or sets a new password for it, while you are signed in, when you next do something that needs a sign-in, then you are signed out.

**Scenario:** Given the operator disables your account, or your password is changed on another device, when you open or reload All topics or a topic page, then it reads as it does signed out: a sign-in link, and no topics or stories.

All topics, a topic page, Filtered out, Stories, a story page, Sources, the Morning detail page, the first sign-in picker and Settings check your session again each time you come back to their tab. If the session has ended, for example because you signed out in another tab, the page changes to its signed-out view: its sign-in link, and none of the topics, stories, outlets, Morning posts or settings it was showing. If a different account is signed in by then, the page reloads and opens as that account; anything not saved on it, such as picks on the first sign-in picker, is gone. A session made with the site password alone has no account, so going from an account to that, or back, counts as different. Only a clear answer that you are signed out, or that another account is signed in, changes the page. If the check fails, the service can't be reached or you are offline, the page stays as it is. A tab in the background does not check until you return to it, and one that stays in view the whole time does not notice until you leave it and come back, reload it or open another page. The check is skipped while a Follow, Hide or password change is still saving. Home checks on return too, and does the same. Home also reads your account when it refreshes itself, so it can notice while it stays in view. It does not check while a Refresh started there is running. The page for writing in your own story does not check, so a draft you have not saved is not taken away.

**Scenario:** Given one of those pages is open in one tab, when you sign out in another tab and come back to the first, then it shows its sign-in link and none of the topics, counts, stories, outlets or settings it had, and the header has no Search, Settings or status. The first sign-in picker has no such header.

**Scenario:** Given one of those pages, or Home, is open in one tab, when a different account signs in in another tab and you come back to the first, then the page reloads once and shows what that account can see.

**Scenario:** Given one of those pages is open and you are still signed in, when you leave its tab and come back, then its content, your place on the page and any open story are as you left them. The same holds when the check fails or you are offline.

**Scenario:** Given you are signed in on two devices, when you sign out on one, then that device is signed out, a copy of its session kept anywhere is refused by the server, and the other device stays signed in. This holds for the site password alone too, except on a server with no database, where a copy keeps working until its 7 days are up.

**Scenario:** Given you signed in more than 7 days ago, when you next do something that needs a sign-in, then you are signed out, even if you used the site every day.

**Scenario:** Given the accounts database is not answering, when you sign out, then you are signed out on that device as usual, after a wait of at most a few seconds. The server could not record it, so a copy of that session works until its 7 days are up. A copy of a session that was signed out earlier can use topics and the Brief again while the database is not answering, and for up to 10 seconds after a failed check. It gets nothing else in that time: not Home, stories, search, follows, settings or live updates.

**Scenario:** Given the server has just failed to check a sign-in, when you open Home or a story page within the next 10 seconds, then it says the news service can't be reached, and Stories and Settings say "data unavailable", even if the database is already back. All topics still lists its topics, without Follow and Hide. After that the pages work again when you reload them or press "Try again now". Home and story pages also try again by themselves after about 30 seconds. You are still signed in.

**Scenario:** Given the operator re-enables your disabled account, when you sign in with the password you had, then you are signed in again. Your follows and read places are as you left them. A device that was signed in before the account was disabled must sign in again; only while the accounts database is not answering, and for up to 10 seconds after a failed check, can it use topics and the Brief without that. There is one rare exception, for the operator's own account: a Topics password sign-in made while the server could not look the account up, and not used while the account was disabled, still works.

You can change your own password (`POST /api/me/password` with your current and new password, signed in with an account). The new one needs at least 12 characters (the same rule as the users script). A wrong current password is refused and counts as a failed sign-in, like a wrong password on the sign-in page: after 10 failed tries from your network, or 20 for your account, in 15 minutes (sign-in page tries included), it is refused with "Too many failed sign-ins" until the window passes. When it works, the device you used stays signed in and every other device signed in to your account is signed out. It needs a sign-in with your email: the Topics password (MVP password) cannot change a password, even the operator's.

**Scenario:** Given you are signed in on two devices, when you change your password on one with your current password and a new one of 12 characters or more, then that device stays signed in, the other is signed out, and only the new password signs in from then on.

**Scenario:** Given you give the wrong current password, or a new one under 12 characters, then nothing changes and you stay signed in.

**Scenario:** Given you are signed in and the accounts database stops answering, when you open All topics or a topic page, then the account check gives up after 3 seconds and the page loads as signed in. For the next 10 seconds pages do not wait on that check at all. In that time a browser whose session was refused before, for example because its account is disabled, can use topics and the Brief again too, marking stories read included. Once the database answers again, a disabled account, a session from before a password change or one that was signed out is refused as before. Home, Stories and story pages read their stories from that database, so they stay unavailable until the check works again.

**Scenario:** Given the server has no database, when you sign in with an email, then it says accounts are not set up; when you leave the email blank and enter the site password, then you are signed in as the admin.

## Dashboard

The dashboard is at `/` and at `/shell`. Opening `/` stays on `/`. Every account gets the same Home, built from its Home panel settings (below): a panel turned off is not drawn, and Trackers is always there. The Stories and Quiet panels start off, since a story you follow that has news is already in the trackers line and in What's moving; you can turn either on in Settings. With Stories off, a "Browse all stories ›" link to the Stories page sits in its place. Morning is a panel only the operator's account has; it starts on there and can be turned off, and no other account sees it. The server keeps to the same rule: an account without Morning on is sent no Morning cards at all, no Weather on the trackers line and no weather-alerts time, so the operator's places, tickers and holdings never reach another reader's browser. A sign-in with the Topics password alone counts as the operator when the server has no accounts; when it has accounts, that password signs in as the operator's account, and a password session with no account gets no Morning. The dashboard follows the Round 4 feed-first layout, in the Round 2 look: dark, with boxed blocks. On a wide screen the trackers line comes first, then the Morning strip (the four cards in one row) when it is shown, then two columns: on the left the "What's moving" feed and "Stories · following first" (or its link), and on the right the Topics heatmap, CFP and Quiet, when they are shown. Below 960px wide everything is one column in this order: trackers, What's moving, Morning, Stories (or its link), Topics, CFP, Quiet. The page's reading order (for the keyboard and screen readers) is that same order at every width. While the dashboard loads it shows grey placeholder shapes in the same places, for the panels that start on (still, with no shimmer); assistive tech hears "Loading…" once. The placeholder for the Topics heatmap shows plain tiles with no topic names. The dashboard waits up to 1.5 seconds after its own read for your topics, so on a usual reload the Topics heatmap appears with its tiles (or its one-line note) together with the rest, and CFP and Quiet below it do not move. When your topics take longer, the heatmap shows plain tiles until they arrive, and the blocks below it can move once. Signed out, the placeholders give way to the sign-in link; a refresh or the 5-minute re-check never brings them back. The nav is Home, Stories, Topics and Sources.

Every shell page (dashboard, story page, Stories, Topics, Sources, Filtered, Settings, Admin, Sign in) has the same header: the name, the nav, and, when you are signed in, a status dot, the update times and (for the admin) Refresh, with today's date and time (hours and minutes) on the line below. Signed in as the admin, the header also has an **Admin** link (see Admin below), just left of Settings on a wide screen and a 44px button at the right end of the nav row on a phone; no one else has it. Signed in, the header also links to Settings: on a wide screen as the word "Settings" at the right end of the date line (the top row has no room left), and on a phone as a 44px gear beside Search. It lands with Search, so nothing moves. The name links to the home page, and the nav lights only the page you are on (a story page lights Stories). The date line and the update times appear a moment after the page loads, in your local time (the server draws none, so a server clock never flashes), then the date line ticks on the minute and catches up when you return to a tab left in the background. The browser tab title names the page: "Topics · Informed News" on All topics, and "<topic name> · Topics · Informed News" on a topic page. A page left open re-reads the update times and run status every 5 minutes and when you return to the tab; it never starts a refresh itself. The dot is green after a successful run, red after a failed one, and amber while one is running. The times read "Updated · CFP · alerts · next" (stories, CFP, weather alerts and the next run; the short labels leave room on the row for Search and the live chip): the newest story entry you can see that is not dated after now (an entry dated a few minutes ahead is left out until its time comes), the newest CFP item, the weather card's alerts time (only for an account with Morning on), and the next scheduled run, each in your local time with the short weekday when it is not today. A part with no value is left out. The header holds its height from the first paint, so the status row landing a moment later does not push the page down or move the nav. On a phone the folded times line's row is kept empty until the times arrive (NEWS-403). On Home and a story page, which show the status only once their own read is ready, the Search button waits with Refresh and the times, so they land together and nothing slides; when the news service can't be reached (a 502, 503 or 504 counts too), there is no Search and the header says "can't reach"; if the page fails to load with any other server error, Search still shows. Moving from one story page to another, Search, Refresh and the times step out together while the next story loads (⌘K / Ctrl-K does nothing in that moment). The browser keeps the shell's fonts for a year, so on a reload it uses its stored copy instead of checking them again; a first visit still loads them.

**Scenario:** Given you are signed in, when you reload Home or a story page on a phone or at 1280, then Search, Refresh and the update times appear together once the page has loaded, and Search does not slide.

**Scenario:** Given you are signed in, when you reload Home on a phone or at 1280 and your topics arrive within 1.5 seconds of the dashboard, then the Topics heatmap appears with its tiles, or "My topics could not be loaded." when they fail, and nothing in CFP or Quiet moves after the page appears.

Signed in, the dashboard updates live. When a bot stores something new, the page reads the dashboard again within about a second, without a reload. New What's moving rows wait at the top of the feed behind "↑ N new · show"; tapping it puts them in at the top and keeps the feed where it was, with keyboard focus on the first new row. Rows you can already see stay in their places until then, and a row under your pointer or with the focus is not taken away. Counts (the trackers line, CFP's +N, a story's +N) change in place. A live update never clears a +N and never moves how far you have read: only your own scrolling does that. A chip beside the update times says LIVE, RECONNECTING… (the connection dropped and is retrying), OFF · AS OF <time> (it gave up; the time is the last good read) or PAUSED (the tab is hidden; it reconnects when you come back). Tapping it opens one line about the connection. On a phone the chip sits at the end of the folded times line, and below 360px wide it is a dot. Without live updates the page still checks every 5 minutes and when you come back to the tab. Fades and the blue highlight on a changed count are short, and there are none when the device asks for reduced motion. Signed out there is no chip and no live connection.

Signed in, you see how many trackers have news (each followed story with new entries, then CFP when it has new rows for your account, then Weather when it has news). Each tracker is a link: a story opens that story, CFP and Weather jump to their blocks. With an account and the Stories panel on, an "Only trackers with news" switch narrows Stories · following first to followed stories with new entries (Quiet is unchanged); it starts off and is remembered in that browser, and when nothing matches the box says "No developing stories have news". With the Stories panel off, or a sign-in with no account, there is no switch. What's moving is one list, newest first: the last 24 hours of Breaking items, plus one row for each developing story with new entries for you. With an account it has a Yours/All switch: Yours shows only your followed stories with news and the Breaking items about a story you follow, and the heading reads "What's moving · yours"; All shows everything. It starts on Yours when you follow at least one story and on All when you follow none, and your choice is remembered in that browser. When Yours has nothing to show, it says "Nothing new in the stories you follow" with a Show all link that switches to All. A sign-in with no account has no switch and sees All. A Breaking row shows how long ago it was with its clock time beside it (with the weekday when it is not today), "Breaking", the headline, a label chip and the source. A story row shows the same times for its latest entry (a day-only entry shows just its date), its status and "+N new", the headline (a branch also names its hub, as "↳ hub"), its NOW line and how far you had read. Anything dated after now is left out until its time comes. The "ago" times change once a minute, with no animation. The list shows 8 rows, then "N more · Show all" (and Show fewer once open). With nothing to show it says nothing yet. Follow and Hide are on the Stories page, and in Stories · following first when that panel is on. The Topics heatmap is described under Topics. CFP shows the newest roundup items, newest first, each with its roundup time, topic, headline, source (a link when the item has an address) and status (working, unconfirmed or confirmed). Items from the CFP feeder link to the story's own source and name it by its site, marked as found through CFP (for example "nbcnews.com (CFP)"); one whose source can't be found links to CFP and reads "Citizen Free Press". Rows newer than your read place show a blue bar, and the CFP heading shows +N. A read-up-to line separates them from the rest. On the dashboard the block shows 5 rows, or more to include every new row and the first read row, and Show all opens the rest. A footer lists what is still being worked and what was dropped. Scrolling past the read-up-to line (or to the end of the page, or waiting 5 seconds on a page that cannot scroll) clears the +N for your account. Opening the page alone does not. Weather clears the same way: once you scroll past the Weather card (or to the end of the page, or wait 5 seconds on a page that cannot scroll), Weather leaves the trackers line until a newer card arrives. The Weather pill's jump to the card, or opening the page, does not clear it.

"Stories · following first" (called Developing below) is on Home when you turn the Stories panel on. It lists the shared stories you have not hidden, plus your own private stories, the ones you follow first and then the most recently updated. The operator's account also sees every private story, and those rows are marked Private. A sign-in that is not tied to an account sees shared stories only. On the dashboard each story is one line: its status (a branch shows Branch), the headline (a branch adds "↳" and its hub's name), its +N new (only for a story you follow) or, otherwise, how long ago its latest entry was (or its date, for a day-only entry), then Follow and Hide. The NOW line and how far you had read are on the story page. On the Stories page a row shows its status and +N new on the left, the headline and NOW line in the middle, and the latest entry time, how long ago, and how far you had read on the right. The latest entry time is the newest entry that is not dated after now: an entry dated ahead is left out of the row's time and its place in the list until its time comes, and a story whose only entries are ahead shows no time yet. A branch is its own row and says which story it is part of. When the hub was removed, a reader still sees the hub's name ("part of <hub name>" on the Stories page, "↳ <hub name>" on the dashboard), as plain text with no link, date or reason; the operator's account still gets the link. On the dashboard, category chips show only the categories that have a Developing story, each with how many Developing stories it holds, in their stored order, and choosing one filters Developing; Quiet is not filtered. A category whose only stories are Quiet has no chip. The number stays the same with "Only trackers with news" on. A chip you have chosen stays while it is chosen, even if a reload brings it to 0, so you can see the choice and go back to All. The box then says "No developing stories in <category name>", also with "Only trackers with news" on; while the category has stories but none with news, it says "No developing stories have news" instead. If you hid the category's last story yourself, "Hidden. Undo" shows first, and the line follows on your next action. With no category on a Developing story there is only All. The Stories page keeps every category pill, including those at 0, since it is the place to browse them. Its pills also count Quiet stories, so they can be higher than the dashboard's chips. Stories you have already read, with nothing newer, sit in the Quiet box when you turn the Quiet panel on, each with its status and latest entry time. Quiet is folded: its heading, "Quiet · no change since you read them" with a count, opens and closes it. On the dashboard, only a story you follow shows a +N or counts toward the trackers line and What's moving; a story you do not follow shows its age. The Stories page still shows +N on every story. Until a read place is stored, nothing is Quiet. When you follow a story that has no read place, its latest 3 entries start as new (all of them when it has fewer than 3); a read place you already have is not changed, and unfollowing keeps it. Stories you followed before this change, with no read place, get the same start once the operator runs a one-time command after deploying (NEWS-468).

A developing, quiet, or branch title opens that story at `/shell/story/<id>`. On a branch, the hub name opens the hub's story page. With an account, each row offers Follow and Hide. Following records that you follow the story and moves it to the top of Developing (and of Stories) as soon as the list reloads, which it does right after the Follow goes through; Quiet stories stay in Quiet. Choosing Following again stops following. Hiding removes it. The foot of the list says how many are hidden; hidden titles there are not links, and you can show them and unhide one, and the same control then reads hide and closes the list. A Follow, Hide, or Unhide that fails says so ("Follow failed. Try again.", "Hide failed. Try again.", or "Unhide failed. Try again.") and leaves the list as it was; a failed Following uses the Follow line. A Follow or Hide failure shows under that row's buttons and an Unhide failure under its hidden item; if that row or item is not on screen, the message shows above the list. After a Hide succeeds, "Hidden. Undo" sits where the row was until your next action or a reload; Undo unhides it, and a failed Undo says "Unhide failed. Try again." on that line. The Follow and Hide buttons are named for assistive tech with the story title. A sign-in with no account has neither control.

Morning has two boxed cards: Weather and Market brief. (The BLUF ended with NEWS-559 and the OSINT brief with NEWS-419.) On the dashboard they are a slim strip: Weather shows the first three places with the temperature now and today's high and low, then the first alert in amber, and Market shows only its S&P, Nasdaq and VIX figures, each with a small line (about 66 by 18, blue, no axes) of its value over the last 7 days that had a Market post. The line has no up or down colour: a down move stays red with a true minus in the figure, and an up move is not coloured. A day with no post breaks the line with a dashed grey join, as does a day whose post lacks that quote. With fewer than 2 values for a quote there is no line and the figure stands alone, and so it does when the series cannot be read, with no error text. The space for each line is kept either way, so the card never moves when the lines arrive. Each line is a labelled image naming its quote and the number of days (for example "S&P over the last 7 posted days"). Nothing animates. The lines are read after the page opens and again only when a live update says Morning changed. The rest is on each card's full page. The Weather card is wider than the Market card and its header shows when the forecast was issued and the alerts time. Below about 1150px wide the two cards are the same width, and below about 700px one to a row. The Morning heading has no hours: each card shows its own time. Place names stay whole; a very long name with no spaces still wraps. A card with nothing says nothing yet. A card from an earlier day says it is the latest on file and names that day. The day is the one the post covers: a correction posted the next morning to Friday's Market brief still says "latest on file: Fri" and links Friday's page. That day is compared with today in ET, as the Morning pages are dated; a post whose id names no day goes by the day it was posted in your zone. On the full page, Weather shows a location's alert in amber where a note would go. The Weather header shows "+1" before its times while the trackers line shows Weather +1, and the two clear together. Temperatures show the high bright and "/low" dim, with a low of 32° or under in blue. Market shows the S&P value and change, the Nasdaq change and the VIX value (Nasdaq and VIX share one line); a down move is red with a true minus (−), and an up move is not coloured. A card from an earlier day shows "latest on file" in amber. The Weather card links "Weather data by Open-Meteo.com", the credit its source asks for. The cards use Geist Mono for data and a cool grey palette. Each card with a post ends with a blue "Full page ›" link under a hairline that says what the page adds: Weather says "Full page: all locations, all days ›", a card showing an earlier day says "Full page · Wed Nov 11 ›" (its New York date), and a post with detail sections adds "· 4 sections". Clicking anywhere on the card opens the same page: that card's detail page for the day the card shows, so "latest on file: Tue" opens Tuesday.

The Morning detail page (`/shell/morning/<card>/<date>`, signed in) is one page per card per day, the same frame for every card. Past BLUF and OSINT pages still open by their address and say that the card is no longer written; nothing on the site links to them except each other. Its header gives the card, the posted time in ET, who posted it and the post's id, then the card and day as the title, links to the previous and next days that have a post (next says "not yet" when there is none; a past BLUF or OSINT brief says "none later"), and pills to switch to the other cards for the same day (never to the BLUF or the OSINT brief). "On the card" repeats the card's short version (for Weather, its written summary, which the card does not show). Then comes the card's own block: Weather shows every place and every day sent (up to 12 by 10) with each place's now line, its alert in amber and its note, then the credit for Open-Meteo, its licence and the National Weather Service; Market shows every quote, with S&P, Nasdaq and VIX marked "on card", and every note; a past BLUF shows that day's Weather, Market and OSINT posts, each with an Open link, and that day's Breaking list, newest first; a past OSINT brief has no block of its own. Then the post's sections, each with its heading, its "1 of N" place, its paragraphs and its sources as chips; a chip links only when the bot sent an http or https address. A side panel gives the post's card, day, time and source, a "Fixed" line (posts are not edited; a correction says it corrects an earlier post), and an "Original" link when the post has one, and a strip of the 7 days ending at the day asked for, with days that had no post dashed. A day with no post shows the card's latest earlier post with an amber "As of" line. An unknown card, a date after today or before the card's first post says there is no such post, and so does every Morning page for an account without Morning on. Signed out, the page links to sign in and comes back. On a phone it is one column with large tap targets.

The Market quote series (`GET /api/morning/market/series?days=N`, signed in) gives the Home sparklines their data: for S&P, Nasdaq and VIX, the value on each of the last N days that had a Market post, oldest first, with the day beside each value. A day is its post's New York date, by the same rule as the detail page (a correction for the same day replaces the earlier post; the latest posting wins). Days with no post are left out, not filled. A removed post is left out, and so is a post dated after today. The answer lists the days, then one list of values per quote in the same order, with `limit` giving the number of days it looked for. `days` is 7 when left off and is held between 2 and 30 (any size of whole number is accepted and held); a value that is not a plain whole number, such as a sign, a decimal or text, is refused. When a day's post lacks a quote, that quote is empty for that day. When fewer than 2 days have a post, the answer says there is not enough to draw a line. Signed out, the answer is 401. An account without Morning on gets 404 (not found), before any other check. It changes nothing.

**First sign-in and Home with nothing followed (NEWS-458).** An account that follows no story, follows or hides no topic, has hidden no story, owns no private story and has no read place on any story or on CFP, closed stories included (the operator's account never), is sent from Home to the picker at `/shell/welcome` once Home has read its topics. Home checks this once when it opens, so unfollowing your only story later never sends you there; before sending anyone it reads the Stories list with closed stories, and if that read fails it does not send you. The picker has a plain header ("informed-news", "Step 1 of 2 · Stories") and "Pick the stories you want to follow". It lists the shared stories (hubs only, closed and private ones left out), newest update first, one full-width row each of at least 44px with a checkbox, the title, its NOW line (wide screens), its status and how long ago, and how many branches it has. Category pills filter the list ("All 9", "Middle East 4", and so on); on a phone they scroll sideways inside their own strip and the page does not. Four rows show at first, then "+ N more · Show all". Step 2, "Topics (optional)", lists the topics you have not followed or hidden as checkboxes. "Follow N and go to Home" (N counts the stories picked, or the topics when only topics are picked) is off until something is picked; it follows each pick with the existing story and topic follow routes and goes to Home. If any fail, the page stays, says "Follow failed. Try again.", and a retry sends only what failed. "Skip for now" goes to Home and is remembered for that browser session, so the picker shows again on a later sign-in while nothing is followed (if the browser will not store it, it holds until the page is reloaded). If the topics, or the account itself, cannot be read, the picker is not shown. The operator, and a sign-in with no account, who open `/shell/welcome` go to Home.

Home for an account that follows no story shows a "Your stories · 0 new" box, whether the Stories panel is on or off, at the top of the left column (on a phone, straight after the trackers line): "You're not following any stories yet." and the four most recently updated shared stories, each with its status, category, how long ago, and Follow. "Browse all N stories ›" goes to Stories and "Pick several at once ›" to the picker. What's moving starts on All. Once a story is followed the box gives way to the Stories panel when it is on, or to the "Browse all stories ›" link. With no story to offer the box is not drawn.

**Scenario:** Given you sign in with an account that follows nothing and has no read place, when Home opens, then you land on the picker; given you pick two stories and a topic and choose "Follow 2 and go to Home", then both stories are followed, the topic is followed, and Home shows What's moving on Yours, with no "Your stories" box.

**Scenario:** Given the picker, when you choose "Skip for now", then Home shows the "Your stories" box with the four newest stories and What's moving on All, and Home does not send you back to the picker until a later sign-in.

**Scenario:** Given you are the operator and follow nothing, when you open Home, then you see the "Your stories" box and are never sent to the picker.

Your Home panel settings (`GET` and `PUT /api/me/settings`, signed in with an account) say which Home panels you see, and are saved to your account, so they follow you to every device. The answer lists a true or false for Trackers, What's moving, Stories, Topics, CFP and Quiet. Trackers, What's moving, Topics and CFP start on; Stories and Quiet start off. An account that never chose gets these starting values, however old it is. Trackers is always on: asking to hide it is refused (422) and saves nothing. Morning is listed only for the operator's account, where it starts on and can be hidden and shown; for any other account it is not listed, and asking to change it is refused (422). A save names the panels that change (`{ "panels": { "cfp": false } }`), takes effect all or none, and answers with the full list; an unknown panel name, a value that is not true or false, or a body without a `panels` object is refused (422). Saving a panel back to its starting value returns it to the default. A session with no account is refused (403), and signed out is 401. Home reads these settings (above); when there are none to read (a sign-in with no account, or a first read that fails), the starting values apply and Morning shows to the operator only. A later read that fails keeps the panels already shown.

The Settings page (`/shell/settings`) is for every reader. It shows your email with **Sign out** beside it, then a Home panels box: What's moving, Stories, Topics, CFP roundup and Quiet, each with a toggle and a line about it, in Home's order; the operator's account also has Morning. Each toggle saves as soon as you tap it and ignores further taps until the answer comes back. If the save fails, the toggle goes back to how it was and "Couldn't save. Try again." shows on that row. Panel order is fixed. The operator's account has an AI assistants box next (below). Under that, Change password takes your current password and a new one of 12 characters or more. When it works, both fields clear and the page says "Password changed. Your other devices are signed out." A wrong current password, or another refusal, shows the server's reason and keeps you signed in. A sign-in with the Topics password alone (no email) cannot change a password, so that box says to sign in with your email instead; a sign-in with no account at all gets only that note and Sign out. Signed out, the page links to sign in and comes back. On a phone the two password fields stack and the button is full width, with 44px targets throughout.

**Scenario:** Given you are signed in with an account, when you turn off CFP roundup on Settings, then it saves at once, and Home no longer draws CFP on any of your devices.

**Scenario:** Given you follow a story with news and have not changed your Home panels, when you open Home, then the story is in the trackers line and in What's moving and nowhere else on the page, and "Browse all stories ›" opens the Stories page.

**Scenario:** Given you turn on Stories or Quiet in Settings, when you open Home on any of your devices, then that panel is there, and the other stays off until you turn it on too.

**Scenario:** Given the save fails, when you turn off a panel, then the toggle goes back on and that row says "Couldn't save. Try again."

**Scenario:** Given you are not the operator, when you open Settings, then there is no Morning row; the operator's Settings has one.

**Scenario:** Given you change your password on Settings, when it works, then both fields clear, the page says your other devices are signed out, and this device stays signed in.

**Scenario:** Given you choose Sign out on Settings, then you are signed out and land on the sign-in page.

**AI assistants.** An AI assistant can read the site's stories for you: Claude on the web, computer and phone by signing in, and a tool such as Claude Code with an access key. For now only the operator's account can connect one; the server setting `ASSISTANT_ACCESS=everyone` opens it to every account, and until then the box is not drawn for anyone else. The AI assistants box on Settings has both ways, and one list of everything that is connected.

*Claude's own apps.* The box shows the site's address for assistants, with **Copy address**. Add it in Claude as a custom connector, and Claude opens a page on the site that asks "Let Claude read Informed News for you?". The page names the account you are signed in with, says what Claude can and can't do, and says that the answer goes back to claude.ai. **Allow** connects it; **Don't allow** connects nothing; both go back to Claude. If Claude doesn't open by itself, the page says to go back to it. "Not you?" signs out so you can sign in as someone else. Signed out, or signed in with the site password alone, the page asks for your email and password first. A request can be allowed once, within 10 minutes; after that the page says it can't be used and to connect again from Claude. An account without assistant access is told that it isn't available yet. Only Claude's own apps can ask, and the answer can go nowhere else. A connection is listed as "Claude" with the day you signed in and when it was last used. Claude's access lasts an hour and Claude renews it by itself; a connection nobody uses for 90 days ends. An account keeps its 10 most recently used connections.

*Claude Code and other tools.* These use an access key: give it a name (60 characters at most) and press **Make a key**. A green box then shows the key once, with a **Copy key** button, and the Claude Code command that uses it, with **Copy command**. The site keeps only the key's hash, so it can't show it again. Each key is listed with the day it was made and when it was last used. An account holds up to 10 keys.

Each connection and key has a **Turn off** button, which asks first and then stops it at once. A new password, a password reset or a disabled account ends every one the account has, for good. Connecting an app, and making or turning off a key, needs an email sign-in.

Once connected, an assistant can list stories, ask what is new since a time, read one story, and find entries by words, tag or source. It can only read: nothing it does marks a story read or changes a follow. It sees shared stories alone. Private stories (your own too), removed stories and entries, and entries dated ahead never appear, on the operator's account as well. Stories you have hidden stay out of its lists and searches, and open when it names one. Morning, CFP, Breaking and the topic Briefs are not included. Each entry comes with its evidence label, its sources and their links, a link to the entry on the site, when it happened, when the site received it, and any correction; one with no source link says so. A story says when it was last checked and whether a check is overdue, and its brief is marked as written by AI. The site has kept the time it received an entry since this shipped; for an earlier entry the time is empty, and "what's new" goes by when the entry happened. A key or a connection may send 120 requests a minute, and an address that sends 30 bad ones in a minute waits out that minute. The site does not log what an assistant asks.

**Scenario:** Given you are the operator and signed in with your email, when you make a key named "Laptop" on Settings, then the key and its Claude Code command show once, and "Laptop" is listed as not used yet.

**Scenario:** Given you added the site in Claude and are signed in, when you press Allow, then you are back in Claude, it can read the site's shared stories, and Settings lists "Claude".

**Scenario:** Given Claude asks to connect, when you press Don't allow, then nothing is connected.

**Scenario:** Given a key or a Claude connection is in use, when you turn it off or change your password, then the assistant's next request is refused.

**Scenario:** Given you own a private story, when your assistant lists stories, searches, or asks for that story by its id, then nothing of it appears, and the answer for the id is the same as for a story that does not exist.

**Scenario:** Given a report from last week reached the site this morning, when your assistant asks what is new since yesterday, then that report is in the answer.

**Scenario:** Given you are not the operator, when you open Settings, then there is no AI assistants box.

A bot can remove a story it created, or a Breaking item, Morning card or CFP row it wrote first, and give a reason; the admin can remove any story. Removing hides an item and deletes nothing: the stored text is kept. On the dashboard a removed CFP row is drawn as a removal line for everyone. The operator's account also sees the "Removed on <date>: <reason>" line, in the same muted style, directly above a removed story's row and a removed Breaking item; the hidden list and tracker links are not marked. A removed story is left out of Developing, Quiet, and the hidden foot for every account except the operator's. The operator's account still sees that story, with its title. A branch of a removed story stays in the list. A Breaking item that was removed, or that is about a removed story, is left out of What's moving for everyone except the operator's account, who still sees the original row. Morning shows the latest card of each kind that was not removed. When the newest card of a kind was removed, the earlier one shows. When every card of that kind was removed, the card says nothing yet. A removed CFP row shows in its old place as one line, "Removed on <date>: <reason>", for everyone, including the operator. It is not marked new and is not counted in the +N (the server leaves it out of the count). The rest of the dashboard draws as usual. A removed CFP footer is skipped. The previous unremoved day's footer shows, or none.

Refresh in the header works as on the Brief, and the dot and a line for assistive tech say whether a run is going, or whether the last fetch succeeded or failed. If a refresh started from any shell page fails or never starts, the header says "Refresh failed. Try again."; a later status load showing a successful run that ended after that failure clears it. Every shell page shares one refresh watch, so the dot, Refresh, the running line and these messages behave the same on each. If the refresh is refused because you are signed out, it says "Log in on Topics to refresh", the same as the Brief, and the line links to Topics.

**Scenario:** Given you are signed in as the operator on a wide screen with Stories and Quiet turned on, when you open `/shell`, then you see the trackers line, the Morning strip, then What's moving and Stories · following first on the left and the Topics heatmap, CFP and a folded Quiet on the right. Given a window under 960px wide or a phone, then the blocks are one column: trackers, What's moving, Morning, Stories, Topics, CFP, Quiet, and nothing scrolls sideways. Given you move through the page with Tab, then you reach the blocks in that same order.

**Scenario:** Given you are signed in with any other account, when you open `/shell`, then you see the same page without Morning, and Weather is not on the trackers line. Given the operator has turned Morning off in their settings, then their Home has no Morning either. Given any account without Morning on asks the server for the dashboard, a Morning page or the Market series, then it gets no Morning data: the dashboard has no Morning cards, Weather tracker or weather-alerts time, and the others answer not found. Given you have turned CFP, Topics, What's moving, Stories or Quiet off, then that block is not drawn.

**Scenario:** Given you follow a story, when you open `/shell`, then What's moving reads "What's moving · yours" and shows only your followed stories with news and the Breaking items about them. When you choose All, then every row shows, and the next time you open Home in that browser it starts on All.

**Scenario:** Given trackers with news, when you open `/shell`, then the line counts stories, CFP and Weather, and each pill links to its story or block.

**Scenario:** Given the Stories panel is on, and 24 categories of which two have Developing stories and a third has only Quiet stories, when you open `/shell`, then Developing's chips are All and those two, each with its count of Developing stories; the Stories page still shows all 24 pills, the third with its count.

**Scenario:** Given you chose the Iran chip on `/shell`, when a reload leaves no Developing story in Iran, then the chip stays at 0 and the box says "No developing stories in Iran"; pressing All, or a story coming back, removes the line.

**Scenario:** Given you have an account with the Stories panel on, when you turn on "Only trackers with news", then Developing keeps only stories with new entries, Quiet is unchanged, and the switch is still on after a reload in that browser.

**Scenario:** Given you have an account and you hide a story, when the hide succeeds, then "Hidden. Undo" shows where the row was, and Undo brings it back.

**Scenario:** Given you are signed in with an account on `/shell`, when a Follow, Hide, or Unhide request fails, then the page says "Follow failed. Try again.", "Hide failed. Try again.", or "Unhide failed. Try again." (a failed Following uses the Follow line) under the control used, and the list stays as it was. If an older request for a story fails after a newer request for the same story, the older failure is not shown. A failure for a different story is always shown.

**Scenario:** Given you press Refresh on any shell page, when the refresh fails or never starts, then the header says "Refresh failed. Try again."; when the server refuses it because you are signed out, then it says "Log in on Topics to refresh" instead, as a link to Topics.

**Scenario:** Given you are signed out, when you open `/shell`, then it links to the sign-in page and does not list stories.

**Scenario:** Given you are signed out, when you open `/`, then you see the landing page and the address stays `/`; signed in, `/` is Home. Nothing at all is drawn on `/` until the session check finishes, so there is no flash of the wrong page.

The landing page (signed-out `/`) says "INVITE ONLY · EARLY TEST", "Follow a few stories. See what changed since you last looked.", and a short line that calls the site a living intelligence dossier for analysts, researchers and specialist writers and says what each entry's label rests on. It has **Sign in** (to the sign-in page, in the top bar and under the headline) and **How labels are set** (to `/how-it-works`), and says accounts are by invitation and where to ask for one (inviteinformednews+informedcrewbot@mail.grokbot.com). Below are the three steps (Follow, from a curated catalog; Come back; Catch up and check) and the eight labels, with "What each one means ›". Beside the headline on a wide screen, and under the invite line on a phone, an **Example story** card shows the story the admin featured, live: "live · updated 2h ago" (from the story's newest update, whatever its label, even when that update is not one of the two shown), the story's status, cadence, update count and first date, its title, its NOW line, and its two updates, each with its date (and time, when known), its label (linking to that label's row on `/how-it-works`) and its sources (linked where they have a link). The card stays hidden until the story arrives, with no placeholder. With no featured story, too many reads, or the service down, there is no card and the rest of the page shows as before. Apart from the session check and the planned-maintenance notice, that story is the only thing the landing page reads from the news service, so it loads when the service is down. There is no sign-up. If the session check cannot be answered (the service is down), a reader who has signed in on this browser before gets Home with its "can't be reached" state; anyone else gets the landing page.

**Scenario:** Given the admin has featured a shared story, when you open `/` signed out, then the Example story card shows it with "live · updated …", counted from the story's newest update; given no story is featured or the service cannot be reached, then there is no card and the landing page still loads.

How this works (`/how-it-works`) is a static page that anyone can open, signed in or out. It explains how labels are set (one row per label, each with its "Rests on" line and an example, with the id `label-<value>` such as `#label-single_outlet`, which the label chips link to), who writes the entries and that stories come from one shared, curated catalog, how sources are listed (Artifacts are primary records and have their own box beside a story, Sources are news reporting, and an entry lists its artifacts first), corrections and removals, where it can be wrong, and how to report an error (a mailto to informednewsbugs+informedcrewbot@mail.grokbot.com). A side list jumps to each section; on a phone it is a folded list at the top with 44px rows.

Every page ends with a footer: "How this works", "Report an error" (to `/how-it-works#report`), and the line "Entries are written by software agents and curated by one person. They can be wrong." On a phone the links stack and are 44px tall. On `/` the footer appears with the page, not before.

**Scenario:** Given you open `/how-it-works#label-reported`, signed in or out, then the page opens at the REPORTED row.

**Scenario:** Given you are on any page, when you choose "Report an error" in the footer, then you land on the Report an error section of How this works.

**Scenario:** Given you are signed in, when you open `/`, then you see the same dashboard as `/shell`, and the address stays `/`.

**Scenario:** Given you open `/shell` or a story page and the news service can't be reached (the read fails to connect, or answers 502, 503 or 504), then the page shows one amber message in place of the panels: "The news service can't be reached right now." with "Your stories and read places are safe. Try again in a minute or two." on Home (a story page says "This story can't be loaded right now." and links to Home), and the header says "● can't reach" with no Search. Home shows "Trying again in 0:30 · tried 1 time". The page tries again by itself after 30 seconds, then 60 seconds, then every 2 minutes while the tab is visible, and "Try again now" tries at once. Given another server error (any other 5xx) or an answer the page can't read, then it says "Something went wrong on our side". Given the device is offline, then it says "You're offline". A 401 still links to sign-in and a 404 on a story still says "Story not found".

Before planned downtime, the operator can set a notice. While it is set, every page has a blue banner at the top: "PLANNED", the operator's words, and **Dismiss**. An open page picks it up within 5 minutes. Dismiss hides it in that browser until its words or its end time change, and it goes away by itself at the end time.

**Scenario:** Given this browser has read a planned-maintenance notice (dismissed or not) and its end time is still ahead, when the news service can't be reached, then the message on Home says "Planned maintenance until 10:30 PM EST. Your stories and read places are safe." in your own time zone, with the day added when it isn't today; a story page says "Planned maintenance until … The link is fine: try again after that."

**Scenario:** Given Home has loaded and a later read fails, then the page keeps what it showed, with a line above it: "Can't reach the news service. Showing what you had at 10:26 PM." (offline says "You're offline." and another server error says "Something went wrong on our side." in its place) and a "Try again" button, which also retries by itself on the same schedule. Follow, Hide, Undo and Unhide are off until a read succeeds.

**Scenario:** Given you sign in and the news service can't be reached (the request fails to connect, or a 502, 503 or 504 comes back with no reason from the API), then the form says "Can't reach the news service, so you weren't signed in. Your password wasn't checked. Try again shortly." A wrong password still gets the usual refusal.

**Scenario:** Given you are signed in and nothing has been posted, when you open `/shell`, then each filled block, including CFP, says nothing yet, and the Topics heatmap says "Nothing new: no topic shown an item in 2 days."

**Scenario:** Given you are signed in on the dashboard and a bot posts a Breaking item, when the post is stored, then within about a second "↑ 1 new · show" appears at the top of What's moving and the rows you see do not move. When you tap it, the new row appears at the top, the feed stays where it was, and focus moves to the new row. A +N you had not cleared still shows, and your read places are unchanged.

**Scenario:** Given the live connection drops, then the chip says RECONNECTING… and the page keeps what it shows; when it reconnects the chip says LIVE and the page reads once. Given it cannot reconnect after several tries, then the chip says OFF · AS OF with the last good read's time, and the 5-minute check carries on. Given you hide the tab, then the chip says PAUSED and the connection closes until you come back.

**Scenario:** Given Breaking items from the last 24 hours and stories with new entries, when you open `/shell`, then What's moving lists them together, newest first: 8 rows, then "N more · Show all". A Breaking row has how long ago it was and its clock time (with the weekday when it is not today), the headline, a label chip (a button that opens the label explainer, below; it counts one source only when the row shows a source name or a link), and the source, with what it came through when the item names it (for example "Reuters via CFP"). The headline opens the story, at the entry when the item names one, and is plain text when the item has no story. The source name links to the item's address when it is an http or https address. A row about a private story says Private. A second report of the same event has a link of its own under the source ("Also reported by AP and 3 more"), and the explainer counts it. A story row has its status, "+N new", the headline (a link to the story), its NOW line (folded to 3 lines, see Stories below) and how far you had read. With neither, What's moving says nothing yet. Given a minute passes, then the "ago" times change in place, and an item dated a moment ahead appears once its time comes.

**World events (NEWS-553).** Every 5 minutes a feed reads the posts of 18 news outlets on their verified Bluesky accounts, the US Geological Survey's significant earthquakes and the National Hurricane Center's named storms. An event goes in What's moving, once, when two outlets or one agency report it. The server's own model groups the outlets' posts by meaning, whatever language they are in, and skips those about an event already in the list, or one Claude has just called minor. For the rest, Claude checks that the posts are about one event, that it is new and that it is news of consequence, and writes the headline; sport, opinion, features and the like are left out. To keep the cost down, an event that two or three outlets report waits up to 15 minutes first; one that four report, or an agency's report, does not wait. An agency's report is Official and an outlets' event is Working, never Reported, because two outlets may repeat one source. An earthquake gets one row, from whichever came first, the outlets or USGS, when the outlets' row names the quake's place. A hurricane center report can still follow the outlets' row for the same storm, as its official record. The feed has a daily limit on what Claude costs; at the limit only the agencies' reports go on. These items name no story. During the trial only the admin gets them, marked "Only you", and they are not in search; one setting opens the feed to every reader.

**Scenario:** Given the trial is on and the feed has posted an event that Reuters reported first and then AP, when the admin opens Home, then What's moving has a Breaking row with the site's own headline, "Only you", WORKING, a link to Reuters' report, and "Also reported by AP" linked to AP's. When any other reader opens Home or search, then the item is not there. When only one outlet has reported an event, then no row appears until a second does.

**Scenario:** Given two outlets' reports of an earthquake in Japan have a row in What's moving, when USGS lists that quake minutes later, then no second row appears. When USGS lists another quake, elsewhere or later, then that one gets a row of its own.

**Scenario:** Given a Breaking item is about a private story, when you open `/shell`, then only the story's owner and the operator's account see it in What's moving. Given an item is about a story you have hidden, then it is left out for you, and hiding a story removes its Breaking rows and its story row after the page reloads.

**Scenario:** Given you are signed in with CFP items, when you open `/shell`, then CFP lists them newest first with a +N for the rows after your place and a read-up-to line before the first row you have read. When you scroll past that line, then the +N goes and the blue marks stay until you reload.

**Scenario:** Given you are signed in and the whole dashboard fits on screen without scrolling, when you leave it open for about five seconds, then CFP’s +N clears for your account.

**Scenario:** Given CFP has more than 5 items to show, not counting removal lines, when you open `/shell`, then a Show all button opens the rest and Show fewer closes them again.

**Scenario:** Given a story with five entries that you have never read, when it is unfollowed, then it shows no +N; when you choose Follow, then it shows +3 new. A story with two entries shows +2, and a story you have already read part of keeps its read place and its count.

**Scenario:** Given you have an account and a shared story is in the list, when you choose Hide, then that story leaves the list and the foot counts it as hidden. Choosing Follow on another story leaves that story in the list.

**Scenario:** Given you are signed in with no account, when you look at a story row, then there is no Follow or Hide.

**Scenario:** Given a bot has removed a story, when you open the dashboard and you are not the operator, then that story is not in Developing, Quiet, or the hidden foot. When the operator's account opens the dashboard, then the story is still listed under its title, with "Removed on <date>: <reason>" above it.

**Scenario:** Given a bot has removed a Breaking item, or the story that item is about, when you open the dashboard and you are not the operator, then that row is not in What's moving. When the operator's account opens the dashboard, then the original row is still there, with the removal line above it.

**Scenario:** Given the newest Morning card of a kind was removed and an older card of that kind was not, when anyone opens the dashboard, then the older card shows. When every card of that kind was removed, then that card says nothing yet.

**Scenario:** Given a bot has removed a CFP row, when anyone opens the dashboard, including the operator, then that row is one line, "Removed on <date>: <reason>", in its old place, the other rows and blocks show as usual, and the removal line is neither marked new nor counted in the +N.

**Scenario:** Given a bot has removed a CFP footer, when anyone opens the dashboard, then that footer is skipped. The previous unremoved day's footer shows, or none.

## Admin

The admin area (`/shell/admin`) is for the admin alone: the account named by `OPERATOR_EMAIL`. Anyone else, and anyone signed out, gets the shell's plain "404 Not Found" and none of the admin frame, the same answer the server gives the admin routes. The frame has a column of tabs on the left, under "ADMIN": Accounts, Stories, Suggestions (with how many wait), Checks, Agents, Categories & topics, and Integrations (slot). Accounts, Stories, Suggestions, Checks, Agents and Categories & topics have pages, and Integrations is a link to a slot on the Agents page. On a phone the tabs become a strip of pills that scrolls inside itself (Categories & topics reads "Categories", and Integrations is left out, with its box on the Agents page), and each table below becomes one card per row below 640px.

The Accounts page shows "N accounts · N active · invite only". **Invite a reader** takes an email and a name and has a **Create account** button. When it works, a green box says "✓ Created <email>" and shows the generated temporary password once, with a **Copy** button and the line "Send it yourself (Signal, email). They can change it under Settings. The site keeps only its hash." The password is not shown again once the page is left or the next one is made. If the server refuses (a taken email, a bad one), its words show under the form and what you typed stays. Below it, a table lists every account, oldest first: name and email, a status (ACTIVE, or DISABLED with the date), the date it was made, and what it follows ("9 stories", "0 · not started" for an account that follows nothing and has no read place, a dash when disabled). Your own account says "your account" and has no actions. An active account has **Reset password**, which shows a new password once in the same green box and signs that account out everywhere, and **Disable**, which first asks "Disable <name>?" with Cancel and "Disable <name>" and says they are signed out on their next action and cannot sign in again, while their follows, read places and private stories stay. A disabled account has **Re-enable**, which lets it sign in again with its old password or a reset one; sessions from before the disable stay ended. A change the server refuses shows its reason above the table (a sign-in with the site password alone can read this page but cannot change anything, and is told to "sign in with your email to change accounts"); a Disable that is refused leaves its question open. Only the password for the action you just took is ever on screen, and it scrolls into view on a phone. If the account list cannot be read again after a change, "data unavailable" shows above the table. If the admin check itself fails (offline, or the server cannot answer), the page shows the same "404 Not Found" until you reload.

The Checks page lists every story that has a next check, as `npm run checks -- list` does: a state (MISSED, LATE, DUE or UPCOMING), the title, the agent that created it ("no agent" when none), the next check and the last check ("never" when it has none). A row is a table row on a wide screen; on a phone it is a card (state, title, the two times, two 44px buttons) that leaves the agent out, as the drawing does. Above the list, a count for each state, and the note "late = 1 h past due · missed = 24 h past due". Times are in your local zone: a clock time today, the short weekday this week, the date otherwise; a check that is past due also says how long ago ("37 h ago"). **Check now** makes the story due at once, and **Skip** clears its next check, which leaves the list until an agent sets one. A green line says what happened ("✓ <title>: next check set to now. <agent> sees it on its next due read. Who wrote the story is unchanged."); neither action changes who wrote the story. A closed story cannot be checked (the server's reason shows), and a sign-in with the site password alone can read the page but is told to "sign in with your email to change stories". With nothing scheduled, the page says "No stories have a next check."

An entry that an agent posts to a shared, open story with no source link is still stored and shown. For 14 days the admin is told about it, and nobody else is. Home has one amber line under the header ("4 entries have no source link." and the story's title, or "9 entries in 2 stories have no source link.") with **See which**, which opens Checks. There, a box above the counts lists the entries by story and agent, each headline linked to its entry, with when the first one arrived. **Copy message for <agent>** copies the words to paste to that agent: which entries, and how to send the links. The site accepts links for an entry that has none and refuses any other change to it. The line and the box go away by themselves when no entry is left; if the list can't be read, the page keeps what it last showed and works as before. An entry with an artifact, one that was corrected and one that was removed are not listed.

**Scenario:** Given an agent posted two entries on a shared story with no source link, when the admin opens Home, then an amber line says "2 entries have no source link." with the story's title, and See which opens Checks with both headlines; when the agent posts the same entries again with their links, then the line and the box are gone and the entries show their sources with the same text, label and dates.

The **Stories** page (`/shell/admin/stories`) shows "N stories", a **New story** button (below) and five filters with their counts: **Public** (shared stories not removed, the one it opens on), **Drafts** (stories you made here and have not published), **Private** (private stories not removed, drafts left out), **Closed** (closed stories not removed, which are also under Public or Private) and **Removed**. The table has the story (title, id, branch count or "branch", "closed", and a green FEATURED mark on the featured one), who sees it ("Everyone" or "Only <name>"), the agent that checks it, its next check ("none", or "closed") and its followers. A row's actions: **Edit** on a shared story (below). **Close** asks first, with an optional closing summary (needed when the story has no NOW line). **More** holds the rest. **Feature on landing**, or **Featured · Unfeature** on the featured story, puts it on the landing page's Example story card or takes it off; featuring one clears any other, and the rows are read again. **Reassign** picks one of the other agents that are on, **Preview** says what a dry run would move ("From story-desk to claude-runner: moves 2 stories (this one and 1 branch), skips 1 branch."), and only then **Reassign** hands it over. Then come **Make private…** (pick an account) or **Make public**, **Check now**, **Skip next check**, and **Remove…**, which needs a reason that readers see in the story's place. A closed story has no Close, Check now or Skip. A private story cannot be featured, since the landing page never shows one, and a removed one has no landing action. Making a featured story private, or removing it, clears its FEATURED mark at once (NEWS-493), so making it public again does not put it back on the landing page. A reader's own private story says "view only" and has no actions, and a removed story shows its reason with no actions: there is no hard delete and no restore from the site. A change the server refuses shows its reason above the table and leaves the rows as they were (a sign-in with the site password alone is told to "sign in with your email to change stories"); a refusal inside Close, Reassign, Make private or Remove shows in that box. Each row is a card on a phone, with 44px buttons that wrap.

**New story (NEWS-522).** The admin can make a story by hand. **New story** (`/shell/admin/stories/new`) asks for a title and a status, and optionally a check schedule (weekly to start with, daily, twice daily, your own words such as "Tuesdays and Fridays, 8 AM", or no checks), a NOW summary, categories, watch instructions, and the larger story it is part of, which can't be changed later. **Create draft** opens the draft's story page.

A draft is seen by the admin alone. It is not on Home or Stories, and no check runs on it. Its story page has a bar, "Draft. Only you can see this.", with **Publish**, **Edit** and **Discard…** (which asks first). On the admin Stories page each draft sits in its own box above the Public list, and under Drafts. **Publish** shows the story to everyone and starts its checks, which Claude runs.

**Edit** (`/shell/admin/stories/<id>/edit`) works on a shared story, whichever agent checks it, and on a draft. Under Details you change the title, status, schedule, NOW summary, categories and watch instructions; **Save details** sends only what you changed. Each field says what the checks may do to it. The title, categories and schedule stay as you set them from then on, whatever an agent posts later ("KEPT: BOTS CAN'T CHANGE IT"). Status and the NOW summary may change at the next check. Changing the schedule takes hold after the next check; choosing a schedule on a story that had none starts its checks at once. A closed story stays closed. Watch instructions are for the admin's eyes only: Claude reads them at every check, and other agents never get them. Beside Details are Add an entry and the timeline, as on a private story's writing screen: entries are added, corrected, or removed with a reason, never rewritten, and entries dated ahead are listed with the time they show. Panels are written by the checks and can't be edited. **Remove story** needs a reason that readers see. Private stories have no Edit. Making and editing stories needs an email sign-in.

**Scenario:** Given you are the admin, when you fill in New story and choose Create draft, then its page opens with "Draft. Only you can see this.", and no other reader finds it on Home, Stories, search or by its address. When you choose Publish, everyone can open it and its first check is due.

**Suggestions (NEWS-522).** `/shell/admin/suggestions` lists what readers have suggested, under **Waiting**, **Added** and **Declined** with their counts. Of the answered ones, the newest 50 are listed. Each one shows its subject, who sent it and when, and the reason and link if they gave them. **Approve…** opens New story with the subject as the title and the link in the watch instructions; nothing is made until you choose Create draft. Until that draft is published the suggestion still waits, with **Open draft** in place of its buttons, and a discarded draft leaves it free to approve again. **Decline…** takes an optional note that the reader sees. Suggestions that wait are also counted on the Suggestions tab and on a line on Home, "2 story suggestions are waiting. See them", which only the admin has and which is not there when none wait.

**Scenario:** Given a reader suggested "The compact", when the admin chooses Approve…, Create draft and then Publish, then the reader's list shows it as Added with a link to the story; when the admin declines it with a note instead, then the reader sees Declined and the note.

**Scenario:** Given you changed a story's title, when the agent that checks it posts the story with its old title and a new NOW summary, then your title stays and the NOW summary is the new one.

**Scenario:** Given you wrote watch instructions for a story Claude checks, when the next check runs, then Claude gets them, and no reader and no other agent can read them.

The **Agents** page (`/shell/admin/agents`) shows "N agents · N on" and a table, oldest agent first: the name, a token state (ON, or OFF), and when it last wrote (a time for today, "Dec 17" before, "never" when it has written nothing). **Turn off** makes the server refuse that agent's token at once; **Turn on** makes the same token work again, with no new secret shown. Neither asks first. A change the server refuses shows its reason above the table (a sign-in with the site password alone can read but is told to "sign in with your email to change agents and categories"). If the list cannot be read again after a change, "data unavailable" shows above the table and the table stays. Under the table a note says that making a token and rotating one stay in the CLI (`npm run agents -- add | rotate`), because the secret is shown once and should never pass through a browser. Below it, **Integrations · slot** is an empty dashed card ("+ next sidecar", "one card per sidecar") on a wide screen only. Each row is a card on a phone, with a 44px button.

Under the agents table, a **Feeds** box shows how the site's own feeds are running: Weather, Market, CFP, the EIA figure, the BLS figure, World events and Earthquakes, problems first. Each row has a state, the last good reading's time, how many rows it read and the fewest expected ("314 (at least 52)"), and the last date it covers. The states are **OK** (the last reading worked, even with nothing new to post), **Failing since…** with the reason (the last reading or post failed; a run that stops before reading its source, such as Market on a holiday, does not clear it), **Not running since…** (no report within three hours of a scheduled run; weekday feeds are not expected at weekends), **No reading since…** (it runs, but has stopped before reading its source for five days) and **No report yet** ("No reading yet" when it has run but not read its source). A row opens to its sources' records: credit, limits, who may see it, and a link to the terms with the date they were checked. The box says "data unavailable" when it can't be read. While a feed is failing, not running or not reading, Home has one amber line for the admin alone, such as "Weather feed has not run since Dec 28." or "2 feeds have a problem: BLS figure, Weather.", with **See feeds**, which opens the box. Otherwise there is no line. The Claude jobs (story checks, OSINT and the briefs) are not listed.

The **Categories & topics** page (`/shell/admin/categories`) has two boxes. **Story categories · N** lists the categories in order, each with its place number, name and id, then an **Id** and **Name** form with an **Add** button, under the note that the rules are the CLI's (a lowercase-hyphen id; a name or id already in use is refused; it goes last; no rename or delete). An id over 200 characters is refused too. The server's refusal shows under the form and what you typed stays. The second box is Edit topics (see Edit topics).

**Scenario:** Given you are the admin, when you open Admin, then you see the Accounts tab and every account with its actions.

**Scenario:** Given a story has a next check, when the admin opens Checks and taps Check now, then it is listed as due and the agent finds it on its next due read; when they tap Skip, it leaves the list.

**Scenario:** Given you are the admin, when you open Stories and press Feature on landing on a shared story, then that row says Featured · Unfeature, any story featured before goes back to Feature on landing, and the landing page shows the new one.

**Scenario:** Given you are the admin, when you open Agents and press Turn off on an agent, then its row says OFF with Turn on, and its token is refused until you turn it on.

**Scenario:** Given the Weather feed last ran on Dec 28 and its next run is more than three hours past, when the admin opens Home, then an amber line says "Weather feed has not run since Dec 28." and See feeds opens the Feeds box, where Weather says "Not running since Dec 28"; when the feed runs again, then the line is gone and Weather says OK. No reader sees the line.

**Scenario:** Given you are the admin, when you add a category with a new id and name on Categories & topics, then it is listed last.

**Scenario:** Given you are a signed-in reader who is not the admin, when you open `/shell/admin`, then you see "404 Not Found" and no Admin link in the header.

**Scenario:** Given you create an account, then its temporary password shows once with Copy, and the new account is in the table.

**Scenario:** Given you choose Disable on an account, when you choose Cancel, then nothing changes; when you choose "Disable <name>", then that account shows DISABLED with today's date and a Re-enable button.

## Stories

**Stories** in the header opens `/shell/stories`: every tracked story you can see, in one list with the stories you follow first, then the most recently updated first. Quiet stories and branches are included. Topic stories from the Brief stay on the topic pages. Above the list, one box holds the filters: category pills with how many stories each holds (Quiet stories too, so they can be higher than the dashboard's chips), status pills (Any, Developing, Active, Stalled, Waiting), **Only with news** and **Include closed**. With Include closed on, the category pills count closed stories too, so they can be higher than the dashboard's chips. The filters narrow the list and never reorder it. There is no text search. The categories are World and one per topic, which the site sets up itself; the operator adds others with `npm run categories`, and readers have no category editor. The heading line says how many stories there are and how many have news. While the list loads, grey placeholder shapes (still, with no shimmer) stand in for the two rows of filter pills and the list rows under the **Stories** heading, and assistive tech hears "Loading…" once. Signed out, they give way to the sign-in link. Reloading the list after Follow or Hide keeps the list in place instead.

Each row is the dashboard's row: the status in a box, "+N new" when there is news, the title as a link to the story, the NOW summary, the latest entry time, and how far you have read ("read up to …"), or "nothing new" once you have read it all. A branch shows its own status, with "↳ part of <parent>" under its title. With an account, each row has Follow and Hide, and a hidden story moves to the foot ("N hidden · show"), where Unhide brings it back. Hidden and removed stories, and private stories, follow the dashboard's rules: a private story is listed only for its owner and the admin.

A NOW summary longer than 3 lines is folded to 3, on any screen width, with **More** under it. **More** unfolds the whole summary in the row and shows **Less**, which folds it again, and **Open story ›**, a link to the story. A summary that fits in 3 lines has no **More**. What's moving, the Quiet box and a closed story's FINAL summary work the same way. An unfolded row stays unfolded when the page updates in the background, and is folded again when you come back to the page. On the story page, the NOW box (and a closed story's FINAL summary) folds the same way at 4 lines, with **More** and **Less** but no **Open story ›**; opening another story starts folded.

**Scenario:** Given a story whose NOW summary runs past 3 lines, when you see it in What's moving or on Stories, then its row shows 3 lines and **More**; when you choose **More**, then the whole summary shows in the row with **Less** and **Open story ›**; when you choose **Less**, then it is back to 3 lines.

**Scenario:** Given a story whose NOW summary runs past 4 lines, or a closed story whose FINAL summary does, when you open its story page, then the box shows 4 lines and **More**; when you choose **More**, then the whole summary shows with **Less**; when you choose **Less**, then it is back to 4 lines. Given a summary that fits in 4 lines, then there is no **More**.

The story page breadcrumb links **Stories** here, and each category name opens Stories with that category chosen (`/shell/stories?category=<id>`). Signed out, the page links to sign in and comes back to the same page.

A finished story can be **closed** by the bot that tracks it or by the operator. A closed story leaves Home (What's moving, Developing, Quiet, the trackers and the category counts). On Stories it is listed only when **Include closed (N)** is checked, which keeps `?closed=1` in the address; its row has a grey Closed badge, "Closed" and the day it closed where the time goes, then how old its last entry is, and FINAL before its last summary. The heading line counts closed stories. Search still finds closed stories. Its page shows a grey CLOSED status and, in place of the NOW box, a box reading "Closed" with the date and "no more checks", then FINAL and the final summary; the timeline and entry links are unchanged. If the bot posts it again as open, it is back everywhere.

**Scenario:** Given a closed story, when you open Stories, then it is not listed and the box says "Include closed (1)"; when you check it, then the story is listed with "Closed Sat Dec 12" and the address ends `?closed=1`.

**Scenario:** Given three stories updated today, yesterday and last week, when you follow last week's, then it is listed first and the other two follow, newest first; when you stop following it, it goes back to last.

**Scenario:** Given stories in two categories, when you choose a category and then Stalled, then only stalled stories in that category are listed, still with followed stories first and then the most recently updated; when nothing matches, the page says "No stories match."

**Scenario:** Given a story page in Elections, when you click Elections in its breadcrumb, then Stories opens with Elections chosen.

**Suggest a story (NEWS-522).** In the heading line of Stories, for every reader with an email sign-in but the admin, **Suggest a story** opens `/shell/stories/suggest`. A subject is required; why it matters and a link are optional. Beside the form is the list of what you sent: **Waiting**, with Take it back, **Added**, with a link to the story, or **Declined**, with the admin's note if there is one. Three can wait at a time; with three waiting, Send is off until one is answered or taken back. Only you and the admin see your suggestions, and the admin sees your name with them. No message is sent when one is answered.

**Scenario:** Given you have three suggestions waiting, when you open Suggest a story, then it says "3 of 3 waiting" and Send is off; when you take one back, then it leaves the list and you can send another.

## Private stories you write

Anyone signed in with an account and an email can write a private story. Only its writer and the admin can see it; it cannot be made public. The sign-in with the site password alone (no email), and a sign-in with no account, can read but not write.

**New private story** sits in the Stories heading line. It opens `/shell/stories/new`: title and status are required, a current summary and categories are optional. **Create story** opens the story's writing screen, `/shell/story/<id>/write`. **Mine** on Stories, next to "Only with news", lists only your own private stories (the admin sees other people's private stories in the list, but they are not Mine).

The writing screen shows the title, a PRIVATE mark, **Edit details** (the same form, filled in) and **Remove story**, the NOW summary, **Add an entry** above the timeline, and the timeline, newest first. An entry needs a date, a label and a headline. The date and time start at now in your zone; leave the time empty for a day-only entry. Details, "what changed" (one bullet per line), tags (comma separated) and source links (**Add another source**; an empty outlet name uses the link's site) are optional. A very long tag (over about 200 characters) is refused. A time more than 2 minutes ahead, or a date after today, is refused.

A day-only entry counts from 00:00 UTC of its date, so one for today saved from a zone ahead of UTC (Tokyo, for example) can be dated ahead for some hours. The writing screen lists such an entry with the others, in the same newest-first order, marked "shows at <time>" in your local time and zone, with the date when that is not today. Correct and Remove work on it as on any entry. After you save one, a note says it is listed below and when it shows. The mark goes on its own once the time comes. Only the story's writer sees it before then, and only here: the story page, Home, Stories, the +N and the rail leave it out until its time for everyone, the writer included.

Entries are never rewritten. **Correct** fills the form from that entry and says "Correcting: <headline>"; saving adds a new entry, and both show the link between them ("Corrects: …", "Corrected by a later entry"), here and on the story page. An entry is corrected once, and a correction is not itself corrected. When the old entry has artifacts (primary records), the form lists them by title under ARTIFACTS, above the source links, and the new entry keeps them as artifacts, in the same order. **Remove** beside one leaves it out of this correction only; it does not remove the record, and Cancel then Correct brings it back. A removed artifact is not carried over. Saving is refused, keeping what you typed, when a source link is the same as one of those artifacts' links, or when one was removed while the form was open. Records cannot be added from the form. **Remove** asks for a reason on that row; the entry becomes "Removed on <date>: <reason>". **Remove story** also asks for a reason. The story then leaves every list, and its page shows that line to everyone but the admin. Permanent deletion is not in the site.

Reading a private story uses the normal story page, which has **Write** next to Follow and Hide for its writer. Leaving with unsaved typing asks first. Nothing is kept as a draft. A private story a bot wrote for you is read-only here. The admin sees other people's private stories everywhere but cannot change them.

**Scenario:** Given you are signed in with your email, when you choose New private story, type a title and choose Create story, then the writing screen opens, and the story is in Stories under Mine, marked Private.

**Scenario:** Given an entry on your private story, when you choose Correct, change the headline and add it, then the timeline shows the new entry with "Corrects: <old headline>" and the old one with "Corrected by a later entry".

**Scenario:** Given an entry on your private story with two artifacts, when you choose Correct, choose Remove beside one and add the correction, then the new entry shows the other as an artifact and the old entry is unchanged.

**Scenario:** Given it is 8:00 AM on Dec 9 in Tokyo, when you add an entry for Dec 9 with no time to your private story, then the writing screen lists it at the top marked "shows at 9:00 AM GMT+9", you can correct or remove it, and the story page does not show it until 9:00 AM.

**Scenario:** Given another user's private story, when you open its address, then it is not found; the admin sees it but its writing screen says only the owner can change it.

## Sources

**Sources** in the header opens `/shell/sources`: the outlets your stories cite, most cited first. It shows what was cited, not a rating: there are no trust scores, and blocking an outlet stays in Topics and "Less like this". Each row shows the outlet, its group (such as "Israeli outlets"), how many citations, how many stories, and when it was last cited (a weekday and time within the last week, otherwise the date). Opening a row lists the articles it was cited for, newest first, each with its date, its story and any note stored with the source. A date that is not in this year shows the year, such as "Nov 8, 2025". **Last 30 days** is the default; **All time** counts everything. While the list first loads, grey placeholder rows (two lines each on a phone) stand in for the outlets under the heading and the range buttons, and assistive tech hears "Loading…" once; signed out, they give way to the sign-in link. Switching the range shows no placeholders: the old list stays until the new one arrives.

The range and the open rows are kept in the address (`?range=all`, and one `open=<outlet>` for each open row), so Back from a story brings you to the same range with the same rows open. Any number of rows can be open at once. Changing the range closes every row, since an outlet may not be in the new list. Changing the range or a row replaces the history entry, so Back does not step through each click, and the page does not scroll or lose focus. No parameter, or one that is not recognized, means Last 30 days. A row named in the address that is not in the list is dropped from the address. **Sources** in the header, while you are on Sources, goes to the bare address: Last 30 days with every row closed.

**Scenario:** Given you chose All time and opened two outlets' rows, when you follow a story link and press Back, then Sources shows All time with both rows open.

**Scenario:** Given you are on Sources with All time and a row open, when you click **Sources** in the header, then it shows Last 30 days with every row closed.

The counts cover the stories you can see and have not hidden; removed entries and stories are left out, and so are other people's private stories (the admin sees every private story, as everywhere). Entries dated after now are not counted. The outlet is the name each citation gives, as on a story's Sources box. When an outlet has different groups in different stories, the row shows the group of its most recent citation that has one.

**Scenario:** Given an outlet cited three times across two of your stories in the last month and once before that, when you open Sources, then its row shows 3 citations and 2 stories; with All time, it says 4 citations.

**Scenario:** Given a story you have hidden, when you open Sources, then its citations are not counted.

## Story page

The story page is at `/shell/story/<id>`, opened from a title on the dashboard or from a direct link. It uses the same header as the dashboard (Home, Stories, Topics and Sources). Home is not marked current. Signed out, it links to the sign-in page and does not offer Follow or Hide; after signing in you come back to the same story, and to the same entry when the link named one. The sign-in page only follows a return address on this site; anything else goes to the dashboard. While the story loads, grey placeholder shapes stand in for the title, three timeline entries and the side panel (under the timeline on a phone, as folded rows), and assistive tech hears "Loading…" once.

Under the header, a breadcrumb reads "← Home" (a link to the dashboard), then "Stories" and the story's categories, such as "Stories / Elections / Middle East". Stories links to the Stories page, and each category opens Stories with that category chosen. Below it, one line carries the status in a coloured box (Developing in amber, Active in red, the others grey), Branch, Private or Hidden when they apply, and the facts below, wrapping on a narrow screen. Then come the title and the NOW summary in its own box, folded to 4 lines when it is longer (see Stories above). Long unbroken text in the title, the hub line, the facts and the breadcrumb wraps instead of pushing the page sideways.

A link that names an entry and carries `from=telegram` (the form Telegram messages use) shows a blue box above the breadcrumb: "↗ Opened from Telegram · jumped to the entry it was about", with a Dismiss button, and that entry gets a "From Telegram" mark beside its NEW mark. Dismiss hides the box only; the mark and the highlight stay for the visit, and `from=telegram` is dropped from the address, so a reload shows no box. A link with `?entry=` but no `from=telegram` only highlights the entry. When the named entry is not on the story, or was removed, there is no box and no mark.

The page shows the story's status, when it was updated, its cadence when there is one, how many entries it has ("1 entry" for one) and the date of the oldest, and when you last opened it when that is known. The updated time and the last-opened time each carry the same short zone name as the entries (such as ET); the last-opened text is the same as the "you last opened this story" divider. A branch names which story it is part of, as a link to that story; when that hub was removed, a reader sees its name as plain text with no link, date or reason. The operator sees "Removed on <date>: <reason>" above a removed story's header and above each removed entry. The NOW line is the current summary. With an account, Follow and Hide work here; hiding removes the story from your dashboard list but stays on this page, and you can undo it. That header block is full width.

**Branches (NEWS-550).** A hub's page lists its branches in a box under the NOW box and above Follow, at every width, also when the hub has no entries. Each row has the branch's status, its title as a link to its page, and "updated" with the day its NOW line was last updated, when there is one. The most recently updated come first and closed branches last. The box is closed at first and reads "Branches · 3" (NEWS-571). Opened, it shows five rows; "Show all N" opens the rest in place, then reads "Show fewer". A removed branch is not listed, for the operator either, and nor is one you hid. A Fronts panel that names a branch looks as it did, and the branch is listed too. A hub with no branches, and a branch's own page, have no box and no heading.

Under the header, a wide screen puts the "what changed" box and the timeline in a left column and a narrower rail on the right. Below about 640px the rail sits under the timeline, in the same order. A panel with nothing to show is left out. When every panel is empty the page stays one column.

**Cards that open and close (NEWS-571).** At every width the page opens short: the state line, the NOW summary, what changed, the agent's lead panel and the timeline show at once, and the rest waits in closed cards. A closed card is a row at least 44px tall with its title and, in the rail, one line on what is inside. Press it, or Enter or Space on it, to open it in place and again to close it. Any number can be open. Nothing opens by itself, a card stays as you left it while you are on that story, and a reload or another story starts closed again. Opening or closing one never marks the story read by itself; as with a filter chip, if it leaves a page too short to scroll with the whole new block in view, the five seconds start, and if it leaves a page that can scroll, a running timer stops. The Brief and a hub's Branches work the same way. The rail's panels sit in up to five cards, and a card with nothing in it is left out:

| Card | Panels inside, in order | Its line while closed |
|---|---|---|
| Key details | Seats, then the story modules | The panels' titles, each up to its first " · " |
| Next dates | The dates | The next date with its label, and how many more |
| In the news | Breaking about this story, CFP about this story | "1 breaking · 8 CFP items" |
| Sources and records | Artifacts, Sources, Entries per day | "2 records · 6 outlets · Entries per day" |
| Related stories | Related, Also in | How many stories, each counted once |

Entries are newest first, in a boxed timeline under the heading "Timeline · newest first". An entry dated after now is left out of the timeline, its NEW marks and +N, and the rail's sources and Also in until its time comes, as it is from the rows on Home and Stories. Each entry has a date column (weekday and date, then the time in your local zone with a short zone name such as ET) beside its NEW mark, label, tags, headline, body, and links: first the entry's artifacts (NEWS-515), outlined in blue with the type and the reference number, or the title when it has none, then its news sources. There is no relative age. A day-precision entry shows its UTC date and no clock. The year shows only when it is not this year. New entries carry a blue bar and a blue date. Below about 640px wide each entry is one column, with the date and time above it. Each entry's label is a button (marked ▾): it opens a small panel in place, under the label, with the label's "Rests on:" line, "This update: N sources." (artifacts count too; left out when the entry has neither) and a "How labels are set ›" link to that label's row on `/how-it-works`. Esc, a press outside, or the button again closes it, and Esc returns focus to the button. The same label button on a Home Breaking row works the same way (its count is one source when the row names a source or address). Each entry ends with a quiet "Report" link: an email to informednewsbugs+informedcrewbot@mail.grokbot.com with the story and entry ids in the subject. Below about 640px wide the label button, the panel's link and Report are 44px tall.

The timeline first shows the newest 10 entries, more when needed to include every NEW entry, one read entry under them, and the entry named by `?entry=`. When older entries are left, a footer line such as "Showing 10 of 34 entries · earlier: `<summary>` (`<dates>`)" is a button that shows 10 more; without a summary it reads "earlier (`<dates>`)". Above the entries are one-at-a-time filter chips: All, one for each tag (alphabetical), and Official, which covers official and official ruling, and also any tag named or slugged "official" (that tag gets no chip of its own). A chip counts the loaded entries it matches, and a chip with none is left out unless it is selected. With a chip on, the footer counts matching entries ("Showing 3 of 7 matching entries · earlier (`<dates>`)", with the dates of the matching entries not yet shown), and pressing it shows 10 more entries and keeps going until at least one more matching entry appears; when no entry left below matches, there is no footer. When the last press removes the footer, keyboard focus moves to the first newly shown entry; that never clears the +N. With an account, a "New only" switch narrows the list to NEW entries and the chip counts follow it; it is off and cannot be turned on when nothing is new, and the footer is hidden while it is on. A list with no match says "No entries match.", and a screen reader announces it. Choices are not in the address and a reload resets them. A story with no entries shows no chips, switch or footer.

With an account, entries newer than your stored read place are marked NEW, and a "you last opened this story" divider sits between the shown NEW entries and the shown read entries under them. Until a read place is stored, every entry is marked NEW, as on the dashboard, and the divider is not shown. Scrolling past that whole block clears the +N new count on the dashboard. A long page opened with `?entry=<id>` clears it once both the newest and the oldest NEW entry have been on screen and you have scrolled at least once, in either direction; opening the page or the jump to the entry alone never clears it, also on a first visit. A page too short to scroll clears it about five seconds after the whole new block is in view, also when opened with `?entry=<id>`; leaving sooner does not clear it. Without `?entry=`, trying to scroll such a page (wheel, swipe or scroll key) clears it at once, before the five seconds. Selecting text with the pointer does not count as a scroll and does not clear it early. A tap does not clear it early either, even if the finger moves a little (under 16px); a swipe does. Opening the page alone does not. The +N clears only while every NEW entry is shown: a filter that hides one pauses clearing, including a running five-second timer, and it resumes when they are all shown again. Pressing a chip, the switch or the footer never clears by itself. If such a change leaves a page too short to scroll with the whole new block in view, the five seconds start; if it leaves a page that can scroll, a running timer stops. After that the page says "✓ Caught up. The +N is cleared.", naming how many entries cleared. On a later visit, if nothing is newer, it says caught up without a count. A story with no entries says neither.

With an account and a stored read place, when at least one entry is NEW, a "What changed since you last opened this story" box sits above the timeline card. On the right it reads the last-opened time (the same text as the divider), an arrow, "now" and the count of NEW entries ("1 entry" for one); with no last-opened time it shows only the count. Its lines are marked +: every change bullet of each NEW entry, newest entry first and in stored order, or the entry's headline when it has no bullets. The first three lines show; "Show all N changes" opens the rest in place, then reads "Show fewer" (NEWS-571). When the story has an "unchanged" note, a line marked = follows it ("`Unchanged: <note>`", without repeating the word when the note already starts with it). The box is not shown with no account, no stored read place, or nothing new, even when there is a note. It stays for the visit after the +N clears. The entry rows are unchanged: bullets show only when an entry has no body. On a wide screen the box sits in the left column. On a phone it is full width, with the right-hand text wrapping under the heading, and the rail is under the timeline.

A link with `?entry=<id>` highlights that entry. An unknown entry id opens at the top with no error message. A blank entry, or a value that is not an id, does the same and is not treated as an entry link, so a short page still clears the +N when you try to scroll.

A sign-in with no account sees a shared story only: no Follow, Hide, NEW marks, divider, or caught-up line. A private story opens for its owner and for the operator, and says Private. Anyone else sees Story not found.

The right rail, when it has anything to show, holds these panels, each inside its card (the table above). The story modules, Breaking about this story and Also in (NEWS-456) are described below; a panel the agent marked lead is drawn above the timeline instead of here.

- Seats. Each seats panel for the story is its own section in the Key details card, titled with that panel's name. A bar is split in proportion to each bloc, with the bloc's name and number under it, a mark at the number needed to govern when the story has one, and a one-line note. When the story gives the chamber's total number of seats, the bar stands for that total: seats no bloc holds are an empty stretch at the end, and the mark sits at its true place. Without a total, the bar is the blocs' sum. When the chamber has 650 seats or fewer and the screen is 360px wide or more, the panel draws the chamber itself instead of the bar (NEWS-456): a half circle with one dot per seat, coloured bloc by bloc from left to right in the order the story lists them, seats no bloc holds in grey in the middle, and the number needed to govern in the open centre with "to govern" under it. The legend lists each bloc with its number, and "Unheld" with the rest. A bigger chamber, or a phone narrower than 360px, still gets the bar. A bloc may list its parties (NEWS-443): the chamber then splits that bloc's seats among its parties in the order the story lists them, each party a lighter or darker shade of the bloc's colour, and the legend lists the parties with their numbers under the bloc; on a phone they sit on one line under the bloc's total. The party numbers must add up to the bloc's number (a post that does not is refused, up to 20 parties a bloc). A party's name is at most 80 characters, and two parties in one bloc cannot share a name, ignoring case and outer spaces; a post that breaks either is refused (NEWS-494), though the same name in two blocs is fine. The bar stays blocs only, with the parties listed under each bloc in the legend. A bloc with no parties looks as before.
- CFP about this story (NEWS-489). Directly under Breaking about this story: the CFP items matched to this story (`cfp` on the rail read), newest first. Each row has a time (a clock time for today, otherwise the weekday or date, as on Home), the headline, and the source name as a link with an arrow that opens the item's address in a new tab; with no http or https address it is the plain source name. There is no label chip and no link to a story. A removed item stays in its place as the one-line removal text, as on Home. The panel shows 5 rows; with more it says "5 of N" in its header and a "Show all N" button opens the rest in place, then reads "Show fewer". With 5 or fewer there is no count and no button. With no items the panel is left out, with no empty line. On a phone the button is full width and at least 44px tall. The Home CFP block is unchanged. Items the site matched itself are listed here too (below).
- Next dates. Up to five dates from today on, in Eastern time, soonest first. A single day reads like "Tue Nov 17". A range reads like "Dec 9-11". The label may wrap. A date that is already over is left out, including a range that has ended. A range that is still going is kept.
- Entries per day. One bar for each day from the story's first entry to its latest, including days with none. The latest bar is highlighted. When the first and latest entry days are more than 60 days apart, each bar is a week (Monday to Sunday, so the axis starts on the Monday of the first entry's week) and the title reads "Entries per week"; more than 365 days apart, each bar is a month and the title reads "Entries per month", with the axis in months ("Jan 2025"). The count ignores filters, New only, and how many entries the timeline has loaded onto the page. It uses the same day the entry row shows.
- Artifacts (NEWS-515). The primary records behind the story, such as filings, rulings and official reports: those attached to the story itself and those on its entries, each once, newest record first, with undated ones last. Each row has the type and the record's date, the title (with its reference number when the title lacks it) as a link that opens the record in a new tab, and the body that issued it. A removed artifact stays in its place as its one-line removal text. The box shows 5 rows; with more it says "5 of N" and "Show all N" opens the rest in place, then reads "Show fewer". With none there is no box and no heading. A hub lists only its own artifacts, not its branches'. An artifact shared with other stories never names them, and one that is only on a removed update, or on one dated ahead, is not listed (the operator still sees the one on a removed update). On a phone the links and the button are at least 44px tall.
- Sources cited in these entries. Outlet names, with how many times each is cited, grouped under the group they were filed in, wrapping on the line. A name with a link opens that citation. A one-line note sits under the list when the story has one. This is separate from the source chips on each entry. Artifacts are not counted here. An update posted before artifacts existed may still have a primary record among its sources.
- Related. Each row is the other story's title, which opens that story, and a one-line note under it. Only stories this one points to are listed.

**Matched automatically (NEWS-534).** When a CFP or Breaking item names no story, the site can link it to one by meaning. The operator switches this on for each kind of item, and it is off until then. An item is linked when a shared, open story has an update dated within 3 days of it that is very close in meaning; the closest update wins, and with none close enough there is no link. The site looks again for 3 days, so an update posted later can still bring an item in, or move it to a closer match. A linked item shows in the story's CFP or Breaking panel with "matched automatically" under it. If that item is later removed, its place shows the removal line, as for an item whose poster named the story. A story named by whoever posted the item always wins. Private stories are never matched, nor are closed or removed ones. A link stops showing if its story is made private or removed, or if the update it matched is removed, and an item more than 3 days old is not matched again; a story that closes later keeps its links. Home and search are unchanged, and so is the stored item. The operator sees **Unlink** beside the note; it asks once ("Unlink for good" or "Keep"), and an unlinked item is never matched again, to that story or another.

**Scenario:** Given matching is on for CFP and a CFP item with no story is posted, when an open, shared story has a close update from the day before, then within a couple of minutes the story's page, once reloaded, lists the item under "CFP about this story" with "matched automatically". Given the only close update is on a private or closed story, or is 4 days older, then the item is listed nowhere but Home.

**Scenario:** Given you are the operator and a matched item is wrong, when you press Unlink and then "Unlink for good", then the row goes and does not come back. Given any other reader, there is no Unlink. Given the site cannot save it, the row stays and says "Couldn't unlink. Try again."

A private story is listed only for its owner and for the operator. A story you hid is left out. The page does not say that a story was left out. Signed out, the page still only links to sign-in.

The rail read (`GET /api/stories/:id/rail`) also carries what the site works out about the story (NEWS-455), which the story modules draw (NEWS-456).

- `branches`: for a hub, each branch's id, title, status and NOW line (`nowSummary`, `nowUpdatedAt`), in id order. A branch has none.
- `breaking`: the Breaking items whose story is this one, in the dashboard's 24-hour window, newest first, with the same fields. An item the site matched to the story carries `matched: true`, here and in `cfp`.
- `alsoIn`: for each tag this story has that another story also has, the tag and those stories' ids and titles, at most five stories per tag, in id order (a hidden or removed story takes no slot). A tag that entries use counts, on either story, only once at least one of those entries is shown: not removed, and dated at or before now. This is the same for everyone, the writer and the operator included. A tag no entry uses always counts. A tag also saved on the story itself waits with its entries, because the site does not record which way a tag arrived.

All three follow the Home rules: a private story is for its owner and the operator, a story you hid is left out, and a removed story or item is for the operator only, who sees it marked removed.

**Scenario:** Given a hub with a branch whose NOW line is "Qatar mediation stalled", when the rail is read, then `branches` has that branch with its title, status and NOW line.

**Scenario:** Given a story with a Breaking item about it, one about another story, and one removed, when a reader reads the rail, then `breaking` has only the first.

**Scenario:** Given a story with 12 CFP items matched to it, when you open its page, then the rail's "In the news" card, once opened, shows "CFP about this story" under Breaking with 5 rows, "5 of 12" and "Show all 12"; the button opens all 12 and then reads "Show fewer". Given 2 items, there is no count and no button. Given none, there is no panel.

**Scenario:** Given two stories share the tag "israel" and a third that shares it is removed, when a reader reads the first story's rail, then `alsoIn` names the second story only.

**Scenario:** Given a story whose only entry tagged "talks" is dated ahead, and another story with the same tag, when anyone reads either story's rail, then `alsoIn` does not list the other; once the entry's time comes, both do.

**Scenario:** Given a story whose only entry tagged "talks" is removed, and another story with the same tag, when anyone reads either story's rail, then `alsoIn` does not list the other.

**Where it stands and how we know (NEWS-523).** An open story's NOW box starts with the state of the story and its last check, above the NOW line.

- **The line** is one or two bold sentences on where the story stands, written by Claude with each check. Its evidence label is the weakest among the 1 to 5 entries it rests on, worked out by the site each time the page is read. When a check finds nothing new the line stays.
- **Checked:** when the story was last checked and when the next check is, such as "Checked Wed 9:20 PM ET · next Thu 9:00 AM ET", in your local zone. A time more than six days off carries its date. When the last check added no entries it reads "Checked Wed 9:20 PM ET, nothing new".
- **How we know** is a button that opens a box in place. It lists the entries the line rests on, each with its label, outlets and a link that jumps to it; what the label rests on; the last check's time, how many web searches it made, how many entries it added and up to five of the sites its results came from, then "and 7 other sites"; and how many of the 10 newest entries carry each label, with a link to how labels are set. The words searched for are never kept.
- **Late:** once the next check is an hour past due, as on the admin's Checks page, the times turn amber and read "Check late · last checked Mon Dec 28, 8:55 AM ET · was due Wed 9:00 AM ET", and the line turns grey and starts "As of Dec 28:". A page left open does not read the story again: once the check is an hour past due there, it greys the line the same way and says "Last checked … · was due …, reload for the latest".
- **Not recorded:** when the agent that made the last check did not say what it looked at, there is no line, and the box says "What it looked at was not recorded." A story with no check on record says "No checks recorded for this story". The label counts show either way.
- **Not shown:** the line, while an entry it rests on is removed, corrected or dated ahead; the whole part, on a closed story.
- On a phone the two times are on lines of their own, the button is full width and 44px tall, and the box is one column.
- The rail read carries it as `check`, and leaves it out for a closed story.

**Scenario:** Given a line that rests on an entry labeled Official and one labeled Single outlet, when you open the story, then the line shows Single outlet, and "How we know" lists both entries.

**Scenario:** Given a story whose check was due at 9:00 AM, when it is 10:00 AM and no check has run, then the page says "Check late" in amber and the line starts with the day of the last check. Given the page was opened at 8:00 AM and left open, then at 10:00 AM it says to reload for the latest instead.

**Scenario:** Given a story last checked by an agent that keeps no record of its checks, when you open "How we know", then it says what the check looked at was not recorded, and shows no line from an earlier check.

**Scenario:** Given a private story, when Claude checks it, then its line and record show only on that story's own page, to those who can open it.

**The brief (NEWS-482).** The story page's NOW box can hold a brief under the NOW line: 3 to 5 points on where the story stands, written by Claude from the story's own entries, once a day at most. The operator can switch the daily job on or off. While it is off no new brief is written, and a story that has never had one shows only its NOW line. Only shared, open stories get one; a private story is never sent to Claude for a brief.

- **A point** is a sentence or two, with an evidence label and links to the 1 to 5 entries it rests on, each by its date ("Dec 28 ↓"). A link jumps to that entry, and clears a chip or "New only" that was hiding it. The label is the weakest among those entries, worked out by the site each time the page is read, never chosen by Claude.
- **Under the points:** "Written by Claude from 31 entries", the day and time, and "2 newer entries since" when the timeline has moved on, with a Report link of its own.
- **Layout:** one row, "Brief · 4 points · Dec 29", which opens to two columns on a wide screen and one on a phone.
- **Not shown** on a closed story, or while an entry it cites is removed, corrected or dated ahead. The next daily run writes a new one. If that run fails, a brief that was still showing stays.
- The rail read carries it as `brief`, and leaves it out when there is none to show.

**Scenario:** Given a point that cites an entry labeled Official and one labeled Claim · no evidence shown, when you read the brief, then the point shows Claim · no evidence shown.

**Scenario:** Given a brief whose cited entry is then removed or corrected, when you open the story, then the brief is not shown, and the NOW line and timeline are as before.

**Scenario:** Given a brief and the "Official" chip picked, when you tap a date link to a Reported entry, then the chip goes back to All and the page moves to that entry.

**Scenario:** Given a story with a brief and two entries added since, when you open it, then the line under the points ends "2 newer entries since".

**Story modules (NEWS-456).** The rail read also carries `modules`: the story's fronts, claims, figures, actors and watch panels, in their sort order, each with the shape the agent sent (a stored panel that no longer passes its check is left out). A seats panel or a module the agent marked lead carries `lead: true`.

- **Lead.** The one panel marked lead sits above the timeline, under What changed, on every screen. The rest go in the rail's Key details card, after the seats panels. A story with no lead panel looks as it did. Empty modules are left out.
- **Rows.** A module shows at most five rows, then "All N ›", which shows the rest ("Fewer" folds them again).
- **Fronts.** Each row shows the front's name and its summary. A row that names a branch shows that branch's NOW line in place of the summary (the summary when the branch has none), "from branch:" with the row's label or else the branch's title, and a "Branch ›" link. A row whose name matches a tag on the story's entries (by name or slug, in any case) is a button: a tap turns New only off, picks that tag's timeline chip and brings the timeline into view. Any other row is plain text.
- **Claims.** Each claim shows its label chip (the eight entry labels), the claim, who said it and the date, and "entry ›" to that entry when the row names one.
- **Figures.** Each row shows the figure, its value, its source and date, and a "stale" mark when the date is more than 30 days before today in New York, or more than the figure's own limit when it has one. When the figure has a link, its source name opens the page it comes from in a new tab (NEWS-532). When it has a note, the note is on a line of its own under the figure (NEWS-541).
- **Official figures (NEWS-34).** A figures panel of its own in the Key details card, titled "Official figures", for numbers taken straight from the agency that publishes them. Only a feeder writes it, so the agents that check a story can't change it. The first, for the Iran hub, is US commercial crude oil stocks: the level in millions of barrels with the change on the week, "EIA" with the day it was published, and the Friday the week ended. It changes about once a week, and adds nothing to the timeline. Its source opens EIA's weekly report. If the feed stops, the last number stays with its date and is marked stale once the week ended more than 14 days ago. The second, for the Fed story, is US inflation (NEWS-541): the 12-month change in consumer prices, with and without food and energy ("core"), the last day of the month it covers, "BLS.gov" with the day the numbers were retrieved, and, under it, the notice BLS requires. It changes about once a month, its source opens BLS's report, and it is marked stale once the month ended more than 50 days ago. Only feeders add links, limits and notes: the agents that check a story add none, and when one changes a linked figure's value, source or date, the link and note come off.
- **Earthquakes (NEWS-556).** A panel in the Iran story's Key details card, titled "Earthquakes · Iran and the Strait of Hormuz", listing what the US Geological Survey measured in one box around both: magnitude 4.5 and up, the last 30 days, newest first. Each row has the magnitude, USGS's words for the place, the time in ET and a "USGS ↗" link to its page. A first, automatic reading says "not yet reviewed", and something USGS doesn't call an earthquake shows USGS's word, such as "explosion"; the site never suggests a cause. It shows five rows, then "Show all N". Under them it says "Magnitude 4.5 and up, last 30 days" and "Checked with USGS at 9:30 PM ET". With none, it says "None of magnitude 4.5 or more in the last 30 days". After three hours without a good check it says "Not checked since Dec 30, 2:00 PM ET" in amber. Only a feeder writes it, every 30 minutes and with no AI, so a size USGS revises or a quake it withdraws changes on the card by itself. It adds nothing to the timeline or to Home, and a closed story doesn't show it.
- **Actors.** Each group in bold, then its names. **Watch.** A numbered list.
- **Breaking about this story.** A panel in the In the news card listing `breaking`: the date, the label chip and the headline, linked to its entry when it has one. A USGS earthquake that the story's Earthquakes card lists is left out here.
- **Also in.** A panel in the Related stories card listing each shared tag and up to five of the other stories that carry it, linked. A tag whose every entry is removed or dated ahead is left out.

**Scenario:** Given a hub whose fronts panel is marked lead, with six rows, when you open it, then the fronts card sits between What changed and the timeline with five rows and "All 6 ›", and the fronts card is not in the rail.

**Scenario:** Given a front "Hormuz" and an entry tagged "hormuz", when you tap the Hormuz row, then the Hormuz chip is picked and only matching entries show.

**Scenario:** Given a front that names a branch whose NOW line is "Two carriers remain", when you open the hub, then that row shows "Two carriers remain", "from branch:" with the branch's title, and "Branch ›" to the branch.

**Scenario:** Given a figures row dated more than 30 days ago, when you open the story page, then that row is marked stale.

**Scenario:** Given a figure with a limit of 14 days and a link, dated 15 days ago, when you open the story page, then the row is marked stale and its source name opens the linked page.

**Scenario:** Given a story with both a "Casualties and costs" card and an "Official figures" card, when an automatic check updates the story's figures, then only "Casualties and costs" changes.

**Scenario:** Given USGS lists two earthquakes of 4.5 or more in the Iran area in the last 30 days, when you open the Iran story's Key details card, then its Earthquakes panel shows both, newest first, and when the list was last checked.

**Scenario:** Given USGS lists none there, when you open the Iran story, then the card says none was measured and when that was checked; given the feed stopped at 2:00 PM, when you open it at 6:00 PM, then the card says "Not checked since" with that time.

**Scenario:** Given a World events row for an earthquake that the card lists, when you open the Iran story, then the quake is on the card and not under Breaking about this story, and Home still has its one row.

When a story was removed, anyone who is not the operator sees one line, "Removed on <date>: <reason>", and a link home, with no title, timeline, or rail. The operator's account sees the story as it was stored, with "Removed on <date>: <reason>" above its header. When one update was removed and the story was not, a reader sees the same kind of line in that update's place and the rest of the story draws; the operator's account still sees the update, with its removal line above it. A removal line is not an update: it is never NEW, it is not in the entry count, the chip counts, the footer count, Entries per day, or What changed, and it does not take one of the ten places in a page of entries. It shows under All, and is left out under any other chip and under New only. A link that names a removed update opens on its removal line, highlighted. When a related story was removed, a reader does not see that title and the page does not say one was left out. The operator's account still sees the title. When a branch's hub was removed, a reader still sees the branch and the hub's name as plain text, with no link, date or reason. The operator's account still sees the hub name as a link.

**Scenario:** Given you have an account and a story has new entries, when you open its story page and scroll past every entry in the new block, then the dashboard +N for that story clears, and the page says you are caught up and how many entries cleared. Opening the page without scrolling that far does not clear the count.

**Scenario:** Given you have an account and a long story with three new entries, when you open a link to an older entry below them, then the page jumps there and the count stays. When you scroll up until the newest new entry has been on screen, then the dashboard +N clears and the page reads "✓ Caught up. The +3 is cleared." Given the jump lands with all three new entries already on screen, the count still stays until you scroll.

**Scenario:** Given you have an account, a story has no stored read place, and its page is too short to scroll, when you open it, then every entry is marked NEW with no divider. When the whole block has been in view for about five seconds, then the dashboard +N clears and the page says you are caught up. If you leave sooner, the count stays, unless you try to scroll (wheel, swipe or scroll key) without `?entry=`, which clears it at once. Selecting text does not clear it early.

**Scenario:** Given you have an account, a stored read place, and two entries newer than it (the newer with bullets "A1" and "A2", the older with none) and an unchanged note "Talks location", when you open the story page, then the box above the timeline lists "+ A1", "+ A2", the older entry's headline, and "= Unchanged: Talks location", and reads "`<last opened> → now · 2 entries`". After the +N clears by scrolling, the box is still there.

**Scenario:** Given you have an account and scrolled past the new block on an earlier visit, when you open the story again and nothing is newer than your place, then the page says caught up and does not name a count.

**Scenario:** Given a story with 34 entries and two NEW, when you open it, then 10 entries show and the footer reads "Showing 10 of 34 entries". When you press the footer, then 20 show.

**Scenario:** Given you have an account and NEW entries, when you choose a chip that hides one of them and scroll to the end, then the +N stays. When you choose All and scroll past the new block, then it clears.

**Scenario:** Given you have an account and two NEW entries on a long story, when you turn on New only and the page can no longer scroll, then the +N clears after about five seconds.

**Scenario:** Given a Telegram message links to `/shell/story/<id>?entry=<entry>&from=telegram` for a real entry, when you open it, then the page jumps to that entry, highlights it, marks it "From Telegram", and shows "Opened from Telegram · jumped to the entry it was about" with Dismiss. When you press Dismiss, then the box goes away, the mark and highlight stay, and reloading the page shows no box.

**Scenario:** Given you are signed out and open that Telegram link, when you follow "Sign in" and sign in, then you land back on the same story at the same entry, with the box. Given a sign-in address whose return goes to another site, when you sign in, then you land on the dashboard.

**Scenario:** Given a story in Elections and Middle East, when you open its story page, then the breadcrumb reads "← Home Stories / Elections / Middle East"; "← Home" links to the dashboard, Stories to the Stories page, and each category to Stories with it chosen.

**Scenario:** Given you open a story page with `?entry=<id>` for a real entry, when the page loads, then that entry is highlighted. Given the id does not exist, or the entry value is blank or not an id, when the page loads, then it opens at the top with no error.

**Scenario:** Given a timed entry from 9:00 PM Eastern on Thursday, November 12, when a reader in New York opens the story page that year, then its date column reads "Thu Nov 12" and "9:00 PM ET", with no relative age. On a phone-width screen the same text sits on one line above the entry.

**Scenario:** Given a hub with two branches and no entries, when you open its story page, then a Branches box under the NOW box reads "Branches · 2" and, once opened, lists both, the most recently updated first, and each title opens that branch's page.

**Scenario:** Given a hub with seven branches, one of them closed, when you open its story page, then the box reads "Branches · 7"; opened, five rows show, and Show all 7 opens the rest with the closed one last.

**Scenario:** Given a branch story, when you open its story page, then it names the hub story it is part of, and that name is a link to the hub's story page.

**Scenario:** Given a story with a seats panel "26th Knesset" of Coalition 58 and Opposition 52, a threshold of 61, and the note "61 to govern - neither bloc has it", when you open the story page and its Key details card, then the card shows that title, both numbers, the mark, and the note.

**Scenario:** Given that seats panel also gives a total of 120 seats, when you open the story page on a phone narrower than 360px, then the blocs fill 110 of 120 parts of the bar, the last 10 parts are empty, and the mark sits at 61 of 120.

**Scenario:** Given that seats panel with a total of 120, when you open the story page on a screen 360px wide or more, then the card draws 120 seats in a half circle: 58 blue from the left, 10 grey in the middle, 52 in the second colour on the right, with "61" and "to govern" in the centre and "Unheld 10" in the legend.

**Scenario:** Given a seats panel with a total of 651, when you open the story page on any screen, then the card draws the bar.

**Scenario:** Given that seats panel lists Party A 32, Party B 11, Party C 8 and Party D 7 under Coalition 58, when you open the story page on a screen 360px wide or more, then Coalition's 58 seats run in four shades of its colour in that order, and the legend lists the four parties under Coalition, on one line under its total on a phone.

**Scenario:** Given a seats panel with parties and a total of 651, or a phone narrower than 360px, when you open the story page, then the card draws the bar with the blocs only and the legend still lists the parties under each bloc.

**Scenario:** Given an agent posts a seats panel whose Coalition parties add up to 51 while Coalition is 58, then the post is refused (422) naming the sum.

**Scenario:** Given an agent posts a tag slug of more than 200 characters, or a panel payload or Morning data more than 100 levels deep, then the post is refused (422) naming the field, and nothing from that item is stored.

**Scenario:** Given an agent posts a link, an entry or a CFP item whose story id is more than 200 characters, then the post is refused (422) naming the field, and nothing from that item is stored.

**Scenario:** Given an agent posts a story whose category list holds an id too long to store, then the post is refused (422) naming `categoryIds`, and nothing from that item is stored.

**Scenario:** Given a story whose entries run from January 1, 2025 to January 2, 2026, when you open its story page, then the chart is titled "Entries per month", has one bar for each month from Jan 2025 to Jan 2026, and its axis reads "Jan 2025" and "Jan 2026". A story whose entries span 61 to 365 days gets "Entries per week" instead.

**Scenario:** Given a story has a date yesterday, a range that is still open, and six dates from today on, when you open the story page, then yesterday is hidden and the five soonest of what remains are shown, the open range first.

**Scenario:** Given a story has entries on three days and you turn on New only so only one entry shows, when you look at Entries per day, then the chart still has one bar for each day from the first entry to the latest.

**Scenario:** Given entries cite Times of Israel four times, when you open the story page, then Sources shows "Times of Israel 4" as a link, apart from the source chips on each entry.

**Scenario:** Given a story with 7 artifacts, when you open its page and the Sources and records card, then ARTIFACTS sits just above Sources with the 5 newest records, "5 of 7" and "Show all 7"; the button opens all 7 and then reads "Show fewer". Given none, there is no ARTIFACTS heading.

**Scenario:** Given one report backs updates in two stories, when the bot that posted it corrects its title, then both stories show the new title. When that bot removes it, both show the removal line in its place.

**Scenario:** Given an update backed by a report and cited to Reuters, when you read the timeline, then its links are "Report GOV/2025/24" in blue and then "Reuters".

**Scenario:** Given this story points at another story with the note "Hub. Netanyahu keeps war powers as caretaker", when you open the story page, then that title is a link to the other story and the note sits under it.

**Scenario:** Given a related story is private to someone else, or you have hidden it, when you open the story page, then that story is not listed and the page does not say one was left out.

**Scenario:** Given a story has no seats, no upcoming dates, no entries, no cited sources, and no related stories, when you open its story page, then there is no right rail and the timeline is the full width.

**Scenario:** Given a story with a Breaking item, 8 CFP items and two next dates, when you open its page at any width, then the rail's cards are all closed, "In the news" reads "1 breaking · 8 CFP items", and opening it shows both panels while the other cards stay closed.

**Scenario:** Given an open card, when you go to another story or reload, then that card is closed there.

**Scenario:** Given 3 new entries with 6 changes between them, when you open the story, then What changed shows 3 lines and "Show all 6 changes".

**Scenario:** Given a story page with a rail, when the window is about 640px wide or narrower, then the rail sits under the timeline. Wider than that, the rail is on the right.

**Scenario:** Given you are signed out, when you open a story page, then it says "Sign in to see this story", linking to the sign-in page and back to that story, and does not show Follow, Hide, NEW marks, the divider, or caught up.

**Scenario:** Given a private story, when its owner or the operator opens it, then the page opens and says Private. When anyone else opens it, then they see Story not found.

**Scenario:** Given a bot has removed a story, when anyone but the operator sends a follow, hide, clear or read-place request for it, then the server answers Story not found, as for a story that does not exist, and stores nothing. The operator's requests work as before.

**Scenario:** Given a bot has removed a story, when you open its story page and you are not the operator, then the page shows "Removed on <date>: <reason>" and a link home, and nothing else of the story. When the operator's account opens that page, then the story is there as it was stored, with the removal line above its header.

**Scenario:** Given one update on a story was removed and the story was not, when you open that story and you are not the operator, then the removal line is in that update's place and the other updates show. It is not marked NEW and is not counted. When the operator's account opens it, then the update is still there, with the removal line above it.

**Scenario:** Given a related story was removed, and this story and its updates were not, when you open this story and you are not the operator, then that title is not under Related and the page does not say one was left out. When the operator's account opens it, then the title is still there and the page does not say it was removed.

**Scenario:** Given a branch's hub was removed, and the branch was not, when you open the branch and you are not the operator, then the branch page opens and names the hub as plain text, with no link, date or reason. When the operator's account opens it, then the hub name is still a link.

## Topics

The header's **Topics** link opens All topics (`/shell/topics`). Editing the topics is for the admin, in **Edit topics**: the Categories & topics tab of the admin area, at `/shell/admin/categories`. The old address, `/shell/topics/edit`, sends the admin there and shows the plain "404 Not Found" to anyone else.

### My topics, All topics and topic pages

**My topics** is the side column on All topics and every topic page, and the counts behind the dashboard's Topics heatmap. It lists each desired topic with a link to its page, how many stories are shown and how many were filtered out, and a **why shown** line that is closed until you open it. Both counts cover the last two days, as the Brief does. Filtered out counts stories that were considered for that topic and dropped; a story dropped before any topic matched counts for no topic. **Why shown** names only the topic's real rules: its level (Core or Watch), up to four of its keywords, and "nothing new since <day>" when nothing is shown and the last story kept for it is older than two days. The side column links to **Filtered-out stories** and, for the admin, has **Edit topics**.

On the dashboard, the **Topics heatmap** (headed "Topics · last 2 days", "Topics · 2 days" on a phone) has one tile for each topic you have not hidden: the ones you follow first, then the rest in the Brief's order, with no limit. Each tile shows the topic name, wrapping only between words (a word too long for the tile ends in "…"), and "N shown · M out", and is shaded blue by how many stories it showed in the last two days: no tint at 0, then a step deeper blue for 1–2, 3–4, 5–6, 7–8 and 9 or more. The text on every shade meets the AA contrast level. Tapping or clicking a tile opens one line under the grid: the topic name, "N shown · M filtered out · why shown", and its why-shown rules (the same wording as above); tapping it again, or another tile, closes it or swaps it. Each tile also has a › link to its topic page, and **All topics ›** in the heading opens All topics. The grid is 3 tiles across on a wide screen and 2 on a phone. Every tile and its › link are 44px targets, and on a phone so is All topics ›. Tabbing to a tile or its › draws a blue ring; an open tile has a blue border and edge. When no topic you can see showed a story in two days it says "Nothing new: no topic shown an item in 2 days." If the counts, or your topic choices, cannot be read it says "My topics could not be loaded." rather than risk showing a topic you hid. While it waits for your topic choices it shows plain tiles with no names, so a hidden topic never shows. Following, hiding and Unhide are on All topics and topic pages, not in the heatmap.

With an account you can **Follow** and **Hide** a topic, on its page and beside each heading on All topics. Following lists the topic first in My topics and the Topics heatmap and marks it Following in My topics; it does not filter or notify. Hiding takes the topic out of My topics and the Topics heatmap, its section out of All topics, and its pill out of the row, for you only. Follow and Hide appear only once your topic choices have loaded. A line "N hidden topic(s) · Show" lists them, each with **Unhide**. Fetching carries on for a hidden topic, and its page still opens, marked Hidden, with **Show topic**. If a change cannot be saved, the page puts it back and says so.

While All topics or a topic page loads, grey placeholder shapes (still, with no shimmer) stand in for the topic pills, the Brief's story cards and the My topics column, and assistive tech hears "Loading…" once. They show no topic names and no Follow or Hide, and they wait for your topic choices, so a hidden topic never flashes. The pills and My topics fill in once your choices load; the story cards stay placeholders until the stories arrive. Signed out, the sign-in link takes their place. The writing screens, Edit topics and Filtered keep their "Loading…" text.

All topics shows the topic Brief: a row of pills (All, then each topic you have not hidden, with its shown count) and one section per topic with stories. A topic page shows only that topic: its name, level and counts, Follow and Hide topic, the pills with that topic marked, and its stories under "Stories · last two days, pinned first, then by significance". Both pages keep the Brief's tools: Add story, Brief settings (the button is named “Brief settings” so it is not confused with the header’s Settings link) with keyword filters, Approved / Filtered / All, three stories then **More**, full stories, Like, **Less like this**, Remove on your own stories, and Mark as read. A topic page opened with `?story=<id>` opens that story (under More too) and scrolls to it.

Signed out, All topics says “Sign in to see your topics” and a topic page says “Sign in to see this topic”. Each is a link that comes back to the same address, query included. They show no topic names, counts or stories, and no My topics column, Brief settings, Add story, Follow or Hide. A topic address says the same whether or not the topic exists. The server refuses the topics, counts and stories signed out too, so hiding them is not only on the page. If the news service can't be reached, the page does not ask you to sign in. The dashboard signed out shows only its sign-in link. On a topic page the Filtered view (Approved / Filtered / All) still lists every filtered story, not only that topic's.

**Scenario:** Given you open All topics, when the page loads, then you see a section per topic with stories, the topic pills, and My topics beside them (below them on a narrow screen), each topic with "N shown · M filtered out" and a closed "why shown".

**Scenario:** Given you are signed in with an account, when you choose Hide topic beside a heading on All topics, then that section, its pill and its My topics row go away at once, and "1 hidden topic · Show" appears. Show then Unhide brings it back.

**Scenario:** Given you have seven visible topics, when you open the dashboard, then the Topics heatmap shows seven tiles (followed first), each shaded by its shown count, with none for a hidden topic. When you tap a tile, then one line under the grid shows its counts and why shown; tapping it again closes it.

**Scenario:** Given no topic you can see showed a story in two days, when you open the dashboard, then the Topics heatmap says "Nothing new: no topic shown an item in 2 days." and still links to All topics.

**Scenario:** Given you follow a topic, when you look at My topics, then it is listed first and marked Following, and All topics shows the same stories as before.

**Scenario:** Given a topic has nothing new, when you open its page, then it says "No new stories for this topic in the last two days."

**Scenario:** Given you open a topic page for a topic that does not exist, when the page loads, then it says "Topic not found" and links to All topics.

**Scenario:** Given you are signed out, when you open All topics, a topic page or Filtered out, then you see a sign-in link and no topic names, counts, stories, Brief settings or Add story, not even while the page loads; an address ending in `#settings/filters` opens no dialog.

**Scenario:** Given you are signed out, when something asks the server for the Brief's topics, counts or stories, then it is refused (401). `GET /api/brief/overview` answers with only the app version and that you are signed out.

**Scenario:** Given you are signed in, when All topics or a topic page loads, then no sign-in link shows on the way.

**Scenario:** Given you are signed out, when you open a topic page and choose Sign in, then after signing in you are back on that topic page.

### Edit topics

Edit topics is the admin's list of what the Brief looks for and what it filters out. It is the second box of the admin area's Categories & topics tab (`/shell/admin/categories`, headed “Topics · what the Brief looks for”); the form and its rules are as they were, and the admin frame (see Admin) supplies the header and the 404. Changes save immediately. If the session ends while you edit, the box shows the password field and a link to the sign-in page at `/shell/sign-in` (this form's link does not carry a return address, so after signing in you open the page again). `/shell/topics/edit` goes to the tab for the admin (replacing the old address in history) and shows “404 Not Found” to anyone else, signed in or out.

- **Core** and **Watch** are desired topics. Core topics are not held to a significance bar. Watch topics keep a story only when it is judged a significant development.
- **Undesired** topics describe what to filter out. They never get a Brief section.
- **Keyword & outlet mutes** drop a story that matches a keyword, optionally only from one outlet. A mute wins even when the story also matches a desired topic.
- Each topic can have a name, a description, keywords (one per line), a search query, notes, and extra full-story sections: Business angle, Technical details, What you can do, History, and Map. The Map choice is listed on the form. The Brief does not draw a map for it.
- You can add, edit, remove, and move a desired topic between Core and Watch. Removing a topic asks you to confirm.
- Within Core, Watch, and Undesired, the Topics page lists names A–Z. The Brief does not use that A–Z order (see The Brief).
- A link, **See what was filtered out**, goes to Filtered out.

**Scenario:** Given you are signed in and have no topics at a level, when you view that section, then it says none are there yet.

**Scenario:** Given you add a desired topic with a name, when you save, then it appears under Core or Watch and the Brief can use it on the next refresh.

**Scenario:** Given you add a mute keyword, when a story contains that keyword, then the Brief hides it and a later refresh treats it as filtered out, even if a desired topic also matches.

**Scenario:** Given the server fails while saving, when the error comes back, then Topics shows a short “try again” message. A conflict such as a duplicate name still shows the specific message.

There is no Radar page. `/radar` is not found.

## The Brief

The Brief is the topic list on All topics (`/shell/topics`) and, one topic at a time, on topic pages. The old address `/brief` goes to All topics. One section per desired topic that has something to show: all Core sections first, then all Watch sections, in saved topic order (not the A–Z order on the Topics page). The level name (Core or Watch) sits next to the topic name.

A story that matches several topics appears once, under the earliest matching section in that order. A story whose topics are all gone or undesired is not shown.

Each section shows three stories. **More (N)** reveals the rest. **Show fewer** hides them again. Stories you added yourself are pinned first. After those, more significant stories come before less significant ones, then stories covered by more outlets, then newer stories.

Topics with nothing to show are one line at the bottom: `Nothing new: …` (Core names first, then Watch).

Stories are from about the last two days. Older ones drop off.

**Scenario:** Given you have no desired topics, when you open All topics, then it says “No topics yet” and, for the admin, links to Edit topics.

**Scenario:** Given you have topics and nothing new for them, when you open All topics, then it says “No new stories for your topics” and lists the quiet topics.

**Scenario:** Given no stories have been saved yet, when you open All topics, then you see the owned-brief fixture: a single sample story (“Owned brief fixture — CFP sample…”) and no topic sections.

**Scenario:** Given you are signed in and open an old shared article link (`/latest/<category>/<n>`), when the page loads, then you land on the topic page of the topic that holds that story, with the story open. If it is in no topic, or cannot be found, you land on All topics. If the news service can't be reached or answers with an error, you land on All topics. `/brief`, `/latest` and `/latest/<category>` go to All topics.

**Scenario:** Given you are signed out and open an old shared article link, when the page loads, then you get the sign-in page, and after signing in the link opens its story as above. If you don't sign in, going back leaves the sign-in page without sending you to it again.

**Scenario:** Given single-page mode, when you open All topics, then you see the shell’s plain list.

**Scenario:** Given a topic has five kept stories, when you view its section, then three are visible and **More (2)** reveals the other two.

## Story cards and summaries

A card shows the headline, a short summary, and links to the articles. When more than one outlet ran the story, the card says `+N outlets` (N is the extra outlets). An official or primary statement can show an **Official statement** badge.

The summary is one or two neutral sentences written from the story’s own text. It is labeled **AI summary — not ground truth**. It is not a verdict, a trust score, or a claim that the story is true.

**Scenario:** Given a shown story has readable text and you are signed in, when the summary is missing, then the card says “Summary loads when you open this story,” and opening it shows “Loading summary…” until the summary appears.

**Scenario:** Given the story has no readable text, when you view the card, then it shows the headline and “Full text unavailable,” and no summary is invented.

**Scenario:** Given your session ended while the page was open and the summary was not already saved, when you open the card, then it links to Topics to load summaries.

**Scenario:** Given too many on-demand summaries have been requested this hour, when you open another story, then the card says the summary limit for this hour has been reached.

Summaries for the top stories in each section are prepared during refresh. The rest wait until you open them. If summaries could not be written on the last refresh, the refresh bar says so. The “not configured” lines for story scoring (TypeSafe) and summaries (Ollama) come from the keys set on the running app now, not from the last refresh.

**Scenario:** Given the TypeSafe and Ollama keys are set but the last refresh ran without them, when you load or reload the Brief, then the refresh bar does not say “not configured”. With a key missing, it says that provider is not configured.

## Full stories

Every topic Brief card can open a **Full story**. Opening the card loads it when it is not already saved. While it loads, the card says “Loading full story…”; that line shows only while a request for that card is in flight. A card auto-loads only when it is the one open card. When several cards are open, whether opened together or one after another while an earlier card is still open, the newly opened card does not load on its own and shows a **Load full story** button instead. You must be signed in; otherwise the card links to Topics.

A full story can include talking points, a timeline, and questions about what to verify or what is still unknown. When the articles support them, it can also show perspectives and a pull quote. If the topic asked for them, it can add a business angle, technical details, practical follow-ups, or history. Empty sections are left out. No map is shown. Generated sections are labeled **AI-assisted — not ground truth.**

When the underlying articles change in a meaningful way, an updated full story can show **Updated: …**.

Links, quoted lines, and link-backed claims on a card or full story are checked against sources fetched for that run. A link or quote that does not match a fetched source stays on the card and shows as **Unverified** (advisory). A claim that would have been called “debunked” without a linked refuting source among those fetched sources shows as **Unconfirmed** (advisory) — not a verified, false, or debunked badge. Items that match a fetched source show no mark. The marks are keyboard-reachable and polite for screen readers. Failed checks never stop a refresh.

**Scenario:** Given a quote or link on a card matches a source fetched that run, when you view the card, then no unverified mark appears for that item.

**Scenario:** Given a quote was paraphrased or a linked URL was not among fetched sources, when you view the card, then an Unverified quote or Unverified link mark appears and is reachable from the keyboard.

**Scenario:** Given a claim has no linked refuting source among fetched sources, when you view the card, then an Unconfirmed mark appears (advisory), not a false or debunked badge.

**Scenario:** Given a card cites a court case that could not be found, or links to a CourtListener opinion page (which is not confirmed), when you view the card, then an Unverified citation mark appears (advisory). If court lookups are switched off or unavailable, the same mark appears.

**Scenario:** Given a cited court record was found and it was dismissed on procedure, when you view the card, then a note reads “Dismissed on procedure, not on the merits.” It is a note, not a judgment that the claim is false, and you can reach it and open it from the keyboard.

**Scenario:** Given a court docket was matched and CourtListener has its own record page, when you view the card, then the original link stays and a “CourtListener record” mark also appears; open it to follow the CourtListener record link. It is advisory, not a verification badge.

**Scenario:** Given a link points to the same page as a fetched source and differs only by a trailing slash, http versus https, or a tracking tag, when you view the card, then it is not marked Unverified for that difference alone.

**Scenario:** Given a citation mark no longer applies after a later check, when you view the card, then the old mark is gone.

**Scenario:** Given you are signed in and the story has readable text, when you open the card, then the full story loads and a later visit reuses it while the text is unchanged.

**Scenario:** Given several cards open at once and none has a full story yet, when they open, then no request is sent and each card shows a **Load full story** button instead of “Loading full story…”.

**Scenario:** Given one card is open, when you open a second card without closing the first, then the second sends no request and shows **Load full story**; clicking it sends exactly one request and shows loading, then the story or an error.

**Scenario:** Given the story has no readable text, when you open the card, then it says “Full story unavailable — no readable text.”

**Scenario:** Given the AI answers with a malformed response that cannot be read, when you load a full story, then the card says the full story could not be built because the AI response was malformed, not the generic “could not be loaded right now” and not that the model is unreachable. The failure is not retried automatically; you can try again.

**Scenario:** Given too many on-demand full stories have been requested this hour, when you open another one, then the card says the full story limit for this hour has been reached.

When the app reads a publisher's page for article text, it first drops script and style code, then reads at most the first 1,000,000 characters of what is left. Pages whose first megabyte is mostly script data still show their article text; a page with more than a million characters of real markup is read only up to that point. This keeps the app responsive while it reads large pages.

A few strong stories may get a full story during refresh (important stories, with several outlets or an official label). The others wait until you open them.

## Add a story and remove it

**Add story** (in the header, and when the plain list is empty) puts a story you found into the Brief. Only the admin has it: signed out, or signed in as anyone else, there is no Add story. If the admin's session has ended when they save, the form says “Log in to add stories” and links to Topics.

The form asks for a title, one desired topic (Core, then Watch; nothing is pre-selected), an optional note, and at least one http(s) URL. **Add to Brief** saves it and reloads the Brief.

The saved story is pinned at the top of that topic, with an **Added by you** badge. It follows the same two-day window, mutes, summaries, and full stories as other stories. For the admin, an expanded card for it offers **Remove** instead of Less like this. Remove deletes it from the Brief immediately. It does not appear under Filtered out.

**Scenario:** Given you have no desired topics, when you open Add story, then it says “Add a desired topic first” and links to Topics.

**Scenario:** Given the URL matches a mute or an undesired topic, or the story is already in the Brief, when you save, then nothing is added and the form explains why.

**Scenario:** Given you are signed in and the story is one you added, when you choose Remove, then the card disappears.

**Scenario:** Given your session ended while the page was open, when you try to remove a story, then the card says “Log in on Topics to remove stories.”

**Scenario:** Given the server fails, when you add a story, then you see a short “try again” message. A specific refusal (duplicate, mute, bad input) still shows its own message.

## Less like this

An expanded topic Brief card, other than a story you added, has **Less like this** for the admin; no one else has it. The panel offers:

- **Not interested in this subject.** The undesired-topic name starts as the headline, shortened to the name limit. Keywords are optional. Saving adds an undesired topic.
- **Block this outlet.** Shown when the story has an outlet such as `bbc.co.uk`. Saving blocks that outlet. If it is already blocked, the panel says so and does not save a second topic.

On success the card says the topic was added, that matching stories hide the next time the Brief loads, and that they are filtered out from the next refresh. A **View Topics** link is included. Escape cancels and returns focus to Less like this.

**Scenario:** Given you are signed in as anyone but the admin, when you expand a topic Brief card, then there is no Less like this and no Remove.

**Scenario:** Given a topic with that name already exists, when you save, then nothing is saved and the panel says a topic with that name already exists.

**Scenario:** Given any other save failure, when you submit, then the panel says “Could not save. Try again.”

Stories already on the Brief that match the new topic drop out the next time the Brief loads. Refresh applies the topic to newly collected stories.

## Like and Not relevant

For the admin, an expanded Brief card, and every card under Filtered, has two toggle buttons, **Like** and **Not relevant**. On a Brief card they sit beside Less like this. There is one list of choices for the whole site, and it steers scoring for everyone, so no one else has the buttons or can read the list ([NEWS-566](https://informedcrew.atlassian.net/browse/NEWS-566)). The Brief loads your saved choices once, and each card shows its own as pressed. Not relevant is a soft signal that steers later scoring; it never hides a story. Less like this is still the way to mute.

**Scenario:** Given you are signed in as anyone but the admin, when you expand a Brief card or open Filtered, then there is no Like, Not relevant or comment box, and a request for the list or a change to it is answered “not found” and changes nothing.

**Scenario:** Given a card with no choice, when you press Like, then it is saved, the button shows as pressed, and an optional comment box opens.

**Scenario:** Given Like is pressed, when you press Not relevant, then the choice switches to Not relevant and the comment box opens.

**Scenario:** Given a button is pressed, when you press it again, then the choice is cleared and the comment box closes.

**Scenario:** Given the comment box is open, when you type, then a count shows “n / 500” and the field stops at 500. Save stores the comment, and Cancel closes the box without saving.

**Scenario:** Given the server refuses a save, when you press a button or Save, then its message shows under the buttons and your typed comment stays.

There is no Feedback page. The old Feedback list (`/feedback`) went away with Kite ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)). Your saved choices and comments are kept on the server and still shape the next refresh. When an advisory reason cites one of these entries, the citation reads `feedback:<id>` as plain text for the admin. Anyone else sees “the admin's feedback” there, whether or not the entry still exists. After you delete the entry, the reason text stays and the citation reads “feedback removed”.

**Scenario:** Given a Filtered reason cites a feedback entry, when a reader who is not the admin opens the reason, then the citation says “the admin's feedback”.

**Scenario:** Given a Filtered reason cites feedback you still have, when you open the reason, then the citation shows as text and is not a link.

**Scenario:** Given you deleted that entry, when you open the same reason, then the reason text is still there and the citation says “feedback removed”.

## Read and seen

You can mark a story read, or use **Mark all as read**. Opening a story counts as seeing it.

**Scenario:** Given you are signed in, when you open a story or mark it read, then it stays on the page until the next successful refresh. After that refresh it is hidden.

**Scenario:** Given a hidden story later gains clearly more coverage (more outlets, or it is judged more significant) since you saw it, when the Brief reloads, then it can show again.

**Scenario:** Given you mark a story read, when you look at its card, then it shows a **Read** label and a muted style, and the change is announced politely.

**Scenario:** Given you are signed in and a story is marked read, when you reload the page, then that story still shows as read.

**Scenario:** Given you open a story, when you look at its card, then it shows as read.

**Scenario:** Given a read story, when you choose **Mark as unread**, then the card stops showing as read and the Brief clears the read record on the server once.

**Scenario:** Given a read mark or an unread request could not be saved (a failed request, or your session ended), when you try it, then the Brief shows a short error and puts the card back as it was. It is not shown as saved.

**Scenario:** Given you are signed in and a story is marked read, when you ask the server to mark it unread (`DELETE /api/brief/seen/:articleId`), then the read record is cleared and the next refresh keeps the story. Asking again, or for an id that was never read, changes nothing and still succeeds. When you are not signed in, the request is refused (401).

**Scenario:** Given a story is marked read, when the Brief list is loaded again (for example after a page reload), then that story carries `informed_seen: true` and `informed_seen_at` (the time it was marked read). A story that is unread, or that gained clearly more coverage since you read it, carries neither field. Marking a story read or unread changes the list response, so a cached copy is not reused.

**Scenario:** Given a story is marked read and no refresh has run since, when you open its full story, then it loads as for any listed story. Only the next successful refresh hides it.

Before the first successful refresh, nothing is hidden as already seen.

## Refresh

While the server is running, the Brief refreshes on a timer. The bar above the sections shows when it last updated and when the next refresh is due. A status line shows the app version.

Signed out, there is no **Refresh** control and no status, on any page. Signed in as anyone but the admin, the status shows but there is no Refresh.

Signed in and the provider keys are off: **Refresh** is disabled and the page says `Provider keys off`. It does not start a fetch.

Signed in and the keys are on: one click starts one fetch, and the button stays disabled until that fetch finishes. The status line says whether the keys are on and shows the last fetch time and result (`Last fetch succeeded`, `Last fetch failed`, or `No fetch yet`), with the time in your local time. **Refresh** reloads the Brief, including the Filtered list when Filtered or All is showing. While a refresh is running the button says “Refreshing…” and is disabled, and the status line says “Refreshing since” that local time, including after you reload the page. A refresh can take minutes. If the connection drops while the server is still refreshing, the button keeps saying “Refreshing…”, the page checks every few seconds, and the Brief reloads when the run ends. The page says “Refresh failed. Try again.” only when the run itself failed, or when the refresh never started. That line sits with Refresh, including on an empty Brief.

The empty Brief (no stories saved yet) shows the same status line and, when signed in, the same button.

The bar links to Filtered out. It says **N filtered out** when the last refresh dropped stories, and **Filtered out** otherwise.

Beside that link, an **Approved / Filtered / All** toggle chooses what the Brief shows. Every load starts on **Approved**. The choice is not remembered across reloads. **Approved** is today’s topic Brief (kept stories). **Filtered** lists stories the last refresh dropped, each with a short advisory reason you can open — separate from the Filtered out page, which stays for spot checks. **All** shows the Approved topic sections, then the Filtered list below (Filtered cards are not mixed into topic ranks).

The bar also says, in plain language, when a search source failed, when stories could not be scored, when summaries could not be written, or when the last refresh failed.

**Scenario:** Given you are signed out, when you open All topics, then there is no Refresh control and no status, only the sign-in link.

**Scenario:** Given you are signed in and the provider keys are off, when you look at Refresh, then it is disabled, the page says `Provider keys off`, and it does not start a fetch.

**Scenario:** Given you are signed in, the keys are on, and no refresh is running, when you press Refresh, then one click starts one fetch, the button shows “Refreshing…” and stays disabled until that fetch finishes, and the Brief reloads when the run finishes. The status line says whether the keys are on and shows the last fetch time and result (`Last fetch succeeded`, `Last fetch failed`, or `No fetch yet`).

**Scenario:** Given no stories have been saved yet, when you open the Brief, then you see the same status line and, when signed in, the same Refresh button.

**Scenario:** Given you pressed Refresh and the connection drops or times out while the server is still refreshing, when you wait, then the button keeps saying “Refreshing…” with no failure message, and the Brief reloads with the new stories when the run finishes.

**Scenario:** Given a refresh run failed on the server, or could not start and nothing is running, when the page finds out, then it says “Refresh failed. Try again.” next to Refresh, including on an empty Brief.

**Scenario:** Given a refresh is already running, when you look at Refresh, then the button says “Refreshing…” and stays disabled, the status line says “Refreshing since” your local time, the page checks until that fetch finishes, then the status line shows the result in your local time, and a click does not start a second fetch.

**Scenario:** Given stories have been saved and you open All topics, when the page loads, then Approved is selected and you see topic sections, not the Filtered list.

**Scenario:** Given the last refresh dropped stories, when you choose Filtered, then you see those drops with an advisory reason expander, and topic sections are hidden.

**Scenario:** Given you choose All, when the Brief updates, then Approved topic sections appear above the Filtered list.

Refresh collects stories from the configured news feeds and from search for your desired topics. It does not collect new posts from X. Posts that were already saved can still appear. It does not ask you to accept stories.

## Always-on copy

The Brief can keep running while this computer is off. Stories already saved are still there after a restart. If the extra search service is not set up, new stories still come from Google News. The always-on copy is running on the private machine, and it is not on the public internet. A laptop or phone can open it when Tailscale is installed on that device. Reading the Brief asks you to sign in, as everything else there does. The steps are in [the runbook](RUNBOOK.md).

**Scenario:** Given stories were saved on the always-on copy, when it restarts, then those stories are still there.

**Scenario:** Given the extra search service is not set up, when refresh runs, then new stories still come from Google News.

**Scenario:** Given Tailscale is installed on your laptop or phone and you are on Phil's private network, when you open the always-on copy, then the landing page shows at `/` without a password, and the dashboard, All topics and Filtered out ask you to sign in.

**Scenario:** Given you are on the public internet, when you try to open the always-on copy, then it does not open.

## Public address

The site also has a public address, `https://news.informedcrew.com`. The pages there are the same shell, served by Cloudflare, and they read and write through the API's public name, `https://news-api.informedcrew.com`, with your sign-in. Any address on the site opens directly: a story, a topic page, a Morning page, and the old `/brief` and `/latest/…` links, which go where they go on the Tailscale address. The Tailscale address keeps working with the same account and data. Adding stories by bot is not open on the public address.

**Scenario:** Given the public address is on, when you open a story link at `https://news.informedcrew.com/shell/story/<id>`, then the story page loads, and signed out it links to the sign-in page.

**Scenario:** Given you sign in at the public address, when you open Home, then the dashboard shows with your read places and Live updates shows LIVE, and a Breaking item posted by a bot appears behind "Show 1 new row" without a reload.

**Scenario:** Given you open `https://news.informedcrew.com/brief`, then you land on All topics.

## Filtered out

Filtered out (`/shell/filtered`) lists stories the last refresh dropped, and why. It uses the dashboard's dark look and header. It is for spot checks. There is no action to put a story back. You must be signed in; otherwise the page says “Sign in to see filtered stories”, a link that comes back here.

You can switch between **Last refresh** and **Last 48 hours**. Stories are grouped by reason, including Muted, **Blocklist**, Off-topic, Clickbait, Opinion, Rewrite / roundup, Sponsored, Not significant, Duplicate, Undated, Too old, and Not scored. A configured junk term drops the story before scoring (before Jev). Filtered out shows that drop under **Blocklist** with the exact machine reason `blocklist:<term>` (the matched config term, not an AI judgment). The committed blocklist is empty (`"blocklist": []` in server config), so this group stays empty until terms are added in config. When a curated RSS source has a scoring note (`criteria`), Jev-driven keeps and drops on that outlet can show advisory `criteriaRef` as `source:<id>`; no source note is set in the shipped config. Items can show the outlet, when they were published, the topics, “Muted by: …”, “Duplicate of: …”, and “Retried next refresh” when the drop is not final. The page says these scoring reasons are AI-assisted judgments, not ground truth (blocklist drops are config, not AI).

**Scenario:** Given a configured junk term matches a story on the last refresh, when you open Filtered out on **Last refresh**, then the story was dropped before scoring and appears under **Blocklist** with the exact reason `blocklist:<term>`.

**Scenario:** Given a curated RSS source has a `criteria` note and Jev scored a story from that outlet, when you open the advisory reason on the Brief **Filtered** view or inspect triage records, then `criteriaRef` is `source:<id>` for that source.

**Scenario:** Given you saved Like or Not relevant feedback on earlier stories, when the next refresh scores a story, then your most recent feedback (favoring the same outlet or topic, at most 20 entries and about 1,500 tokens) is shown to Jev as a soft hint. When Jev says a feedback entry drove its judgment, the advisory reason cites that entry (see Like and Not relevant). Not relevant never hides a story by itself, and a deleted entry is not used on the next refresh. If the entry was deleted, the reason text stays and the citation says “feedback removed”.

**Scenario:** Given you are signed in and the last refresh dropped nothing, when you open Filtered out, then it says “Nothing was filtered out.”

**Scenario:** Given no refresh has triaged stories yet, when you open the page, then it says no refresh has triaged stories yet.

You can reach this page from the Brief refresh bar and from Topics. It is not in the footer.

## Keyword filters

Brief settings → Filters can blur or hide stories on the topic Brief by keyword. This is saved in the browser. Opening Brief settings needs a sign-in, as the Brief does. The server still has the story.

- **Blur** obscures a matching card until you click it or press Enter on it.
- **Hide** removes matching cards. Stories from More move up to keep three on screen. A topic left with nothing disappears (it is not listed as quiet). If every story is hidden, the Brief says “Your keyword filters hide every story in your Brief” and links to **Adjust filters**, which opens Brief settings on the Filters tab.

A match is decided when the Brief loads. A summary that arrives after you open a card does not hide or blur that card. An open card keeps that decision across a reload, including the reload after a refresh. Closing every open card lets those stories be judged again. Changing the filter settings judges again immediately.

**Scenario:** Given blur is on and a card matches, when you move to it with the keyboard, then the announcement names the filter words (`Selected story: filtered (matches "…")`) and does not read the title. Enter or o reveals and opens it.

**Scenario:** Given you expand all, when some cards are still blurred, then those cards stay collapsed.

**Scenario:** Given you have a card open, when its summary finishes loading, then the card stays visible and unblurred even if the new text matches the filter.

## Keyboard and shared stories

`?` opens the keyboard shortcut list. Esc closes it. Information and success notices are announced politely. Warnings and errors interrupt.

On the Brief, `j` and `k` move through the stories on screen. `G` jumps to the last. `gg` jumps to the first. The selection is announced to a screen reader without moving keyboard focus, so the next key still does one thing. `Enter` or `o` opens the selected story. `x` closes it. `m` toggles read. `Enter` while a button or link is focused activates that control instead of the selected story.

The selection stays on the same story when the list changes (for example after Add story, Remove, or a reload) and clears if that story is gone. Nothing is announced for a selection you did not make.

**Scenario:** Given you are signed in and open an old shared link (`/latest/…`), when it opens, then it goes to the topic page with that story open (see The Brief), and `j` and `k` work as on any topic page.

## About and Transparency

There is no About page and no public Transparency page. Both went away with Kite ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)); a shell replacement is not scheduled. All topics and topic pages have no footer; the header's Topics link and My topics take its place. The old Radar link is gone.

## Shell

`/` and `/shell` are the dashboard. All topics is at `/shell/topics`, a topic page at `/shell/topics/<topic>`, and Edit topics in the admin area at `/shell/admin/categories` (the old `/shell/topics/edit` redirects the admin there). `/brief`, `/latest` and `/latest/<category>` redirect to All topics; an old story link, `/latest/<category>/<n>`, opens its story, after a sign-in when you are signed out. The shell has no Map tab and no Signals tab. A deeper page at `/shell/deep` stays on that page when you reload it. **← Back to All topics** on Filtered out opens `/shell/topics`.

**Scenario:** Given you open `/` or `/shell` while signed in, when the page loads, then you see the dashboard, and you do not see a Map or Signals tab. The address of `/` stays `/`.

**Scenario:** Given you open `/shell/deep`, when you reload, then you are still on that shell page.

On a phone (below 640px wide) every shell page keeps to one column with no sideways scrolling. The header puts the name, the Search button and Refresh on one line and Home, Stories, Topics and Sources on the next; the update times fold to one short line ("Updated 9:00 PM · next 9:00 AM") that you tap to see CFP, weather alerts and the date. Rows of pills (the trackers line, categories, statuses, topics, timeline filters) scroll sideways inside their own strip. Story rows show the status, +N and time on top, then the headline and summary. On a story page the cards beside the timeline sit under it instead. On Sources each outlet is two lines: the outlet and its group, then citations, stories and the last date. On a private story's writing screen, the optional fields (what changed, tags, sources) fold under **More**; a closed **More** shows a ▾ at any width. Every button, pill and standalone link is at least 44px tall.

**Scenario:** Given a 390px-wide phone, when you open any shell page, then the page does not scroll sideways, the name and Refresh share the top line, and tapping the short "Updated" line shows the rest of the times.

The shell is set in Geist Sans, with Geist Mono for times, kickers, uppercase labels, counts, badges and every control button (headlines and the trackers sentence stay sans, as do the "part of" and latest-change lines in developing stories). The fonts are served from the app itself, not from a font service.

**Scenario:** Given you open `/` or `/shell`, when the page loads, then body text and headings are in Geist Sans and times, kickers, uppercase labels, counts, badges and buttons are in Geist Mono, with no request to another site for fonts.

## Search

When you are signed in, every shell page has a **Search** button in the header (on a phone, a magnifier beside Refresh), and ⌘K on a Mac or Ctrl-K elsewhere opens the same search box from anywhere on the page, even while you are typing in another box (on a Mac, Ctrl-K is left to the text field). Signed out there is no button and the shortcut does nothing.

An empty box lists **Go to**: Home, Stories, Topics, Sources, and today's Weather and Market brief pages ("today" in New York time; a card not posted yet opens its page's not-posted state). Those two are listed for every account for now; for an account without Morning on they open a page that says there is no such post. Type and, a moment after you stop, the box shows up to five matches in each group:

- **Stories** you can see, by title or NOW line, newest first, each with its status (or "Branch"), "+N new" when you have unread entries, and how long ago its latest entry was. Hidden stories, removed stories and other people's private stories are never searched; the admin sees private stories, as everywhere.
- **Updates**: story updates, Breaking items and CFP items. Those that contain what you typed come first, newest first. Any places left go to the closest in meaning, so "ships attacked near the Strait of Hormuz" can find updates that use other words, and a search in another language can find English ones. They are close matches, not answers, and nothing close enough means no row. One or two letters match by words only. Each says what it is ("Update", "Breaking" or "CFP") and how old it is. The rules for hidden, removed and private stories are the same as for Stories. What you type is not stored or logged and does not leave the server. If the part that compares meaning is off or busy, the group shows only items that contain your words.
- **Topics** you have not hidden, by name or keyword, the ones you follow first, each with how many stories the Brief shows for it ("Topic · 9 shown").
- **Sources**: cited outlets from the last 30 days, by name, with their citation count.
- **Go to**: the pages above whose name matches.

↑ and ↓ move through every group, Enter opens the row, ⌘-Enter or Ctrl-Enter opens it in a new tab, and Esc closes the box and puts you back where you were. A story opens its page, an update opens its story at that entry, a topic its topic page, an outlet opens Sources with that outlet's row open, and a Morning row its Morning page. A CFP item, and a Breaking item with no story, is marked ↗ and opens its source in a new tab, with the search box left open. While a new search is being read the last results stay, but Enter waits for the new ones. With no matches it says "No matches for “…”" and what it searches; if the search can't be read it says "Search failed. Try again." It summarizes nothing. On a phone the box is a full-width sheet from the top with tall rows and a Close button. The box fades in quickly, and not at all if you have asked your device for reduced motion.

**Scenario:** Given you are signed in on any shell page, when you press Ctrl-K (or ⌘K), then the search box opens with the cursor in it, listing Go to.

**Scenario:** Given the search box, when you type "iran", then you see matching stories, topics and outlets, and Enter opens the first story's page.

**Scenario:** Given a story update says "Navy escorts 17 tankers through Hormuz", when you search for "ships attacked near the Strait of Hormuz", then it can be listed under Updates, and Enter on it opens the story at that entry.

**Scenario:** Given a CFP item matches your search, when you open it, then its source opens in a new tab and the search box stays open.

**Scenario:** Given the part that compares meaning is not answering, when you search, then Updates lists only items that contain your words, and the other groups are as usual.

**Scenario:** Given you hid a story or a topic, when you search for it, then it is not listed, and neither are the story's updates.

**Scenario:** Given you are signed out, when you press Ctrl-K, then nothing opens and there is no Search button.

## Posts from Grok Bot

Grok Bot sends the new dashboard's content to the server: stories, story updates, Breaking items, CFP items and the CFP footer, the Morning cards, and artifacts. Grok Bot is the first of the bots (agents) that may post. Each agent signs in with a token of its own, not a user account. The operator adds agents, turns one off or back on, or gives one a new token with the `npm run agents` script, and each token is shown once. The admin can also list agents and turn one off or back on through the admin API (`/api/admin/agents`) and on the admin Agents page. Through the admin API (`/api/admin/stories`) and the admin Stories page the admin also lists every story and can close one, hand it to another agent (with a dry run first), make it due now, skip its next check, remove it with a reason, make it private to an account or shared again, or make a story by hand and edit it (see Admin). The admin can also feature one shared story for the landing page, or clear it, with the Stories page's Feature on landing; featuring one clears any other. Anyone, signed out, can read that one story's title, status, cadence, entry count, first entry date, the time of its newest update, NOW line and two of its updates (the newest resting on a ruling, an official record or a named person on the record, and the newest from one outlet, still unfolding, or a claim, or else the two newest), each with its label and sources. A private or removed story is never shown that way, and no other story can be read signed out. A featured story that is made private or removed loses its feature, so it does not come back on the landing page if it is shared or restored again; the admin has to feature it again. The landing page shows it as its Example story card. The server records which agent wrote each item. Sending the same item twice changes nothing. A story can be private to one user; only the agent that created it can read it back. A bot cannot edit an update once it is stored. An artifact is the exception: the bot that first posted it can correct it, and there is only one per link, so a second bot is pointed to the stored one. For an update, a bot can correct one, its own or another bot's, on a story it can see, by posting a new update that names the old one, and both stay. It can remove only a story it created or an item it wrote first, and an update only while it can still see the story. The stored text stays. Removing the same item again keeps the first reason. There is no way to undo a removal from the site, and no signed-in person but the admin has a remove or correct control for what bots posted. The server keeps what it accepts, removed items included. The dashboard at `/shell` shows the stories, Breaking, the Morning cards and CFP. The contract is in [INGEST.md](INGEST.md).

Each Morning card may also carry up to eight detail sections (a heading, a plain-text body, and up to five sources, each a label with an optional web link), and a BLUF card may carry sections and nothing else. The cards on the dashboard do not show them. A signed-in reader's browser can read one card's post for any ET day through `GET /api/morning/<card>/<date>`: a day with no post gives the card's latest earlier post, marked "as of", along with who wrote it, the nearest earlier and later days, the card's posted days that week, the other cards' days and, for BLUF, that day's Breaking items. Signed out it answers 401, and reading it changes nothing. An account without Morning on gets 404 (not found) for every card and date, as it does for the Market series and for marking the Weather card read; the live connection does not tell it when Morning changed. The Morning detail pages show it (see Morning, above).

**Scenario:** Given a Market post for Nov 13 and none for Nov 14, when a signed-in reader's browser asks for Market on Nov 14, then it gets the Nov 13 post marked "as of", with Nov 13 as the day shown.

**Scenario:** Given Grok Bot posted `grok:morning:market:2026-11-12` and later its correction `grok:morning:market:2026-11-12:c1`, when the reader's browser asks for Market on Nov 12, then it gets the correction.

**Scenario:** Given a date after today in New York time, or before a card's first post, when the reader's browser asks for that card on that date, then the answer is not found. Signed out, the answer is 401.

**Scenario:** Given Market posts for Nov 4, 5, 6, 9, 10, 11 and 12 and a correction for Nov 11, when the reader's browser asks for the Market series with 7 days, then it gets those 7 days oldest first, with Nov 11 showing the correction's values, and no entry for Nov 7 or 8.

**Scenario:** Given Market posts on the last 7 days with no post over a weekend, when Home opens, then S&P, Nasdaq and VIX each show a blue line with a dashed grey join across the weekend, and the S&P line is labelled "S&P over the last 7 posted days".

**Scenario:** Given the Market series cannot be read, when Home opens, then the three figures show with no line and no error text, and the card is the same size as when the lines are drawn.

**Scenario:** Given only one day has a Market post, when Home opens, then the Market figures show with no lines.

**Scenario:** Given a Market post that has no Nasdaq quote, when the reader's browser asks for the series, then Nasdaq is empty for that day and the other quotes still show.

**Scenario:** Given only one day has a Market post, when the reader's browser asks for the series, then the answer says there is not enough to draw a line. A `days` value that is not a whole number is refused, and one outside 2 to 30 is held to 2 or 30.

**Scenario:** Given a BLUF post whose data carries anything but sections, when a bot sends it, then it is refused.

**Scenario:** Given the Market card shows "latest on file: Wed", when the reader clicks the card, then Wednesday's Market brief page opens.

**Scenario:** Given a Market post with four sections, when the reader opens its page, then the four sections show in the order posted, each source with a web address as a link and any other source as plain text.

**Scenario:** Given no Market post on Friday and one on Thursday, when the reader opens Market for Friday, then Thursday's post shows with "As of Thu …: no Market brief on Fri …", and Friday is dashed in the day strip.

**Scenario:** Given OSINT briefs stored before Jan 1, 2027, when the operator opens Home, search or a Morning page, then none of them lists an OSINT brief; when a signed-in reader with Morning on opens a saved link to one, then it opens and says the OSINT brief is no longer written. Given a bot posts a new one, then the server refuses it.

**Scenario:** Given Grok Bot has its own token, when it posts a story and then posts it again unchanged, then the story is stored once, the second post reports nothing changed, and the story is recorded as written by Grok Bot.

**Scenario:** Given Grok Bot posted an item, when it reads that item back, then the item names Grok Bot by its id and its name. A story read-back names its creator the same way. An item a person wrote still names that person by id only, and an item written before agents existed still names no one. Turning an agent off does not remove its name from items it already wrote.

**Scenario:** Given an update is already stored, when Grok Bot posts the same id with a different headline, then it is refused as a conflict, and the stored update is kept.

**Scenario:** Given a post without a token, with a wrong one, or with the token of an agent the operator turned off, then it is refused and nothing is stored.

**Scenario:** Given the operator gives an agent a new token, when the agent posts with its old token, then it is refused, and the new token works at once.

**Scenario:** Given the operator turned an agent off, when they turn it back on, then its existing token works again at once and no new token is made. The admin API's list of agents, and the admin Agents page, show when each agent last wrote, by the time of the newest item it posted (an item dated earlier than when it was posted counts as that earlier time).

**Scenario:** Given Grok Bot posted a private story, when another agent asks to read it back, then it is told there is no such story, and Grok Bot can still read it back.

**Scenario:** Given Grok Bot posted a private story, when another agent posts the same story id, or an update about it, then it is refused and the story is unchanged. Likewise, only the agent that created a shared story can make it private.

**Scenario:** Given the admin made a bot's story private to an account, or shared it, when an agent re-posts the story with a different owner or none, then the rest of the post is stored, the owner stays as the admin set it, and the agent is told the owner was kept. A story the admin never set follows the rule above.

**Scenario:** Given a reader wrote a private story in the site, when the admin tries to make it shared or give it to another account, then it is refused and the story stays private to that reader. It cannot be handed to an agent either. The admin can still remove it, with a reason, close it, or change its next check.

**Scenario:** Given the admin removes a story through the admin API, when they give no reason, then it is refused; with a reason, the story reads back removed, by the admin's account, and removing it again keeps the first reason. There is no restore and no hard delete in the site.

**Scenario:** Given Grok Bot wants to see where a story stands before it posts, when it asks for the list of stories, then it gets every shared story and the private stories it created, in pages by story id, each with its status, check times and latest update (or none). Another agent's private stories are not in the list.

**Scenario:** Given an agent asks for the list with a limit that is not a whole number from 1 to 200, or with a page marker the server did not give it, then it is refused as invalid.

**Scenario:** Given the server has no database set up, when Grok Bot posts, then it is told the service is unavailable, and the rest of the site works as before.

**Scenario:** Given Grok Bot posted a story or an item, when it removes that item and gives a reason, then the stored text stays and the item is marked removed. Removing it again keeps the first reason. Another bot cannot remove it.

**Scenario:** Given an update is stored, when Grok Bot posts a new update on the same story that names that update as the one it corrects, then both stay. The new one names the update it corrects, and the first one names the correction. A second correction of the same update is refused until the first correction is removed. It cannot correct itself, correct a correction, correct an update on another story, or correct an update it cannot see.

**Scenario:** Given Grok Bot asks for its list of stories, then a story it removed is still listed and marked removed, including a private story it created, and another bot's private story is still absent. The latest update on a story skips a removed update, and is none when every update was removed.

**Scenario:** Given Grok Bot reads an item back after removing it, then the item still has its text and also says when it was removed, the reason, and which bot removed it.

**Scenario:** Given Grok Bot removed a story it can still see, when it posts a new update or Breaking item on that story, then the post is refused. A bot that cannot see that story is told the story does not exist. Posting the story again may change its stored fields and does not clear the removal.

**Scenario:** Given Grok Bot can see a removed story, when it posts a new branch under it or a new story link to it, then the post is refused. A branch or link posted before the removal may still be posted again.

**Scenario:** Given an update's writer can no longer see the story, when that writer or anyone else tries to remove the update, then the update stays.

