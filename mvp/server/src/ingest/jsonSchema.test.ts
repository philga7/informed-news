import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import express from 'express';
import type { Pool } from 'pg';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { INGEST_KINDS } from '../store/postgres/ingestStore.js';
import { ARTIFACT_TYPES } from '../store/postgres/vocabulary.js';
import { SHAPED_PANEL_KINDS } from '../store/postgres/jsonShapes.js';
import { createCategory } from '../store/postgres/storyDetailStore.js';
import { createUser } from '../store/postgres/userStore.js';
import { ENTRY_LABELS, MORNING_KINDS } from '../store/postgres/vocabulary.js';
import { ensureTestAgent, scratchSchemaPool, TEST_AGENT_TOKEN } from '../testing/dashboardTestDb.js';
import { createIngestRouter } from './ingestRoutes.js';
import { renderIngestSchema } from './jsonSchema.js';

/**
 * NEWS-266: docs/ingest.schema.json against the server's own checks. One table of samples is
 * posted to the real ingest route (parser, store and database) and validated against the
 * published file. The schema never refuses what the server accepts.
 */

const root = new URL('../../../../', import.meta.url);
const published = readFileSync(new URL('docs/ingest.schema.json', root), 'utf8');
const contract = readFileSync(new URL('docs/INGEST.md', root), 'utf8');

let pool: Pool;
let drop: () => Promise<void>;
let base: string;
let close: () => Promise<void>;
let validate: ValidateFunction;

const run = randomUUID().slice(0, 8);
let counter = 0;
const uid = (prefix = 'schema') => `${prefix}:${run}:${++counter}`;

const fixtures = { hub: '', branch: '', source: '', entry: '', artifact: '', category: '', user: '' };

type Json = Record<string, unknown>;

const story = (over: Json = {}): Json => ({ kind: 'story', id: uid(), role: 'hub', title: 'Hub', status: 'active', ...over });
const branch = (over: Json = {}): Json => story({ role: 'branch', hubId: fixtures.hub, ...over });
const entry = (over: Json = {}): Json => ({
  kind: 'entry', id: uid(), storyId: fixtures.hub, precision: 'time', occurredAt: '2026-01-15T10:00:00Z',
  headline: 'Talks resume', label: 'reported', ...over,
});
const dayEntry = (over: Json = {}): Json => entry({ precision: 'day', occurredAt: '2026-01-15', ...over });
const breaking = (over: Json = {}): Json => ({
  kind: 'breaking', id: uid(), occurredAt: '2026-01-15T10:00:00Z', headline: 'Ping', label: 'official', ...over,
});
const cfp = (over: Json = {}): Json => ({ kind: 'cfp_item', id: uid(), roundupAt: '2026-01-15T10:00:00Z', title: 'Call', ...over });
/** A day of its own for each note, so samples do not overwrite one another. */
const day = () => new Date(Date.UTC(2000, 0, 1) + ++counter * 86_400_000).toISOString().slice(0, 10);
const note = (over: Json = {}): Json => ({ kind: 'cfp_day_note', day: day(), ...over });
const artifact = (over: Json = {}): Json => ({
  kind: 'artifact', id: uid(), type: 'filing', title: 'Complaint', issuer: 'SDNY', url: `https://example.gov/${uid('doc')}`, ...over,
});
const morning = (card: string, over: Json = {}): Json => ({
  kind: 'morning', id: uid(), card, body: 'Card text', postedAt: '2026-01-15T10:00:00Z', ...over,
});

const panel = (kind: string, payload: unknown, over: Json = {}): Json => ({ id: uid(), kind, title: 'Panel', payload, ...over });
const withPanel = (kind: string, payload: unknown, over: Json = {}) => () => story({ panels: [panel(kind, payload, over)] });
const source = (over: Json = {}): Json => ({ id: uid(), outlet: 'Axios', ...over });
const date = (over: Json = {}): Json => ({ id: uid(), startsOn: '2026-01-15', label: 'Vote', ...over });

const seats = (over: Json = {}): Json => ({ segments: [{ name: 'A', value: 58 }], ...over });
const parties = (list: unknown, value = 3): Json => ({ segments: [{ name: 'A', value, parties: list }] });
const front = (over: Json = {}): Json => ({ front: 'North', summary: 'Quiet', ...over });
const claim = (over: Json = {}): Json => ({ claim: 'It happened', who: 'Ministry', date: '2026-01-15', label: 'official', ...over });
const figure = (over: Json = {}): Json => ({ row: 'Dead', value: '10-12', source: 'UN', asOf: '2026-01-15', ...over });
const quake = (over: Json = {}): Json => ({
  ids: ['us7000u7fl'], magnitude: 4.6, place: '117 km SSE of Kuh Sefid, Iran', at: '2026-12-20T14:37:03.001Z',
  url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000u7fl', reviewed: true, ...over,
});
const quakes = (rows: Json[], over: Json = {}): Json => ({ minMagnitude: 4.5, days: 30, total: rows.length, rows, ...over });
const actor = (over: Json = {}): Json => ({ group: 'Mediators', names: ['Qatar'], ...over });

/** Functions, since the fixture entry exists only once the tests run. */
const point = (over: Json = {}): Json => ({ text: 'Talks resumed.', entryIds: [fixtures.entry], ...over });
const brief = (over: Json = {}): Json => ({
  writtenAt: '2026-01-15T05:12:00-05:00', readEntryIds: [fixtures.entry], points: [point(), point(), point()], ...over,
});
const briefStory = (over: Json, panelOver: Json = {}): Json =>
  story({ id: fixtures.hub, title: 'Fixture hub', panels: [panel('brief', brief(over), panelOver)] });
/** The record of a story's last check (NEWS-523). */
const check = (over: Json = {}): Json => ({
  checkedAt: '2026-01-15T05:12:00-05:00', searches: 6, sites: ['reuters.com', 'news.bbc.co.uk'], entriesAdded: 1,
  line: { text: 'Talks resumed.', entryIds: [fixtures.entry] }, ...over,
});
const checkStory = (over: Json, panelOver: Json = {}): Json =>
  story({ id: fixtures.hub, title: 'Fixture hub', panels: [panel('check', check(over), panelOver)] });

