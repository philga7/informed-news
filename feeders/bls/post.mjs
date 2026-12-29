#!/usr/bin/env node
// Post BLS's 12-month inflation to a story: `node feeders/bls/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { blsSpec } from './figure.mjs';

process.exitCode = await runFeeder(blsSpec);
