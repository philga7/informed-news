#!/usr/bin/env node
// Post today's BLUF card: `node feeders/runner/run-bluf.mjs [--dry-run] [--any-time]`. See docs/RUNBOOK.md, Feeders.
import { runBluf } from './bluf.mjs';

process.exitCode = await runBluf();
