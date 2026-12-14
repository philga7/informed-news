#!/usr/bin/env node
// Post new CFP roundup items: `node feeders/cfp/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { cfpSpec } from './feed.mjs';

process.exitCode = await runFeeder(cfpSpec);
