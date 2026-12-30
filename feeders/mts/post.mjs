#!/usr/bin/env node
// Post Monitor the Situation's bigger events as Breaking items: `node feeders/mts/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { mtsSpec } from './events.mjs';

process.exitCode = await runFeeder(mtsSpec);
