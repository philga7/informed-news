import { ARTIFACT_LIMITS } from '../store/postgres/artifactStore.js';
import { INGEST_KINDS } from '../store/postgres/ingestStore.js';
import {
  ACTOR_NAMES_MAX,
  BRIEF_CITES_MAX,
  BRIEF_POINTS,
  BRIEF_READ_MAX,
  BRIEF_TEXT_MAX,
  CHECK_CITES_MAX,
  CHECK_COUNT_MAX,
  CHECK_LINE_MAX,
  CHECK_SITES_MAX,
  DATA_FIELDS,
  FIGURE_STALE_DAYS_MAX,
  HOST_NAME,
  HTTP_URL,
  MARKET_NOTES_MAX,
  MODULE_ROWS_MAX,
  PARTIES_MAX,
  PARTY_NAME_MAX,
  QUOTES_MAX,
  RAIN_CHANCE_MAX,
  SECTIONS_MAX,
  SECTION_BODY_MAX,
  SECTION_HEADING_MAX,
  SECTION_SOURCES_MAX,
  SEGMENTS_MAX,
  QUAKE_DAYS_MAX,
  QUAKE_IDS_MAX,
  QUAKE_MAGNITUDE_MAX,
  QUAKE_ROWS_MAX,
  SHAPED_PANEL_KINDS,
  SOURCE_LABEL_MAX,
  SOURCE_URL_MAX,
  TEXT_MAX,
  WATCH_ITEMS_MAX,
  WEATHER_DAYS_MAX,
  WEATHER_LOCATIONS_MAX,
  WEATHER_UNITS,
} from '../store/postgres/jsonShapes.js';
import { CALENDAR_DATE, CALLER_ID, ID_MAX, ZONED_TIMESTAMP } from '../store/postgres/storeSupport.js';
import { TAG_SLUG, TAG_SLUG_MAX } from '../store/postgres/storyDetailStore.js';
import {
  ARTIFACT_TYPES,
  CFP_STATUSES,
  ENTRY_LABELS,
  ENTRY_PRECISIONS,
  MORNING_KINDS,
  STORY_ROLES,
  STORY_STATUSES,
} from '../store/postgres/vocabulary.js';
import { FIELDS, LIMITS, NESTED_MAX, STORY_SOURCES_MAX } from './parse.js';

/**
 * The JSON Schema (2020-12) of the ingest contract (NEWS-266), published as
 * docs/ingest.schema.json. Field lists, limits, fixed values and patterns come from the
 * constants the server checks with. It only describes: the server does not read it.
 *
 * It never refuses what the server accepts. So where JSON Schema cannot say a rule exactly,
 * it says less: the server's rule is listed in docs/INGEST.md. `format` is not used, because
 * a validator that asserts it would refuse forms the server takes. Text lengths are counted
 * here in code points and by the server in UTF-16 units, which are never fewer.
 */

type Schema = Record<string, unknown>;

/** The range of the `sort` column, a Postgres integer. */
const INTEGER_MIN = -2_147_483_648;
const INTEGER_MAX = 2_147_483_647;

/** A server pattern as JSON Schema takes it: a flag would be lost, so there is none. */
function source(pattern: RegExp): string {
  if (pattern.flags !== '') throw new Error(`a pattern with flags: ${String(pattern)}`);
  return pattern.source;
}

/** The inside of an anchored pattern. */
function body(pattern: RegExp): string {
  const anchored = source(pattern);
  if (!anchored.startsWith('^') || !anchored.endsWith('$')) throw new Error(`not anchored: ${String(pattern)}`);
  return anchored.slice(1, -1);
}

/** A pattern the server tests on trimmed text. `\s` is exactly what `trim` removes. */
const trimmed = (pattern: RegExp): string => `^\\s*${body(pattern)}\\s*$`;

/** Has something besides white space. */
const NOT_BLANK = '\\S';
const BLANK = '^\\s*$';

const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
const refOrNull = (name: string): Schema => ({ anyOf: [{ type: 'null' }, ref(name)] });

