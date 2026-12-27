#!/usr/bin/env node
// Post EIA's weekly crude stocks to a story: `node feeders/eia/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { eiaSpec } from './figure.mjs';

process.exitCode = await runFeeder(eiaSpec);