const weather = (over: Json = {}, location: Json = {}): Json => ({
  unit: 'F', issuedAt: '2026-01-15T06:00:00-05:00', days: ['2026-01-15', '2026-01-16'],
  locations: [{ name: 'Dahlonega', days: [{ high: 57, low: 51 }, { high: 51, low: 40 }], ...location }],
  ...over,
});
const market = (over: Json = {}): Json => ({ quotes: [{ label: 'S&P', value: 7520.93, changePct: -0.38 }], ...over });
const section = (over: Json = {}): Json => ({ heading: 'Intel', body: 'Line one\nLine two', ...over });
const sections = (list: unknown = [section()]): Json => ({ sections: list });
const card = (name: string, data: unknown) => () => morning(name, { data });

const many = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_v, i) => make(i));
const x = (n: number) => 'x'.repeat(n);
/** One code point, two UTF-16 units. */
const astral = (n: number) => '\u{1F600}'.repeat(n);
/** A payload `levels` deep: itself level 1, and each list inside it one more. */
const nested = (levels: number) => ({ a: JSON.parse('['.repeat(levels - 1) + ']'.repeat(levels - 1)) as unknown });

/**
 * `ok`: the server stores it and the schema passes it. `no`: both refuse it.
 * `server`: server only, a rule the schema does not express (docs/INGEST.md lists them).
 */
type Verdict = 'ok' | 'no' | 'server';
type Sample = [verdict: Verdict, name: string, make: () => unknown];