/** The same schema, also taking null. */
const nullable = (schema: Schema): Schema => ({
  ...schema,
  type: [schema.type, 'null'],
  ...(Array.isArray(schema.enum) ? { enum: [...schema.enum, null] } : {}),
});

const string: Schema = { type: 'string' };
/** Text the server trims and requires. */
const required: Schema = { type: 'string', pattern: NOT_BLANK };
/** Optional text: anything, blank included. */
const anyText: Schema = nullable(string);
/** Data and payload text: not blank, and up to `max` as sent. */
const text = (max: number = TEXT_MAX): Schema => ({ type: 'string', pattern: NOT_BLANK, maxLength: max });
const oneOf = (values: readonly string[]): Schema => ({ type: 'string', enum: [...values] });
const instant: Schema = { type: 'string', pattern: trimmed(ZONED_TIMESTAMP) };
const calendarDate: Schema = { type: 'string', pattern: trimmed(CALENDAR_DATE) };
const id: Schema = { type: 'string', pattern: source(CALLER_ID) };
/** Text that is not blank and at most `max` characters once trimmed. */
const atMostTrimmed = (max: number): string => `\\S(?:[\\s\\S]{0,${max - 2}}\\S)?`;
const headline: Schema = { type: 'string', pattern: `^\\s*${atMostTrimmed(LIMITS.headline)}\\s*$` };
/** An id of another row that the post must carry (NEWS-505). */
const pointer: Schema = { type: 'string', pattern: `^\\s*${atMostTrimmed(ID_MAX)}\\s*$` };
/** The same where blank means none. */
const optionalPointer: Schema = nullable({ type: 'string', pattern: `^\\s*(?:${atMostTrimmed(ID_MAX)}\\s*)?$` });

const list = (items: Schema, max: number, min = 0): Schema => ({
  type: 'array',
  ...(min > 0 ? { minItems: min } : {}),
  maxItems: max,
  items,
});

/** An object with these fields and no others. The type checks the list against the server's. */
function object<K extends string>(
  fields: readonly K[],
  properties: Record<NoInfer<K>, Schema>,
  requiredFields: readonly NoInfer<K>[],
  rest: Schema = {},
): Schema {
  return {
    type: 'object',
    additionalProperties: false,
    required: [...requiredFields],
    properties: Object.fromEntries(fields.map((field) => [field, properties[field]])),
    ...rest,
  };
}

/** When `field` matches `is`, apply `then`. */
const when = (field: string, is: Schema, then: Schema): Schema => ({
  if: { type: 'object', required: [field], properties: { [field]: is } },
  then: { type: 'object', ...then },
});

/**
 * At most TAG_SLUG_MAX once trimmed: `maxLength` would count the spaces around it. Two patterns,
 * since a lookahead does not compile in RE2 validators (Go, Rust).
 */
const tagSlug: Schema = {
  type: 'string',
  allOf: [{ pattern: trimmed(TAG_SLUG) }, { pattern: `^\\s*[a-z0-9-]{1,${TAG_SLUG_MAX}}\\s*$` }],
};

const tag = object(
  FIELDS.tag,
  { slug: tagSlug, name: required },
  ['slug', 'name'],
);

const storySource = object(
  FIELDS.storySource,
  {
    id,
    outlet: required,
    title: anyText,
    url: anyText,
    publishedOn: nullable(calendarDate),
    via: anyText,
    groupLabel: anyText,
    note: anyText,
  },
  ['id', 'outlet'],
);

const storyDate = object(
  FIELDS.date,
  { id, startsOn: calendarDate, endsOn: nullable(calendarDate), label: required },
  ['id', 'startsOn', 'label'],
);

const link = object(FIELDS.link, { toStoryId: pointer, note: required }, ['toStoryId', 'note']);

/** Ids of artifacts to attach, each once (NEWS-515). */
const artifactIds = (max: number): Schema => nullable({ ...list(pointer, max), uniqueItems: true });

