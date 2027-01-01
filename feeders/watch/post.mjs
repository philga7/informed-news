#!/usr/bin/env node
// List the story checks the news would move up, and move none: `node feeders/watch/post.mjs [--dry-run]`.
// `--list [days]` prints the list kept so far. See docs/feeders/watch.md.
import { runFeeder } from '../lib/run.mjs';
import { printList } from './list.mjs';
import { watchSpec } from './watch.mjs';

process.exitCode = process.argv.includes('--list') ? await printList() : await runFeeder(watchSpec);
