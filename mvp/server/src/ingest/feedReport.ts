import { z } from 'zod';
import type { FeedReport } from '../store/postgres/feedReports.js';
import { CALLER_ID } from '../store/postgres/storeSupport.js';

/** `POST /api/ingest/feed-report` (NEWS-551; docs/INGEST.md, Feed reports). */

const COUNT = z.number().int().min(0).max(1_000_000_000);
const READING = { rows: COUNT, atLeast: COUNT, coversTo: z.iso.date() };
const FEED = z.string().min(1).max(100);
/** The stories whose page holds the list after this run (NEWS-562). Only with a reading. */
const STORIES = z.array(z.string().regex(CALLER_ID)).max(100).optional();

const Body = z.discriminatedUnion('outcome', [
  z.strictObject({ feed: FEED, outcome: z.literal('worked'), ...READING, stories: STORIES }),
  z.strictObject({ feed: FEED, outcome: z.literal('skipped') }),
  // A run can read its source and still fail to post, so a failure may carry a reading.
  z.strictObject({
    feed: FEED,
    outcome: z.literal('failed'),
    reason: z.string().trim().min(1).max(500),
    rows: COUNT.optional(),
    atLeast: COUNT.optional(),
    coversTo: z.iso.date().optional(),
    stories: STORIES,
  }),
]);

export function parseFeedReport(body: unknown): { feed: string; report: FeedReport } | { error: string } {
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: `${issue?.path.join('.') || 'the report'}: ${issue?.message ?? 'invalid'}` };
  }
  const { feed, ...rest } = parsed.data;
  if (rest.outcome === 'skipped') return { feed, report: { outcome: 'skipped' } };
  if (rest.outcome === 'worked') {
    const { outcome, ...reading } = rest;
    return { feed, report: { outcome, reading } };
  }
  const { outcome, reason, rows, atLeast, coversTo, stories } = rest;
  if (rows === undefined && atLeast === undefined && coversTo === undefined) {
    if (stories !== undefined) return { error: 'stories goes only with a reading (rows, atLeast and coversTo)' };
    return { feed, report: { outcome, reason, reading: null } };
  }
  if (rows === undefined || atLeast === undefined || coversTo === undefined) {
    return { error: 'rows, atLeast and coversTo go together' };
  }
  return { feed, report: { outcome, reason, reading: { rows, atLeast, coversTo, ...(stories ? { stories } : {}) } } };
}