const panel = object(
  FIELDS.panel,
  {
    id,
    kind: required,
    title: required,
    // `lead` sits beside the payload, so a payload key of that name is refused.
    payload: { type: 'object', not: { type: 'object', required: ['lead'] } },
    sort: { type: ['integer', 'null'], minimum: INTEGER_MIN, maximum: INTEGER_MAX },
    lead: { type: ['boolean', 'null'] },
  },
  ['id', 'kind', 'title', 'payload'],
  {
    allOf: SHAPED_PANEL_KINDS.map((kind) =>
      when('kind', { type: 'string', pattern: `^\\s*${kind}\\s*$` }, { properties: { payload: ref(`${kind}Payload`) } }),
    ),
  },
);

const story = object(
  FIELDS.story,
  {
    kind: { const: 'story' },
    id,
    role: oneOf(STORY_ROLES),
    hubId: optionalPointer,
    title: required,
    status: oneOf(STORY_STATUSES),
    nowSummary: anyText,
    nowUpdatedAt: nullable(instant),
    cadence: anyText,
    lastCheckedAt: nullable(instant),
    nextCheckAt: nullable(instant),
    unchangedNote: anyText,
    earlierSummary: anyText,
    sourcesNote: anyText,
    threadUrl: anyText,
    ownerUserId: optionalPointer,
    sources: nullable(list(storySource, STORY_SOURCES_MAX)),
    tags: nullable(list(tag, NESTED_MAX)),
    categoryIds: nullable({ ...list(required, NESTED_MAX), uniqueItems: true }),
    dates: nullable(list(storyDate, NESTED_MAX)),
    panels: nullable({
      ...list(panel, NESTED_MAX),
      // At most one lead panel in a post.
      contains: { type: 'object', required: ['lead'], properties: { lead: { const: true } } },
      minContains: 0,
      maxContains: 1,
    }),
    links: nullable(list(link, NESTED_MAX)),
    artifactIds: artifactIds(NESTED_MAX),
  },
  ['kind', 'id', 'role', 'title', 'status'],
  {
    allOf: [
      when('role', { const: 'hub' }, { properties: { hubId: { type: 'null' } } }),
      when('role', { const: 'branch' }, {
        required: ['hubId'],
        properties: { hubId: required, ownerUserId: { type: ['string', 'null'], pattern: BLANK } },
      }),
      when('status', { const: 'closed' }, {
        required: ['nowSummary'],
        properties: { nowSummary: required, nextCheckAt: { type: 'null' } },
      }),
    ],
  },
);

/** A citation names a story source, or brings its own URL and label. */
const entrySource = object(
  FIELDS.entrySource,
  { sourceId: optionalPointer, url: anyText, label: anyText },
  [],
  {
    anyOf: [
      { type: 'object', required: ['sourceId'], properties: { sourceId: required } },
      { type: 'object', required: ['url', 'label'], properties: { url: required, label: required } },
    ],
  },
);

/** `occurredAt` and `occurredUntil` take the form `precision` names. */
const entryTimes = (precision: (typeof ENTRY_PRECISIONS)[number], moment: Schema): Schema =>
  when('precision', { const: precision }, { properties: { occurredAt: moment, occurredUntil: nullable(moment) } });

const entry = object(
  FIELDS.entry,
  {
    kind: { const: 'entry' },
    id,
    storyId: pointer,
    occurredAt: string,
    occurredUntil: anyText,
    precision: oneOf(ENTRY_PRECISIONS),
    headline,
    label: oneOf(ENTRY_LABELS),
    body: anyText,
    changes: nullable(list(text(LIMITS.change), LIMITS.changes)),
    sources: nullable(list(entrySource, NESTED_MAX)),
    tags: nullable(list(tag, LIMITS.entryTags)),
    corrects: optionalPointer,
    artifactIds: artifactIds(LIMITS.entryArtifacts),
  },
  ['kind', 'id', 'storyId', 'occurredAt', 'precision', 'headline', 'label'],
  { allOf: [entryTimes('time', instant), entryTimes('day', calendarDate)] },
);

