#!/usr/bin/env node
// Post today's Market card: `node feeders/market/post.mjs [--dry-run] [--any-time]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { marketSpec } from './card.mjs';

process.exitCode = await runFeeder(marketSpec);
