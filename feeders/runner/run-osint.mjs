#!/usr/bin/env node
// Post today's OSINT card: `node feeders/runner/run-osint.mjs [--dry-run] [--any-time]`. See docs/RUNBOOK.md, Feeders.
import { runOsint } from './osint.mjs';

process.exitCode = await runOsint();