const breaking = object(
  FIELDS.breaking,
  {
    kind: { const: 'breaking' },
    id,
    occurredAt: instant,
    headline,
    label: oneOf(ENTRY_LABELS),
    sourceName: anyText,
    via: anyText,
    viaUrl: anyText,
    url: anyText,
    storyId: optionalPointer,
    entryId: optionalPointer,
    adminOnly: { type: ['boolean', 'null'] },
  },
  ['kind', 'id', 'occurredAt', 'headline', 'label'],
  { allOf: [when('viaUrl', required, { required: ['via'], properties: { via: required } }), when('entryId', required, { required: ['storyId'], properties: { storyId: required } })] },
);

const cfpItem = object(
  FIELDS.cfp_item,
  {
    kind: { const: 'cfp_item' },
    id,
    roundupAt: instant,
    title: required,
    url: nullable(required),
    topic: anyText,
    sourceName: anyText,
    status: nullable(oneOf(CFP_STATUSES)),
    storyId: optionalPointer,
  },
  ['kind', 'id', 'roundupAt', 'title'],
);

const cfpDayNote = object(
  FIELDS.cfp_day_note,
  { kind: { const: 'cfp_day_note' }, day: calendarDate, stillWorking: anyText, dropped: anyText },
  ['kind', 'day'],
);

const morning = object(
  FIELDS.morning,
  {
    kind: { const: 'morning' },
    id,
    card: oneOf(MORNING_KINDS),
    body: required,
    link: nullable(required),
    postedAt: instant,
    data: { type: ['object', 'null'] },
  },
  ['kind', 'id', 'card', 'body', 'postedAt'],
  {
    allOf: MORNING_KINDS.map((card) =>
      when('card', { const: card }, { properties: { data: refOrNull(`${card}Data`) } }),
    ),
  },
);

const trimmedUpTo = (max: number): Schema => ({ type: 'string', pattern: `^\\s*${atMostTrimmed(max)}\\s*$` });

const artifact = object(
  FIELDS.artifact,
  {
    kind: { const: 'artifact' },
    id,
    type: oneOf(ARTIFACT_TYPES),
    title: trimmedUpTo(ARTIFACT_LIMITS.title),
    issuer: trimmedUpTo(ARTIFACT_LIMITS.issuer),
    url: { type: 'string', allOf: [{ pattern: '^\\s*https?:\\/\\/' }, trimmedUpTo(ARTIFACT_LIMITS.url)] },
    date: nullable({ type: 'string', pattern: `^\\s*(?:${body(CALENDAR_DATE)}\\s*)?$` }),
    reference: nullable({ type: 'string', pattern: `^\\s*(?:${atMostTrimmed(ARTIFACT_LIMITS.reference)}\\s*)?$` }),
  },
  ['kind', 'id', 'type', 'title', 'issuer', 'url'],
);

const sourceUrl: Schema = { type: 'string', pattern: source(HTTP_URL), maxLength: SOURCE_URL_MAX };

const sectionSource = object(
  DATA_FIELDS.sectionSource,
  { label: text(SOURCE_LABEL_MAX), url: sourceUrl },
  ['label'],
);

const sections = list(
  object(
    DATA_FIELDS.section,
    {
      heading: text(SECTION_HEADING_MAX),
      body: text(SECTION_BODY_MAX),
      sources: list(sectionSource, SECTION_SOURCES_MAX, 1),
    },
    ['heading', 'body'],
  ),
  SECTIONS_MAX,
  1,
);

const highLow = object(DATA_FIELDS.highLow, { high: { type: 'number' }, low: { type: 'number' } }, ['high', 'low']);

const location = object(
  DATA_FIELDS.location,
  {
    name: text(),
    now: nullable(
      object(
        DATA_FIELDS.now,
        {
          temp: { type: 'number' },
          conditions: nullable(text()),
          rainChancePct: { type: ['number', 'null'], minimum: 0, maximum: RAIN_CHANCE_MAX },
        },
        ['temp'],
      ),
    ),
    days: list(highLow, WEATHER_DAYS_MAX, 1),
    note: nullable(text()),
    alert: nullable(text()),
  },
  ['name', 'days'],
);

