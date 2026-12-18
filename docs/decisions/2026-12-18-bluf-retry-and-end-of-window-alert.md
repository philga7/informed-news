# BLUF: one retry in the run, and a failure line only when the window ends unposted (NEWS-471)

**Decision:** Phil took every recommended grill answer on Fri Dec 18, 2026, after the 7:30 AM ET BLUF was 362 characters and sent a failure line although the 7:40 run posted a good one:

- **Retry once in the same run.** A reply the BLUF's checks refuse is asked for once more, told the measured result and the reason (for example "362 characters, at most 320"), without its earlier text. No hard-trim to the last full sentence: cutting can drop a fact or leave a clause hanging. If the retry is refused too, nothing is posted, as before.
- **The failure line for a refused reply comes only at the end of the window:** on a run that starts at 7:50 AM ET or later (the last scheduled tick; the window ends 7:59), or on a `--any-time` run. Earlier refused runs log the reason and exit 4 with no Telegram line. `alertedDay` still keeps it to one line a day.
- **A failed Claude call keeps its line on the first failure** (Claude down, refused, timed out), since those usually repeat on every tick. Only refused replies move to the end-of-window line.
- **Spend cap and deadline before the retry.** No retry once the daily spend cap is reached, or with less than about 1 minute of the run's 5-minute Claude deadline left; the reply then counts as refused.

**Unchanged:** `BLUF_MAX = 320`, the 3-sentence and link checks, the waiting and fallback rules, and one post a day.

**Why:** the fallback tries worked as designed on Dec 18, but Phil still got a failure line for a day that recovered ten minutes later. A retry inside the run fixes most over-length replies at once, and an alert only when no later run can try keeps the line meaning "nothing will be posted today".

**What it rules out:** trimming or rewriting a refused BLUF in code; sending Claude its refused text back; more than one retry in a run; a Telegram line from a refused reply before 7:50 AM ET (outside `--any-time`); moving Claude call failures to the end-of-window line.
