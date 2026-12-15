# What's new fragments

One file per change, so pull requests never edit [WHATS_NEW.md](../WHATS_NEW.md) and never conflict there (NEWS-425).

- Name it `NEWS-<n>.md` (the ticket key).
- First line `date: YYYY-MM-DD` (the day it merges), a blank line, then the reader-facing text: what is true at merge for someone who reads the app. Plain words, no commit jargon, no deploy steps.
- A change with nothing for readers adds **no fragment**. Do not write "No user-visible change."
- A line in `WHATS_NEW.md` that is no longer true is corrected in the collect pull request, or in the change's own fragment text if it can say so.
- Do not edit `WHATS_NEW.md` in a feature pull request. After a batch ships, `npm run docs:collect` folds these files into it under their dates and deletes them. That collect pull request is the only one that edits `WHATS_NEW.md`.