const exactly = (count: number): Schema => ({ type: 'array', minItems: count, maxItems: count });

const weatherData = object(
  DATA_FIELDS.weather,
  {
    unit: oneOf(WEATHER_UNITS),
    issuedAt: { ...instant, maxLength: TEXT_MAX },
    alertsAt: nullable({ ...instant, maxLength: TEXT_MAX }),
    days: list({ ...calendarDate, maxLength: TEXT_MAX }, WEATHER_DAYS_MAX, 1),
    locations: list(location, WEATHER_LOCATIONS_MAX, 1),
    sections,
  },
  ['unit', 'issuedAt', 'days', 'locations'],
  {
    // Each location has one high and low for each day.
    allOf: Array.from({ length: WEATHER_DAYS_MAX }, (_value, i) =>
      when('days', exactly(i + 1), {
        properties: {
          locations: { type: 'array', items: { type: 'object', properties: { days: exactly(i + 1) } } },
        },
      }),
    ),
  },
);

const marketData = object(
  DATA_FIELDS.market,
  {
    quotes: list(
      object(
        DATA_FIELDS.quote,
        { label: text(), value: { type: 'number' }, changePct: { type: ['number', 'null'] } },
        ['label', 'value'],
      ),
      QUOTES_MAX,
      1,
    ),
    notes: nullable(list(text(), MARKET_NOTES_MAX)),
    sections,
  },
  ['quotes'],
);

const osintData = object(DATA_FIELDS.osint, { watch: nullable(text()), sections }, []);
const blufData = object(DATA_FIELDS.bluf, { sections }, ['sections']);

/** A number of seats: 0 or more. */
const count: Schema = { type: 'number', minimum: 0 };

const party = object(
  DATA_FIELDS.party,
  { name: text(PARTY_NAME_MAX), value: { type: 'integer', minimum: 0 } },
  ['name', 'value'],
);

const segment = object(
  DATA_FIELDS.segment,
  { name: text(), value: count, parties: nullable(list(party, PARTIES_MAX, 1)) },
  ['name', 'value'],
);

const seatsPayload = object(
  DATA_FIELDS.seats,
  {
    segments: list(segment, SEGMENTS_MAX, 1),
    threshold: nullable(count),
    total: nullable(count),
    note: nullable(text()),
  },
  ['segments'],
);

const rows = (row: Schema): Schema =>
  object(DATA_FIELDS.rows, { rows: list(row, MODULE_ROWS_MAX, 1) }, ['rows']);

const dataDate: Schema = { ...calendarDate, maxLength: TEXT_MAX };

const frontsPayload = rows(
  object(
    DATA_FIELDS.fronts,
    { front: text(), summary: text(), branchId: nullable(text()), label: nullable(text()) },
    ['front', 'summary'],
  ),
);

const claimsPayload = rows(
  object(
    DATA_FIELDS.claims,
    { claim: text(), who: text(), date: dataDate, label: oneOf(ENTRY_LABELS), entryId: nullable(text()) },
    ['claim', 'who', 'date', 'label'],
  ),
);

const figuresPayload = rows(
  object(
    DATA_FIELDS.figures,
    {
      row: text(),
      value: text(),
      source: text(),
      asOf: dataDate,
      url: nullable(sourceUrl),
      staleAfterDays: nullable({ type: 'integer', minimum: 1, maximum: FIGURE_STALE_DAYS_MAX }),
      note: nullable(text()),
    },
    ['row', 'value', 'source', 'asOf'],
  ),
);

const actorsPayload = rows(
  object(DATA_FIELDS.actors, { group: text(), names: list(text(), ACTOR_NAMES_MAX, 1) }, ['group', 'names']),
);

const watchPayload = object(DATA_FIELDS.watch, { items: list(text(), WATCH_ITEMS_MAX, 1) }, ['items']);

const uniqueTexts = (max: number): Schema => ({ ...list(text(), max, 1), uniqueItems: true });

