#!/usr/bin/env node
// Post today's Weather card: `node feeders/weather/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { weatherSpec } from './card.mjs';

process.exitCode = await runFeeder(weatherSpec);