const SAMPLES: Sample[] = [
  // Envelope and kind.
  ['no', 'not an object', () => []],
  ['no', 'no kind', () => ({ id: uid() })],
  ['no', 'unknown kind', () => ({ kind: 'note', id: uid() })],
  ['no', 'kind with spaces', () => ({ ...story(), kind: ' story' })],
  ['ok', 'batch of two', () => ({ items: [story(), breaking()] })],
  ['no', 'empty batch', () => ({ items: [] })],
  ['no', 'batch with null items', () => ({ items: null })],
  ['no', 'batch with another key', () => ({ items: [story()], extra: 1 })],
  ['no', 'batch of 101', () => ({ items: many(101, () => breaking()) })],
  ['no', 'batch holding a bad item', () => ({ items: [story(), breaking({ nope: 1 })] })],
  ['server', 'batch over 2,000 rows', () => ({ items: many(11, () => story({ sources: many(200, () => source()) })) })],

  // Story.
  ['ok', 'minimal story', () => story()],
  ['ok', 'every optional field null', () => story({
    hubId: null, nowSummary: null, nowUpdatedAt: null, cadence: null, lastCheckedAt: null, nextCheckAt: null,
    unchangedNote: null, earlierSummary: null, sourcesNote: null, threadUrl: null, ownerUserId: null,
    sources: null, tags: null, categoryIds: null, dates: null, panels: null, links: null,
  })],
  ['ok', 'full story', () => story({
    nowSummary: 'Now', nowUpdatedAt: '2026-01-15 18:45:00.5-0500', cadence: 'daily',
    lastCheckedAt: ' 2026-01-15t23:45z ', nextCheckAt: '2026-01-16T09:00+05:30', unchangedNote: '', earlierSummary: ' ',
    sourcesNote: 'n', threadUrl: 't', ownerUserId: fixtures.user,
    sources: [source({ title: 't', url: 'u', publishedOn: ' 2026-01-15 ', via: 'v', groupLabel: 'g', note: 'n' })],
    tags: [{ slug: ' cease-fire ', name: '#c' }], categoryIds: [fixtures.category],
    dates: [date({ endsOn: '2026-01-16' })], links: [{ toStoryId: fixtures.hub, note: 'Same' }],
  })],
  ['ok', 'branch', () => branch()],
  ['ok', 'branch with a blank owner', () => branch({ ownerUserId: '  ' })],
  ['no', 'private branch', () => branch({ ownerUserId: fixtures.user })],
  ['no', 'branch without a hub', () => story({ role: 'branch' })],
  ['no', 'branch with a blank hub', () => branch({ hubId: '  ' })],
  ['no', 'hub with a hub', () => story({ hubId: fixtures.hub })],
  ['no', 'hub with a blank hubId', () => story({ hubId: '' })],
  ['no', 'unknown field', () => story({ titel: 'x' })],
  ['no', 'bad id', () => story({ id: 'a b' })],
  ['no', 'id of 201', () => story({ id: x(201) })],
  ['no', 'id with a space after', () => story({ id: `${uid()} ` })],
  ['no', 'numeric id', () => story({ id: 7 })],
  ['no', 'no title', () => story({ title: undefined })],
  ['no', 'null title', () => story({ title: null })],
  ['no', 'blank title', () => story({ title: ' \u00a0\n' })],
  ['no', 'bad role', () => story({ role: 'Hub' })],
  ['no', 'bad status', () => story({ status: 'done' })],
  ['ok', 'closed story', () => story({ status: 'closed', nowSummary: 'Ended' })],
  ['no', 'closed without a summary', () => story({ status: 'closed' })],
  ['no', 'closed with a blank summary', () => story({ status: 'closed', nowSummary: ' ' })],
  ['no', 'closed with a next check', () => story({ status: 'closed', nowSummary: 'Ended', nextCheckAt: '2026-01-16T09:00Z' })],
  ['no', 'time without a zone', () => story({ nextCheckAt: '2026-01-16T09:00:00' })],
  ['no', 'blank time', () => story({ lastCheckedAt: '' })],
  ['server', 'day that does not exist', () => story({ nextCheckAt: '2026-02-30T09:00Z' })],
  ['server', 'hour 25', () => story({ nextCheckAt: '2026-02-01T25:00Z' })],
  ['server', 'offset of 19 hours', () => story({ nextCheckAt: '2026-02-01T09:00+19:00' })],
  ['no', 'number for text', () => story({ cadence: 2 })],
  ['server', 'unknown owner', () => story({ ownerUserId: 'nobody' })],
  ['server', 'unknown hub', () => branch({ hubId: 'nowhere' })],
  ['server', 'NUL in a text field', () => story({ title: 'a\u0000b' })],
  ['no', 'sources not a list', () => story({ sources: {} })],
  ['no', '501 sources', () => story({ sources: many(501, () => source()) })],
  ['ok', '201 sources', () => story({ sources: many(201, () => source()) })],
  ['no', 'source with an unknown field', () => story({ sources: [source({ x: 1 })] })],
  ['no', 'source without an outlet', () => story({ sources: [source({ outlet: ' ' })] })],
  ['no', 'source with a bad id', () => story({ sources: [source({ id: '' })] })],
  ['no', 'source with a bad date', () => story({ sources: [source({ publishedOn: '1/2/2026' })] })],
  ['no', 'source with a blank date', () => story({ sources: [source({ publishedOn: '' })] })],
  ['server', 'source listed twice', () => { const s = source(); return story({ sources: [s, { ...s, outlet: 'AP' }] }); }],
  ['no', 'tag with a bad slug', () => story({ tags: [{ slug: 'Cease Fire', name: 'c' }] })],
  ['no', 'tag without a name', () => story({ tags: [{ slug: 'a', name: '' }] })],
  ['no', 'tag with an unknown field', () => story({ tags: [{ slug: 'a', name: 'a', x: 1 }] })],
  ['server', 'tag listed twice', () => story({ tags: [{ slug: 'a', name: 'a' }, { slug: ' a', name: 'b' }] })],
  ['ok', 'tag slug of 200 with space around it', () => story({ tags: [{ slug: `  ${x(200)} `, name: 'c' }] })],
  ['no', 'tag slug of 201', () => story({ tags: [{ slug: x(201), name: 'c' }] })],
  ['no', 'entry tag slug of 201', () => entry({ tags: [{ slug: x(201), name: 'c' }] })],
  ['no', 'blank category', () => story({ categoryIds: [' '] })],
  ['no', 'category listed twice', () => story({ categoryIds: [fixtures.category, fixtures.category] })],
  ['server', 'unknown category', () => story({ categoryIds: ['nope'] })],
  ['no', 'date without a start', () => story({ dates: [{ id: uid(), label: 'l' }] })],
  ['no', 'date without a label', () => story({ dates: [date({ label: ' ' })] })],
  ['server', 'date ending before it starts', () => story({ dates: [date({ endsOn: '2026-01-14' })] })],
  ['no', 'link without a note', () => story({ links: [{ toStoryId: fixtures.hub }] })],
  ['server', 'link to itself', () => { const id = uid(); return story({ id, links: [{ toStoryId: id, note: 'n' }] }); }],
  ['server', 'link to nowhere', () => story({ links: [{ toStoryId: 'nowhere', note: 'n' }] })],
  ['no', '201 links', () => story({ links: many(201, () => ({ toStoryId: fixtures.hub, note: 'n' })) })],

  // Ids that point at another row are at most 200 characters once trimmed (NEWS-505).
  ['server', 'hubId of 200', () => branch({ hubId: x(200) })],
  ['no', 'hubId of 201', () => branch({ hubId: x(201) })],
  ['server', 'ownerUserId of 200', () => story({ ownerUserId: x(200) })],
  ['no', 'ownerUserId of 201', () => story({ ownerUserId: x(201) })],
  ['server', 'toStoryId of 200', () => story({ links: [{ toStoryId: x(200), note: 'n' }] })],
  ['no', 'toStoryId of 201', () => story({ links: [{ toStoryId: x(201), note: 'n' }] })],
  ['ok', 'entry storyId with space around it', () => entry({ storyId: ` ${fixtures.hub}${' '.repeat(200)}` })],
  ['server', 'entry storyId of 200', () => entry({ storyId: x(200) })],
  ['no', 'entry storyId of 201', () => entry({ storyId: x(201) })],
  ['server', 'corrects of 200', () => entry({ corrects: x(200) })],
  ['no', 'corrects of 201', () => entry({ corrects: x(201) })],
  ['server', 'cited sourceId of 200', () => entry({ sources: [{ sourceId: x(200) }] })],
  ['no', 'cited sourceId of 201', () => entry({ sources: [{ sourceId: x(201) }] })],
  ['server', 'breaking storyId of 200', () => breaking({ storyId: x(200) })],
  ['no', 'breaking storyId of 201', () => breaking({ storyId: x(201) })],
  ['server', 'breaking entryId of 200', () => breaking({ storyId: fixtures.hub, entryId: x(200) })],
  ['no', 'breaking entryId of 201', () => breaking({ storyId: fixtures.hub, entryId: x(201) })],
  ['server', 'CFP storyId of 200', () => cfp({ storyId: x(200) })],
  ['no', 'CFP storyId of 201', () => cfp({ storyId: x(201) })],
  // A category id has no length limit: a stored category may be longer than other ids (NEWS-511).
  ['server', 'unknown category of 201', () => story({ categoryIds: [x(201)] })],

  // Panels.
  ['ok', 'panel of another kind', withPanel('map', { anything: [1, null, { at: true }] }, { sort: -3, lead: null })],
  ['ok', 'sort written as 1.0 and a lead', withPanel('map', {}, { sort: 1.0, lead: true })],
  ['no', 'sort of 1.5', withPanel('map', {}, { sort: 1.5 })],
  ['no', 'sort past the column', withPanel('map', {}, { sort: 2147483648 })],
  ['no', 'sort as text', withPanel('map', {}, { sort: '1' })],
  ['no', 'lead as text', withPanel('map', {}, { lead: 'yes' })],
  ['no', 'two leads', () => story({ panels: [panel('a', {}, { lead: true }), panel('b', {}, { lead: true })] })],
  ['no', 'lead inside the payload', withPanel('map', { lead: false })],
  ['no', 'payload missing', withPanel('map', undefined)],
  ['no', 'payload a list', withPanel('map', [])],
  ['no', 'blank panel kind', withPanel(' ', {})],
  ['no', 'panel without a title', withPanel('map', {}, { title: '' })],
  ['no', 'panel with an unknown field', withPanel('map', {}, { x: 1 })],
  ['server', 'payload over 32 KB', withPanel('map', { big: x(33_000) })],
  ['ok', 'payload of 100 levels', withPanel('map', nested(100))],
  ['server', 'payload of 101 levels', withPanel('map', nested(101))],
  ['server', 'unpaired surrogate in a payload', withPanel('map', { a: '\ud800' })],

  ['ok', 'seats', withPanel('seats', seats({ threshold: 61, total: 120, note: 'n' }))],
  ['ok', 'seats with parties and nulls', withPanel('seats', {
    segments: [{ name: 'A', value: 3, parties: [{ name: 'P', value: 2 }, { name: 'Q', value: 1 }] }, { name: 'B', value: 0.5, parties: null }],
    threshold: null, total: null, note: null,
  })],
  ['no', 'seats by a kind with spaces', withPanel(' seats ', { rows: [] })],
  ['no', 'seats with an unknown field', withPanel('seats', seats({ x: 1 }))],
  ['no', 'seats with no segments', withPanel('seats', { segments: [] })],
  ['no', '21 segments', withPanel('seats', { segments: many(21, () => ({ name: 'A', value: 1 })) })],
  ['no', 'negative seats', withPanel('seats', { segments: [{ name: 'A', value: -1 }] })],
  ['no', 'segment with an unknown field', withPanel('seats', { segments: [{ name: 'A', value: 1, x: 1 }] })],
  ['no', 'segment name of 501', withPanel('seats', { segments: [{ name: x(501), value: 1 }] })],
  ['no', 'negative threshold', withPanel('seats', seats({ threshold: -1 }))],
  ['no', 'blank seats note', withPanel('seats', seats({ note: ' ' }))],
  ['no', 'no parties in the list', withPanel('seats', parties([]))],
  ['no', 'fraction of a party seat', withPanel('seats', parties([{ name: 'P', value: 1.5 }, { name: 'Q', value: 1.5 }]))],
  ['no', 'party name of 81', withPanel('seats', parties([{ name: x(81), value: 3 }]))],
  ['server', 'party name of 41 astral characters', withPanel('seats', parties([{ name: astral(41), value: 3 }]))],
  ['server', 'parties that do not add up', withPanel('seats', parties([{ name: 'P', value: 2 }]))],
  ['server', 'party repeated in a bloc', withPanel('seats', parties([{ name: 'P', value: 2 }, { name: ' p ', value: 1 }]))],
  ['server', 'total under the sum', withPanel('seats', seats({ total: 57 }))],
  ['server', 'total under the threshold', withPanel('seats', seats({ threshold: 70, total: 60 }))],

  ['ok', 'fronts', () => story({ id: fixtures.hub, title: 'Fixture hub', panels: [panel('fronts', { rows: [front({ branchId: fixtures.branch, label: null })] })] })],
  ['no', 'fronts with no rows', withPanel('fronts', { rows: [] })],
  ['no', '31 fronts rows', withPanel('fronts', { rows: many(31, () => front()) })],
  ['no', 'fronts row with an unknown field', withPanel('fronts', { rows: [front({ x: 1 })] })],
  ['no', 'fronts row without a summary', withPanel('fronts', { rows: [{ front: 'f' }] })],
  ['no', 'fronts with items', withPanel('fronts', { rows: [front()], items: [] })],
  ['server', 'branch that is not one', withPanel('fronts', { rows: [front({ branchId: 'nowhere' })] })],
  ['ok', 'claims', () => story({ id: fixtures.hub, title: 'Fixture hub', panels: [panel('claims', { rows: ENTRY_LABELS.map((label) => claim({ label, date: ' 2026-01-15 ', entryId: fixtures.entry })) })] })],
  ['no', 'claim with a bad label', withPanel('claims', { rows: [claim({ label: 'rumor' })] })],
  ['no', 'claim without a date', withPanel('claims', { rows: [claim({ date: undefined })] })],
  ['server', 'claim dated Feb 30', withPanel('claims', { rows: [claim({ date: '2026-02-30' })] })],
  ['server', 'entry that is not one', withPanel('claims', { rows: [claim({ entryId: 'nowhere' })] })],
  ['ok', 'quakes', withPanel('quakes', quakes([quake(), quake({ type: 'explosion', reviewed: false }), quake({ type: null })]))],
  ['ok', 'no quakes in the area', withPanel('quakes', quakes([]))],
  ['ok', '100 quakes of 152', withPanel('quakes', quakes(many(100, () => quake()), { total: 152 }))],
  ['no', '101 quakes', withPanel('quakes', quakes(many(101, () => quake())))],
  ['no', 'quakes with an unknown field', withPanel('quakes', quakes([], { x: 1 }))],
  ['no', 'quakes with no total', withPanel('quakes', quakes([], { total: undefined }))],
  ['no', 'quakes over part of a day', withPanel('quakes', quakes([], { days: 1.5 }))],
  ['no', 'part of a quake in the total', withPanel('quakes', quakes([], { total: 0.5 }))],
  ['server', 'fewer quakes in the total than rows', withPanel('quakes', quakes([quake()], { total: 0 }))],
  ['no', 'quake with an unknown field', withPanel('quakes', quakes([quake({ depth: 10 })]))],
  ['no', 'quake with no ids', withPanel('quakes', quakes([quake({ ids: [] })]))],
  ['no', 'quake of magnitude 11', withPanel('quakes', quakes([quake({ magnitude: 11 })]))],
  ['no', 'quake with a day for its time', withPanel('quakes', quakes([quake({ at: '2026-12-20' })]))],
  ['no', 'quake link that is not http', withPanel('quakes', quakes([quake({ url: 'javascript:alert(1)' })]))],
  ['no', 'quake that does not say if it was reviewed', withPanel('quakes', quakes([quake({ reviewed: undefined })]))],

  ['ok', 'figures', withPanel('figures', { rows: [figure()] })],
  ['no', 'figure as a number', withPanel('figures', { rows: [figure({ value: 10 })] })],
  ['no', 'figure without a source', withPanel('figures', { rows: [figure({ source: undefined })] })],
  ['ok', 'figure with a link and a limit', withPanel('figures', { rows: [figure({ url: 'https://www.example.gov/report', staleAfterDays: 14 })] })],
  ['ok', 'figure with a null link and limit', withPanel('figures', { rows: [figure({ url: null, staleAfterDays: null })] })],
  ['ok', 'figure limits of 1 and 730 days', withPanel('figures', { rows: [figure({ staleAfterDays: 1 }), figure({ staleAfterDays: 730 })] })],
  ['ok', 'figure link of 500', withPanel('figures', { rows: [figure({ url: `http://${x(493)}` })] })],
  ['no', 'figure link of 501', withPanel('figures', { rows: [figure({ url: `http://${x(494)}` })] })],
  ['no', 'figure link that is not http', withPanel('figures', { rows: [figure({ url: 'javascript:alert(1)' })] })],
  ['no', 'blank figure link', withPanel('figures', { rows: [figure({ url: '' })] })],
  ['no', 'figure limit of 0 days', withPanel('figures', { rows: [figure({ staleAfterDays: 0 })] })],
  ['no', 'figure limit of 731 days', withPanel('figures', { rows: [figure({ staleAfterDays: 731 })] })],
  ['no', 'figure limit of part of a day', withPanel('figures', { rows: [figure({ staleAfterDays: 1.5 })] })],
  ['ok', 'figure with a note', withPanel('figures', { rows: [figure({ note: x(500) }), figure({ note: null })] })],
  ['no', 'figure note of 501', withPanel('figures', { rows: [figure({ note: x(501) })] })],
  ['no', 'blank figure note', withPanel('figures', { rows: [figure({ note: ' ' })] })],
  ['no', 'figure limit as text', withPanel('figures', { rows: [figure({ staleAfterDays: '14' })] })],
  ['ok', 'actors', withPanel('actors', { rows: [actor()] })],
  ['no', 'actor with no names', withPanel('actors', { rows: [actor({ names: [] })] })],
  ['no', '31 names', withPanel('actors', { rows: [actor({ names: many(31, () => 'n') })] })],
  ['no', 'blank name', withPanel('actors', { rows: [actor({ names: [' '] })] })],
  ['ok', 'watch', withPanel('watch', { items: ['one', 'two'] })],
  ['no', '21 watch items', withPanel('watch', { items: many(21, () => 'i') })],
  ['no', 'watch with rows', withPanel('watch', { rows: [] })],
  ['ok', 'brief', () => briefStory({})],
  ['no', 'brief of 2 points', () => briefStory({ points: many(2, () => point()) })],
  ['no', 'brief of 6 points', () => briefStory({ points: many(6, () => point()) })],
  ['no', 'brief point that cites nothing', () => briefStory({ points: many(3, () => point({ entryIds: [] })) })],
  ['no', 'brief point that repeats an entry', () => briefStory({ points: many(3, () => point({ entryIds: [fixtures.entry, fixtures.entry] })) })],
  ['no', 'brief point with a label', () => briefStory({ points: many(3, () => point({ label: 'official' })) })],
  ['no', 'brief point of 301', () => briefStory({ points: many(3, () => point({ text: x(301) })) })],
  ['no', 'brief with no time', () => briefStory({ writtenAt: undefined })],
  ['no', 'brief timed without a zone', () => briefStory({ writtenAt: '2026-01-15T05:00' })],
  ['no', 'brief from 51 entries', () => briefStory({ readEntryIds: many(51, (i) => `e${i}`) })],
  ['server', 'brief citing an entry it did not read', () => briefStory({ readEntryIds: ['other'] })],
  ['server', 'brief citing an entry that is not one', () => briefStory({ readEntryIds: ['nowhere'], points: many(3, () => point({ entryIds: ['nowhere'] })) })],
  ['server', 'brief as the lead panel', () => briefStory({}, { lead: true })],
  ['ok', 'check', () => checkStory({})],
  ['ok', 'check with no line, search or site', () => checkStory({ line: undefined, searches: 0, sites: [], entriesAdded: 0 })],
  ['ok', 'check line of 240', () => checkStory({ line: { text: x(240), entryIds: [fixtures.entry] } })],
  ['no', 'check line of 241', () => checkStory({ line: { text: x(241), entryIds: [fixtures.entry] } })],
  ['no', 'check line that cites nothing', () => checkStory({ line: { text: 'a', entryIds: [] } })],
  ['no', 'check line with a label', () => checkStory({ line: { text: 'a', entryIds: [fixtures.entry], label: 'official' } })],
  ['no', 'check line of null', () => checkStory({ line: null })],
  ['server', 'check line citing an entry that is not one', () => checkStory({ line: { text: 'a', entryIds: ['nowhere'] } })],
  ['no', 'check with no time', () => checkStory({ checkedAt: undefined })],
  ['no', 'check timed without a zone', () => checkStory({ checkedAt: '2026-01-15T05:00' })],
  ['no', 'check with half a search', () => checkStory({ searches: 1.5 })],
  ['no', 'check with 101 searches', () => checkStory({ searches: 101 })],
  ['no', 'check without its entry count', () => checkStory({ entriesAdded: undefined })],
  ['no', 'check site with a path', () => checkStory({ sites: ['reuters.com/iran'] })],
  ['no', 'check site as a link', () => checkStory({ sites: ['https://reuters.com'] })],
  ['no', 'check site with spaces', () => checkStory({ sites: ['private story name'] })],
  ['no', 'check site twice', () => checkStory({ sites: ['a.com', 'a.com'] })],
  ['no', 'check of 101 sites', () => checkStory({ sites: many(101, (i) => `s${i}.com`) })],
  ['no', 'check that records its search words', () => checkStory({ queries: ['iran'] })],
  ['server', 'check as the lead panel', () => checkStory({}, { lead: true })],

  // Entry.
  ['ok', 'minimal entry', () => entry()],
  ['ok', 'full entry', () => entry({
    occurredUntil: '2026-01-16T10:00Z', body: 'b', changes: ['c', x(280)], corrects: ' ',
    sources: [{ sourceId: fixtures.source }, { sourceId: fixtures.source, url: null, label: '' }, { url: 'u', label: 'l', sourceId: ' ' }],
    tags: [{ slug: 'talks', name: 'Talks' }],
  })],
  ['ok', 'day entry', () => dayEntry({ occurredUntil: ' 2026-01-16 ' })],
  ['no', 'day entry with a time', () => dayEntry({ occurredAt: '2026-01-15T10:00Z' })],
  ['no', 'timed entry with a day', () => entry({ occurredAt: '2026-01-15' })],
  ['no', 'mixed range', () => entry({ occurredUntil: '2026-01-16' })],
  ['no', 'bad precision', () => entry({ precision: 'week' })],
  ['no', 'no story', () => entry({ storyId: ' ' })],
  ['server', 'unknown story', () => entry({ storyId: 'nowhere' })],
  ['ok', 'headline of 200 with space around it', () => entry({ headline: `  ${x(200)}\n` })],
  ['ok', 'headline of one character', () => entry({ headline: 'a' })],
  ['ok', 'headline of 100 astral characters', () => entry({ headline: astral(100) })],
  ['no', 'headline of 201', () => entry({ headline: x(201) })],
  ['server', 'headline of 101 astral characters', () => entry({ headline: astral(101) })],
  ['no', 'blank headline', () => entry({ headline: ' ' })],
  ['no', 'bad label', () => entry({ label: 'rumor' })],
  ['no', '11 changes', () => entry({ changes: many(11, () => 'c') })],
  ['no', 'change of 281', () => entry({ changes: [x(281)] })],
  ['no', 'blank change', () => entry({ changes: [' '] })],
  ['no', 'null change', () => entry({ changes: [null] })],
  ['no', 'citation with no source and no label', () => entry({ sources: [{ url: 'u' }] })],
  ['no', 'citation with a blank url', () => entry({ sources: [{ url: ' ', label: 'l' }] })],
  ['no', 'citation with an unknown field', () => entry({ sources: [{ url: 'u', label: 'l', x: 1 }] })],
  ['server', 'unknown cited source', () => entry({ sources: [{ sourceId: 'nowhere' }] })],
  ['no', '21 tags', () => entry({ tags: many(21, (i) => ({ slug: `t${i}`, name: 't' })) })],
  ['server', 'until before at', () => entry({ occurredUntil: '2026-01-14T10:00Z' })],
  ['server', 'entry in the future', () => entry({ occurredAt: '2999-01-01T00:00Z' })],
  ['server', 'correcting nothing', () => entry({ corrects: 'nowhere' })],

  // Breaking.
  ['ok', 'minimal breaking', () => breaking()],
  ['ok', 'full breaking', () => breaking({ sourceName: 's', via: '', url: 'u', storyId: fixtures.hub, entryId: fixtures.entry })],
  ['ok', 'blank story and entry', () => breaking({ storyId: ' ', entryId: '' })],
  ['ok', 'breaking with a credit link, for the admin only', () => breaking({ via: 'v', viaUrl: 'u', adminOnly: true })],
  ['ok', 'blank credit link', () => breaking({ viaUrl: ' ', adminOnly: null })],
  ['no', 'credit link with no via', () => breaking({ viaUrl: 'u' })],
  ['no', 'credit link with a blank via', () => breaking({ viaUrl: 'u', via: ' ' })],
  ['no', 'adminOnly as text', () => breaking({ adminOnly: 'yes' })],
  ['no', 'entry without a story', () => breaking({ entryId: fixtures.entry })],
  ['no', 'entry with a blank story', () => breaking({ entryId: fixtures.entry, storyId: ' ' })],
  ['no', 'breaking without a time', () => breaking({ occurredAt: null })],
  ['no', 'breaking headline of 201', () => breaking({ headline: x(201) })],
  ['no', 'breaking with a body', () => breaking({ body: 'b' })],
  ['server', 'breaking in the future', () => breaking({ occurredAt: '2999-01-01T00:00Z' })],

  // CFP item and footer.
  ['ok', 'minimal CFP item', () => cfp()],
  ['ok', 'full CFP item', () => cfp({ url: 'u', topic: ' ', sourceName: 's', status: 'confirmed', storyId: fixtures.hub })],
  ['ok', 'CFP nulls', () => cfp({ url: null, status: null, storyId: null })],
  ['no', 'CFP with a blank url', () => cfp({ url: '' })],
  ['no', 'CFP with a blank status', () => cfp({ status: '' })],
  ['no', 'CFP without a title', () => cfp({ title: ' ' })],
  ['no', 'CFP with an unknown field', () => cfp({ x: 1 })],
  ['server', 'CFP about no story', () => cfp({ storyId: 'nowhere' })],
  ['ok', 'footer', () => note({ stillWorking: 's', dropped: null })],
  ['ok', 'footer with space round its day', () => note({ day: ` ${day()} ` })],
  ['no', 'footer without a day', () => note({ day: undefined })],
  ['no', 'footer with an id', () => note({ id: uid() })],
  ['no', 'footer with a bad day', () => note({ day: 'today' })],
  ['server', 'footer on Feb 30', () => note({ day: '2026-02-30' })],

  // Artifact, and attaching one (NEWS-515).
  ...ARTIFACT_TYPES.map((type): Sample => ['ok', `${type} artifact`, () => artifact({ type })]),
  ['ok', 'full artifact', () => artifact({ title: ' t ', url: ` http://example.gov/${uid('doc')} `, date: ' 2018-08-06 ', reference: ' EO 13846 ' })],
  ['ok', 'artifact nulls', () => artifact({ date: null, reference: null })],
  ['ok', 'artifact with a blank date and reference', () => artifact({ date: ' ', reference: '' })],
  ['ok', 'artifact text at its limits', () => artifact({ title: x(300), issuer: x(120), reference: ` ${x(120)} ` })],
  ['no', 'artifact without a link', () => artifact({ url: undefined })],
  ['no', 'artifact with a link that is not http', () => artifact({ url: 'ftp://example.gov/a' })],
  ['no', 'artifact link over 1,000', () => artifact({ url: `https://example.gov/${x(1000)}` })],
  ['server', 'artifact link no browser could read', () => artifact({ url: 'https://' })],
  ['server', 'artifact link that is already stored', () => ({ items: [artifact({ url: 'https://example.gov/twice' }), artifact({ url: 'https://example.gov/twice' })] })],
  ['no', 'artifact without an issuer', () => artifact({ issuer: ' ' })],
  ['no', 'artifact without a title', () => artifact({ title: undefined })],
  ['no', 'artifact title over 300', () => artifact({ title: x(301) })],
  ['no', 'artifact issuer over 120', () => artifact({ issuer: x(121) })],
  ['no', 'artifact reference over 120', () => artifact({ reference: x(121) })],
  ['no', 'press release artifact', () => artifact({ type: 'press_release' })],
  ['no', 'artifact with a bad date', () => artifact({ date: 'August 2018' })],
  ['no', 'artifact with a time', () => artifact({ date: '2018-08-06T00:00:00Z' })],
  ['server', 'artifact on Feb 30', () => artifact({ date: '2018-02-30' })],
  ['no', 'artifact naming a story', () => artifact({ storyId: fixtures.hub })],
  ['ok', 'story with an artifact', () => story({ artifactIds: [fixtures.artifact] })],
  ['ok', 'entry with an artifact', () => entry({ artifactIds: [` ${fixtures.artifact} `] })],
  ['ok', 'null artifactIds', () => ({ items: [story({ artifactIds: null }), entry({ artifactIds: null })] })],
  ['no', 'artifactIds as text', () => entry({ artifactIds: fixtures.artifact })],
  ['no', 'blank artifact id', () => entry({ artifactIds: [' '] })],
  ['no', 'the same artifact twice', () => entry({ artifactIds: [fixtures.artifact, fixtures.artifact] })],
  ['no', '21 artifacts on an entry', () => entry({ artifactIds: many(21, () => uid('artifact')) })],
  ['no', '201 artifacts on a story', () => story({ artifactIds: many(201, () => uid('artifact')) })],
  ['server', 'an artifact that is not stored', () => entry({ artifactIds: ['nowhere'] })],

  // Morning.
  ['ok', 'bluf', () => morning('bluf', { link: 'l' })],
  ['ok', 'bluf with null data', () => morning('bluf', { data: null, link: null })],
  ['ok', 'bluf with sections', card('bluf', sections())],
  ['no', 'bluf with empty data', card('bluf', {})],
  ['no', 'bluf with another key', card('bluf', { ...sections(), watch: 'w' })],
  ['no', 'bad card', () => morning('sports')],
  ['no', 'no body', () => morning('bluf', { body: ' ' })],
  ['no', 'blank link', () => morning('bluf', { link: '' })],
  ['no', 'data a list', card('osint', [])],
  ['no', 'morning with an unknown field', () => morning('bluf', { x: 1 })],
  ['server', 'data over 32 KB', card('bluf', sections(many(8, () => section({ body: '\u{1F600}'.repeat(750), sources: many(5, () => ({ label: astral(40), url: `https://${x(400)}` })) }))))],

  ['ok', 'weather', card('weather', weather())],
  ['ok', 'full weather', card('weather', weather({ unit: 'C', alertsAt: '2026-01-15T06:00Z', ...sections() }, {
    now: { temp: -3, conditions: null, rainChancePct: 100 }, note: 'n', alert: null,
  }))],
  ['ok', 'weather with nulls', card('weather', weather({ alertsAt: null }, { now: null, note: null }))],
  ['no', 'weather with no data keys', card('weather', {})],
  ['no', 'bad unit', card('weather', weather({ unit: 'K' }))],
  ['no', 'weather with an unknown field', card('weather', weather({ x: 1 }))],
  ['no', 'issuedAt without a zone', card('weather', weather({ issuedAt: '2026-01-15T06:00' }))],
  ['no', 'blank alertsAt', card('weather', weather({ alertsAt: '' }))],
  ['no', 'bad day', card('weather', weather({ days: ['Mon', 'Tue'] }))],
  ['no', '11 days', card('weather', weather({ days: many(11, () => '2026-01-15') }, { days: many(11, () => ({ high: 1, low: 0 })) }))],
  ['no', 'a day missing from a location', card('weather', weather({}, { days: [{ high: 1, low: 0 }] }))],
  ['no', 'a day too many in a location', card('weather', weather({}, { days: many(3, () => ({ high: 1, low: 0 })) }))],
  ['no', 'no locations', card('weather', weather({ locations: [] }))],
  ['no', '13 locations', card('weather', weather({ days: ['2026-01-15'], locations: many(13, () => ({ name: 'n', days: [{ high: 1, low: 0 }] })) }))],
  ['no', 'location with an unknown field', card('weather', weather({}, { x: 1 }))],
  ['no', 'now without a temp', card('weather', weather({}, { now: {} }))],
  ['no', 'rain over 100', card('weather', weather({}, { now: { temp: 1, rainChancePct: 101 } }))],
  ['no', 'high as text', card('weather', weather({}, { days: [{ high: '1', low: 0 }, { high: 1, low: 0 }] }))],
  ['server', 'low above high', card('weather', weather({}, { days: [{ high: 1, low: 2 }, { high: 1, low: 0 }] }))],

  ['ok', 'market', card('market', market({ notes: [], ...sections() }))],
  ['ok', 'market with nulls', card('market', market({ notes: null, quotes: [{ label: 'a', value: 1, changePct: null }] }))],
  ['no', 'no quotes', card('market', { quotes: [] })],
  ['no', '21 quotes', card('market', market({ quotes: many(21, () => ({ label: 'a', value: 1 })) }))],
  ['no', 'quote without a value', card('market', market({ quotes: [{ label: 'a' }] }))],
  ['no', '7 notes', card('market', market({ notes: many(7, () => 'n') }))],
  ['no', 'blank market note', card('market', market({ notes: [''] }))],
  ['no', 'market with a watch', card('market', market({ watch: 'w' }))],

  ['ok', 'osint', card('osint', { watch: 'w', ...sections() })],
  ['ok', 'empty osint data', card('osint', {})],
  ['ok', 'osint with a null watch', card('osint', { watch: null })],
  ['no', 'watch of 501', card('osint', { watch: x(501) })],
  ['no', 'null sections', card('osint', { sections: null })],
  ['no', 'no section in the list', card('osint', sections([]))],
  ['no', '9 sections', card('osint', sections(many(9, () => section())))],
  ['no', 'section with an unknown field', card('osint', sections([section({ x: 1 })]))],
  ['no', 'heading of 61', card('osint', sections([section({ heading: x(61) })]))],
  ['no', 'body of 1501', card('osint', sections([section({ body: x(1501) })]))],
  ['ok', 'two sources', card('osint', sections([section({ sources: [{ label: 'Reuters', url: 'https://example.com/a' }, { label: 'IRNA' }] })]))],
  ['no', 'null sources', card('osint', sections([section({ sources: null })]))],
  ['no', 'no source in the list', card('osint', sections([section({ sources: [] })]))],
  ['no', '6 sources', card('osint', sections([section({ sources: many(6, () => ({ label: 'l' })) })]))],
  ['no', 'label of 81', card('osint', sections([section({ sources: [{ label: x(81) }] })]))],
  ['no', 'null url', card('osint', sections([section({ sources: [{ label: 'l', url: null }] })]))],
  ['no', 'ftp url', card('osint', sections([section({ sources: [{ label: 'l', url: 'ftp://a' }] })]))],
  ['no', 'upper case scheme', card('osint', sections([section({ sources: [{ label: 'l', url: 'HTTPS://a' }] })]))],
  ['no', 'url of 501', card('osint', sections([section({ sources: [{ label: 'l', url: `https://${x(493)}` }] })]))],
];

