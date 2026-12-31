#!/usr/bin/env node
// Keep the Earthquakes card on the stories in areas.mjs: `node feeders/places/post.mjs [--dry-run]`. See docs/RUNBOOK.md, Feeders.
import { runFeeder } from '../lib/run.mjs';
import { placesSpec } from './quakes.mjs';

process.exitCode = await runFeeder(placesSpec);
