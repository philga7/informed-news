#!/usr/bin/env node
// Write the stories' briefs: `node feeders/runner/run-brief.mjs [--dry-run [--story <id>]…] [--any-time]`. See docs/RUNBOOK.md, Feeders.
import { runBriefs } from './brief.mjs';

process.exitCode = await runBriefs();
