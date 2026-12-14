#!/usr/bin/env node
// Check the Claude runner's due stories: `node feeders/runner/run-checks.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runChecks } from './checks.mjs';

process.exitCode = await runChecks();
