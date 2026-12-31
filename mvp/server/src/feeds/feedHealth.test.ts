import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedReportRow } from '../store/postgres/feedReports.js';
import { feedHealth, lastRunDue } from './feedHealth.js';
import { feedRecords } from './sourceRecords.js';

const at = (iso: string): Date => new Date(iso);

test('lastRunDue finds the last scheduled run in UTC (NEWS-551)', () => {
  // Dec 30, 2026 is a Wednesday.
  for (const [cron, now, due] of [
    ['5 10 * * *', '2026-12-30T10:05:00Z', '2026-12-30T10:05:00Z'],
    ['5 10 * * *', '2026-12-30T10:04:59Z', '2026-12-29T10:05:00Z'],
    ['*/15 * * * *', '2026-12-30T10:44:10Z', '2026-12-30T10:30:00Z'],
    ['45 10,11 * * 1-5', '2026-12-30T11:50:00Z', '2026-12-30T11:45:00Z'],
    ['45 10,11 * * 1-5', '2026-12-28T10:00:00Z', '2026-12-25T11:45:00Z'],
    ['0 18 * * 1-5', '2026-12-27T23:00:00Z', '2026-12-25T18:00:00Z'],
  ] as const) {
    assert.equal(lastRunDue(cron, at(now))?.toISOString(), at(due).toISOString(), `${cron} at ${now}`);
  }
  for (const cron of ['0 18 1 * *', 'hourly', '0 18 * * MON', '0 18 * * 1 2']) {
    assert.throws(() => lastRunDue(cron, at('2026-12-30T00:00:00Z')), /not one this server reads/);
  }
});

test('every schedule in feeders/sources.json can be read', () => {
  const feeds = feedRecords();
  assert.deepEqual(feeds.map((feed) => feed.id), ['weather', 'market', 'cfp', 'eia', 'bls', 'world', 'places']);
  for (const feed of feeds) assert.ok(lastRunDue(feed.cron, at('2026-12-30T00:00:00Z')), feed.id);
});

const row = (feed: string, reportedAt: string, over: Partial<FeedReportRow> = {}): FeedReportRow => ({
  feed,
  reportedAt: at(reportedAt),
  failingSince: null,
  failureReason: null,
  lastGoodAt: at(reportedAt),
  rows: 5,
  atLeast: 4,
  coversTo: '2026-12-29',
  ...over,
});
const stateOf = (rows: FeedReportRow[], now: string, id: string) =>
  feedHealth(feedRecords(), rows, at(now)).find((feed) => feed.id === id)?.state;

test('a feed reads as stopped three hours after a run it missed, and not before', () => {
  const rows = [row('weather', '2026-12-29T10:05:20Z')];
  assert.equal(stateOf(rows, '2026-12-30T13:04:00Z', 'weather'), 'ok');
  assert.equal(stateOf(rows, '2026-12-30T13:05:00Z', 'weather'), 'stopped');
});

test('a weekday feed is not expected at the weekend', () => {
  const rows = [row('eia', '2026-12-25T18:00:10Z')];
  assert.equal(stateOf(rows, '2026-12-27T23:00:00Z', 'eia'), 'ok');
  assert.equal(stateOf(rows, '2026-12-28T20:59:00Z', 'eia'), 'ok');
  assert.equal(stateOf(rows, '2026-12-28T21:00:00Z', 'eia'), 'stopped');
});

test('a feed that was failing and then stopped reads as stopped', () => {
  const failing = { failingSince: at('2026-12-28T10:05:20Z'), failureReason: 'no answer' };
  const rows = [row('weather', '2026-12-29T10:05:20Z', failing)];
  assert.equal(stateOf(rows, '2026-12-29T12:00:00Z', 'weather'), 'failing');
  assert.equal(stateOf(rows, '2026-12-31T12:00:00Z', 'weather'), 'stopped');
});

test('a feed whose runs only skip reads as unread after five days, not over a holiday weekend', () => {
  // Market reads on Thursday, Friday is a holiday, and Monday's reading is due at 11:45 UTC.
  const skipped = (reportedAt: string) => [row('market', reportedAt, { lastGoodAt: at('2027-03-25T10:45:10Z') })];
  assert.equal(stateOf(skipped('2027-03-29T10:45:05Z'), '2027-03-29T11:00:00Z', 'market'), 'ok');
  assert.equal(stateOf(skipped('2027-03-30T11:45:05Z'), '2027-03-30T12:00:00Z', 'market'), 'unread');
});

test('problems come first, and a feed that never reported or never read its source is waiting', () => {
  const now = '2026-12-30T18:40:00Z';
  const never = { lastGoodAt: null, rows: null, atLeast: null, coversTo: null };
  const feeds = feedHealth(
    feedRecords(),
    [
      row('cfp', '2026-12-30T18:30:05Z'),
      row('weather', '2026-12-28T10:05:20Z'),
      row('bls', '2026-12-30T18:30:05Z', { failingSince: at('2026-12-30T18:30:05Z'), failureReason: 'BLS did not answer' }),
      row('market', '2026-12-30T11:45:05Z', never),
      row('gone', '2026-12-30T11:45:05Z'),
    ],
    at(now),
  );
  assert.deepEqual(
    feeds.map((feed) => [feed.id, feed.state]),
    [['bls', 'failing'], ['weather', 'stopped'], ['market', 'waiting'], ['eia', 'waiting'], ['world', 'waiting'], ['places', 'waiting'], ['cfp', 'ok']],
  );
  assert.equal(feeds[0]?.failureReason, 'BLS did not answer');
  assert.equal(feeds[0]?.sources[0]?.publisher, 'U.S. Bureau of Labor Statistics');
});
