#!/usr/bin/env node
// Post world events as Breaking items: `node feeders/world/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { worldSpec } from './events.mjs';

process.exitCode = await runFeeder(worldSpec);
