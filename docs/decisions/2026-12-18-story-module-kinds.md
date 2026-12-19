# Story module kinds in the ingest contract (NEWS-454)

**Decision:** Phil, Dec 18, 2026, about 4:27 PM ET (all recommendations). A story panel keeps `{ id, kind, title, payload, sort }`. Five new kinds get a checked payload: `fronts`, `claims`, `figures`, `actors` and `watch`. A panel may also carry `lead: true`. The change is additive and needs no schema change.

- **Limits.** At most 30 rows per kind (`watch`: at most 20 items), every text field at most 500 characters, the payload at most 32 KB. Over a limit is 422 `invalid`, naming the field.
- **`fronts`.** The branch id is optional. When given, it must be an unremoved branch of this story (422 otherwise). The site shows the branch's title unless a `label` is sent.
- **`claims`.** `label` is one of the eight labels, by their NEWS-269 values. `entryId`, when given, must be an unremoved entry of this story (422 otherwise).
- **`lead`.** At most one `lead: true` panel in a post (two is 422). The site draws the lead panel first. A post that names a new lead clears the old stored lead, even when that panel is left out of the post (Phil, Dec 19). Only the flag this change writes (`lead: true`) is cleared; another `lead` value in a panel stored before this change is left alone.
- **Old posts.** Unknown kinds and posts without these fields behave as today. Nothing already stored is re-checked.

**Why:** The d+ boards (SDPHub, SDPElection, SDPModules) draw story modules that Story Desk's brief can fill only if the contract checks them. A checked shape stops a post the site could not draw, and the limits keep a module to what fits a rail.

**What it rules out:** A schema change for panels (`lead` is kept as `lead: true` inside the stored payload and read back as the panel's own `lead`). Re-checking stored panels. A second lead module. Drawing the modules (NEWS-456) and the Story Desk brief (NEWS-441) are other tickets.
