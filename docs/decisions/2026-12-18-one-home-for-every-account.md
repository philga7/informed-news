# One Home for every account (NEWS-459)

**Decision:** Phil chose on Fri Dec 18, 2026 (about 4:27 PM ET, every recommendation) to drop his separate Home. Every account, his included, gets the panel-built Home the Round 5 drawings show for a tester (HomeOne, PhoneHome state 2):

- **Morning is a panel** only the operator's account has (`/api/me/settings` lists it for no one else). It starts on, sits where it sat (after the trackers line on a wide screen, after What's moving on a phone), and the operator can turn it off. When it is not shown, Weather leaves the trackers line too.
- **What's moving defaults to Yours for every account that follows something, the operator included.** Yours shows the followed stories with news and the Breaking items about a followed story. All is one tap away, and the choice is remembered in the browser.
- **Developing becomes "Stories · following first"** for everyone, with Follow on every row, as before.
- **No settings to read** (the password-only sign-in, or a failed read): every panel shows, and Morning shows to the admin only.
- **A dashboard with no Morning** (what other accounts get once NEWS-446 keeps Morning out of their reads) draws Home as usual.

**As built (NEWS-459):** the Settings link ships with the Settings page (NEWS-460), and the Admin link with the admin area (NEWS-463), so live never shows a link to a page that is not there yet. Breaking about a branch counts as Yours only when that branch is followed (not its hub).

**Why:** Phil wants everything on the app aligned on one page before adding more to it. HomeCompare had drawn his Home and a tester's as one page with two panel settings, so keeping a second, operator-only Home would only be a second thing to maintain.

**What it rules out:** a separate operator Home or operator-only layout code; Morning for any account but the operator's; All as the operator's default while he follows stories.