const briefPayload = object(
  DATA_FIELDS.brief,
  {
    writtenAt: { ...instant, maxLength: TEXT_MAX },
    readEntryIds: uniqueTexts(BRIEF_READ_MAX),
    points: list(
      object(
        DATA_FIELDS.briefPoint,
        { text: text(BRIEF_TEXT_MAX), entryIds: uniqueTexts(BRIEF_CITES_MAX) },
        ['text', 'entryIds'],
      ),
      BRIEF_POINTS.max,
      BRIEF_POINTS.min,
    ),
  },
  ['writtenAt', 'readEntryIds', 'points'],
);

const quakesPayload = object(
  DATA_FIELDS.quakes,
  {
    minMagnitude: { type: 'number', minimum: 0, maximum: QUAKE_MAGNITUDE_MAX },
    days: { type: 'integer', minimum: 1, maximum: QUAKE_DAYS_MAX },
    total: { type: 'integer', minimum: 0 },
    rows: list(
      object(
        DATA_FIELDS.quake,
        {
          ids: list(text(), QUAKE_IDS_MAX, 1),
          magnitude: { type: 'number', minimum: 0, maximum: QUAKE_MAGNITUDE_MAX },
          place: text(),
          at: { ...instant, maxLength: TEXT_MAX },
          url: sourceUrl,
          reviewed: { type: 'boolean' },
          type: nullable(text()),
        },
        ['ids', 'magnitude', 'place', 'at', 'url', 'reviewed'],
      ),
      QUAKE_ROWS_MAX,
    ),
  },
  ['minMagnitude', 'days', 'total', 'rows'],
);

const checkPayload = object(
  DATA_FIELDS.check,
  {
    checkedAt: { ...instant, maxLength: TEXT_MAX },
    searches: { type: 'integer', minimum: 0, maximum: CHECK_COUNT_MAX },
    sites: { ...list({ type: 'string', pattern: source(HOST_NAME) }, CHECK_SITES_MAX), uniqueItems: true },
    entriesAdded: { type: 'integer', minimum: 0, maximum: CHECK_COUNT_MAX },
    line: object(
      DATA_FIELDS.checkLine,
      { text: text(CHECK_LINE_MAX), entryIds: uniqueTexts(CHECK_CITES_MAX) },
      ['text', 'entryIds'],
    ),
  },
  ['checkedAt', 'searches', 'sites', 'entriesAdded'],
);

/** One item of any kind: `kind` picks the schema that applies. */
const item: Schema = {
  type: 'object',
  required: ['kind'],
  properties: { kind: { type: 'string', enum: [...INGEST_KINDS] } },
  allOf: INGEST_KINDS.map((kind) => when('kind', { const: kind }, ref(kind))),
};

const batch: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: { items: list(ref('item'), LIMITS.batch, 1) },
};

const KIND_SCHEMAS: Record<(typeof INGEST_KINDS)[number], Schema> = {
  story,
  entry,
  breaking,
  cfp_item: cfpItem,
  cfp_day_note: cfpDayNote,
  morning,
  artifact,
};

export function buildIngestSchema(): Schema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Informed News ingest contract, version 1',
    description:
      'The body of POST /api/ingest: one item, or { "items": [ … ] }. Generated by npm run ingest:schema; ' +
      'do not edit. Passing is no guarantee: see docs/INGEST.md for the rules only the server checks.',
    type: 'object',
    // A body with `items` is a batch.
    if: { type: 'object', required: ['items'] },
    then: ref('batch'),
    else: ref('item'),
    $defs: {
      item,
      batch,
      ...KIND_SCHEMAS,
      seatsPayload,
      frontsPayload,
      claimsPayload,
      figuresPayload,
      actorsPayload,
      watchPayload,
      briefPayload,
      quakesPayload,
      checkPayload,
      blufData,
      weatherData,
      marketData,
      osintData,
    },
  };
}

export function renderIngestSchema(): string {
  return `${JSON.stringify(buildIngestSchema(), null, 2)}\n`;
}