before(async () => {
  // A Postgres schema of its own: the samples leave nothing in the tables other tests read.
  ({ pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL));
  await ensureDashboardSchema(pool);
  await ensureTestAgent(pool);
  const app = express().use('/api/ingest', createIngestRouter({ pool, ready: () => Promise.resolve() }, { warn: () => {} }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  validate = new Ajv2020({ strict: true, strictRequired: false, allowUnionTypes: true }).compile(JSON.parse(published) as Json);

  fixtures.category = (await createCategory(pool, { name: `Schema ${run}` })).id;
  fixtures.user = (await createUser(pool, { email: `${randomUUID()}@example.com`, passwordHash: 'hash', displayName: 'R' })).id;
  fixtures.hub = uid('hub');
  fixtures.branch = uid('branch');
  fixtures.source = uid('src');
  fixtures.entry = uid('entry');
  fixtures.artifact = uid('artifact');
  for (const item of [
    story({ id: fixtures.hub, title: 'Fixture hub', sources: [{ id: fixtures.source, outlet: 'Axios', url: 'https://example.com/a' }] }),
    branch({ id: fixtures.branch }),
    entry({ id: fixtures.entry }),
    artifact({ id: fixtures.artifact }),
  ]) {
    assert.equal(await accepted(item), true, `fixture ${String(item.id)}`);
  }
});

after(async () => {
  await close();
  await drop();
});

/** What the server does with a post: true when every item in it was stored. A fault fails the test. */
async function accepted(body: unknown): Promise<boolean> {
  const response = await fetch(`${base}/api/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = (await response.json()) as { results?: { status: number }[] };
  const statuses = answer.results?.map((result) => result.status) ?? [response.status];
  for (const status of statuses) assert.ok(status < 500, `server fault ${status}: ${JSON.stringify(answer)}`);
  return statuses.every((status) => status === 200 || status === 201);
}

/** The body as the server receives it: JSON has no undefined. */
const passes = (body: unknown): boolean => validate(JSON.parse(JSON.stringify(body)) as unknown);
const why = () => JSON.stringify(validate.errors?.slice(0, 4));

test('the server and docs/ingest.schema.json agree on every sample', async (t) => {
  for (const [verdict, name, make] of SAMPLES) {
    await t.test(`${verdict}: ${name}`, async () => {
      const body = make();
      const schema = passes(body);
      const errors = why();
      assert.equal(await accepted(body), verdict === 'ok', 'the server');
      assert.equal(schema, verdict !== 'no', `the schema ${errors}`);
    });
  }
});

test('the samples cover every kind, every shaped panel kind and every Morning card', () => {
  const good = SAMPLES.filter(([verdict]) => verdict === 'ok').map(([, , make]) => make() as Json);
  const posted = good.flatMap((body) => (Array.isArray(body.items) ? (body.items as Json[]) : [body]));
  const kinds = new Set(posted.map((item) => item.kind));
  const panels = new Set(posted.flatMap((item) => ((item.panels ?? []) as Json[]).map((p) => p.kind)));
  const cards = new Set(posted.filter((item) => item.data).map((item) => item.card));
  assert.deepEqual(INGEST_KINDS.filter((kind) => !kinds.has(kind)), []);
  assert.deepEqual(SHAPED_PANEL_KINDS.filter((kind) => !panels.has(kind)), []);
  assert.deepEqual(MORNING_KINDS.filter((kind) => !cards.has(kind)), []);
});

test('docs/ingest.schema.json is up to date (npm run ingest:schema)', () => {
  assert.equal(published, renderIngestSchema());
});

/** A JSON example in docs/INGEST.md, which must be there. */
function example(pattern: RegExp): string {
  const found = pattern.exec(contract)?.[1];
  assert.ok(found, `docs/INGEST.md has no example matching ${String(pattern)}`);
  return found;
}

test('the sample items in docs/INGEST.md pass the schema and the server', async () => {
  // The ids are renamed for this run; everything else is as written.
  const curl = example(/-d '(\{"items":\[[\s\S]*?\]\})'/);
  const batch = JSON.parse(curl.replaceAll('grok:', `grok-${run}:`)) as { items: Json[] };
  assert.equal(batch.items.length, 2);
  const inline = (pattern: RegExp) => JSON.parse(example(pattern)) as Json;
  const bodies: [string, unknown][] = [
    ['the curl batch', batch],
    ['weather data', morning('weather', { data: inline(/\*\*Weather\*\* `data`[^\n]*\n\n```json\n([\s\S]*?)\n```/) })],
    ['market data', morning('market', { data: inline(/\*\*Market\*\* `data`: `(\{.*?\})`\./) })],
    ['OSINT data', morning('osint', { data: inline(/\*\*OSINT\*\* `data`: `(\{.*?\})`/) })],
    ['sections', morning('osint', { data: JSON.parse(`{${example(/```json\n("sections": [\s\S]*?)\n```/)}}`) as Json })],
    ['seats', story({ panels: [panel('seats', inline(/- `seats`: `(\{.*?\})`/))] })],
    ['seats parties', story({ panels: [panel('seats', { segments: [inline(/may also carry `parties`: `(\{.*?\})`/)] })] })],
  ];
  for (const [name, body] of bodies) {
    assert.ok(passes(body), `${name}: ${why()}`);
    assert.equal(await accepted(body), true, name);
  }
});

test('an item with an unknown field fails the schema', () => {
  assert.equal(passes(story({ surprise: true })), false);
});
