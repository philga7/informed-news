import { DashboardStoreError, asCalendarDate, asInstant, type JsonObject, type JsonValue } from './storeSupport.js';
import { ENTRY_LABELS, type MorningKind } from './vocabulary.js';

/**
 * Deep checks for the JSON the store keeps (NEWS-228): Morning `data` by kind,
 * and story panel `payload` by kind. The shapes follow the Round 2 mockup's
 * Morning cards and the proposal's Seats panel. The tables keep jsonb; these
 * checks are what stops a post the UI could not draw.
 */

/** Any panel kind without a shape of its own: an object up to this size and JSON_MAX_DEPTH. */
export const PANEL_PAYLOAD_MAX_BYTES = 32 * 1024;
/** Weather and Market data are small cards; anything larger is a mistake. */
export const MORNING_DATA_MAX_BYTES = 32 * 1024;
export const TEXT_MAX = 500;
/**
 * How deep a payload or Morning data may nest (NEWS-500). Each object or list is one level,
 * and the payload or data object itself is level 1.
 */
export const JSON_MAX_DEPTH = 100;

class Shape {
  constructor(private readonly where: string) {}

  fail(message: string): never {
    throw new DashboardStoreError(`${this.where}: ${message}`);
  }

  object(value: JsonValue | undefined, path: string): JsonObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      this.fail(`${path} must be an object`);
    }
    return value;
  }

  only(value: JsonObject, path: string, allowed: readonly string[]): void {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(`${path} has an unknown field ${key}`);
    }
  }

  array(value: JsonValue | undefined, path: string, min: number, max: number): JsonValue[] {
    if (!Array.isArray(value)) this.fail(`${path} must be a list`);
    if (value.length < min || value.length > max) {
      this.fail(`${path} must hold ${min} to ${max} items`);
    }
    return value;
  }

  text(value: JsonValue | undefined, path: string, max = TEXT_MAX): string {
    if (typeof value !== 'string' || value.trim() === '') this.fail(`${path} must be text`);
    if (value.length > max) this.fail(`${path} is longer than ${max} characters`);
    return value;
  }

  optionalText(value: JsonValue | undefined, path: string): void {
    if (value !== undefined && value !== null) this.text(value, path);
  }

  number(value: JsonValue | undefined, path: string, min = -Infinity, max = Infinity): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) this.fail(`${path} must be a number`);
    if (value < min || value > max) this.fail(`${path} must be between ${min} and ${max}`);
    return value;
  }

  optionalNumber(value: JsonValue | undefined, path: string, min = -Infinity, max = Infinity): void {
    if (value !== undefined && value !== null) this.number(value, path, min, max);
  }

  run<T>(label: string, check: () => T): T {
    try {
      return check();
    } catch (error) {
      if (error instanceof DashboardStoreError && !error.message.startsWith(this.where)) {
        this.fail(`${label} ${error.message.replace(/^\S+ /, '')}`);
      }
      throw error;
    }
  }
}

/**
 * Detail sections (NEWS-367): the same optional list on all four cards, drawn
 * on the card's detail page. Text is plain; a source links only when its url is
 * http(s), so anything else is refused here.
 */
export const SECTIONS_MAX = 8;
export const SECTION_HEADING_MAX = 60;
export const SECTION_BODY_MAX = 1500;
export const SECTION_SOURCES_MAX = 5;
export const SOURCE_LABEL_MAX = 80;
export const SOURCE_URL_MAX = 500;
/** A source links only to a web page. */
export const HTTP_URL = /^https?:\/\//;

export const SEGMENTS_MAX = 20;
export const WEATHER_DAYS_MAX = 10;
export const WEATHER_LOCATIONS_MAX = 12;
export const RAIN_CHANCE_MAX = 100;
export const QUOTES_MAX = 20;
export const MARKET_NOTES_MAX = 6;
export const WEATHER_UNITS = ['F', 'C'] as const;

/**
 * The fields each part of a Morning card's data or a panel's payload may carry. Anything else
 * is refused. The published JSON Schema (ingest/jsonSchema.ts, NEWS-266) is built from these lists.
 */
export const DATA_FIELDS = {
  section: ['heading', 'body', 'sources'],
  sectionSource: ['label', 'url'],
  weather: ['unit', 'issuedAt', 'alertsAt', 'days', 'locations', 'sections'],
  location: ['name', 'now', 'days', 'note', 'alert'],
  now: ['temp', 'conditions', 'rainChancePct'],
  highLow: ['high', 'low'],
  market: ['quotes', 'notes', 'sections'],
  quote: ['label', 'value', 'changePct'],
  osint: ['watch', 'sections'],
  bluf: ['sections'],
  seats: ['segments', 'threshold', 'total', 'note'],
  segment: ['name', 'value', 'parties'],
  party: ['name', 'value'],
  rows: ['rows'],
  fronts: ['front', 'summary', 'branchId', 'label'],
  claims: ['claim', 'who', 'date', 'label', 'entryId'],
  figures: ['row', 'value', 'source', 'asOf', 'url', 'staleAfterDays', 'note'],
  actors: ['group', 'names'],
  watch: ['items'],
  quakes: ['minMagnitude', 'days', 'total', 'rows'],
  quake: ['ids', 'magnitude', 'place', 'at', 'url', 'reviewed', 'type'],
  brief: ['writtenAt', 'readEntryIds', 'points'],
  briefPoint: ['text', 'entryIds'],
  check: ['checkedAt', 'searches', 'sites', 'entriesAdded', 'line'],
  checkLine: ['text', 'entryIds'],
} as const;

function checkSourceUrl(s: Shape, url: JsonValue, path: string): void {
  if (typeof url !== 'string' || !HTTP_URL.test(url)) s.fail(`${path} must start with http:// or https://`);
  if (url.length > SOURCE_URL_MAX) s.fail(`${path} is longer than ${SOURCE_URL_MAX} characters`);
}

function checkSections(s: Shape, value: JsonValue | undefined): void {
  const list = s.array(value, 'data.sections', 1, SECTIONS_MAX);
  list.forEach((raw, i) => {
    const path = `data.sections[${i}]`;
    const section = s.object(raw, path);
    s.only(section, path, DATA_FIELDS.section);
    s.text(section.heading, `${path}.heading`, SECTION_HEADING_MAX);
    s.text(section.body, `${path}.body`, SECTION_BODY_MAX);
    if (section.sources === undefined) return;
    const sources = s.array(section.sources, `${path}.sources`, 1, SECTION_SOURCES_MAX);
    sources.forEach((rawSource, j) => {
      const sourcePath = `${path}.sources[${j}]`;
      const source = s.object(rawSource, sourcePath);
      s.only(source, sourcePath, DATA_FIELDS.sectionSource);
      s.text(source.label, `${sourcePath}.label`, SOURCE_LABEL_MAX);
      if (source.url === undefined) return;
      checkSourceUrl(s, source.url, `${sourcePath}.url`);
    });
  });
}

function checkOptionalSections(s: Shape, data: JsonObject): void {
  if (data.sections !== undefined) checkSections(s, data.sections);
}

/**
 * Refuses a value nested past JSON_MAX_DEPTH. It runs before anything that recurses into the
 * value, `sizeOf` first, so it keeps its own stack instead of recursing.
 */
function refuseTooDeep(value: JsonObject, label: string): void {
  const open: Array<[JsonValue, number]> = [[value, 1]];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [item, level] = next;
    if (item === null || typeof item !== 'object') continue;
    if (level > JSON_MAX_DEPTH) {
      throw new DashboardStoreError(`${label} is nested more than ${JSON_MAX_DEPTH} levels deep`);
    }
    for (const child of Object.values(item)) open.push([child, level + 1]);
  }
}

function sizeOf(value: JsonObject): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/**
 * Weather: the grid on the mockup's Weather card. `days` are the column dates
 * (the card shows their weekday); each location has a high and low per day,
 * an optional "now" line, an optional note (such as an NWS frost line) and an
 * optional alert (such as a Freeze Watch).
 */
function checkWeather(data: JsonObject): void {
  const s = new Shape('weather data');
  s.only(data, 'data', DATA_FIELDS.weather);
  if (!(WEATHER_UNITS as readonly unknown[]).includes(data.unit)) s.fail('data.unit must be F or C');
  s.run('data.issuedAt', () => asInstant(s.text(data.issuedAt, 'data.issuedAt'), 'issuedAt'));
  if (data.alertsAt !== undefined && data.alertsAt !== null) {
    s.run('data.alertsAt', () => asInstant(s.text(data.alertsAt, 'data.alertsAt'), 'alertsAt'));
  }
  const days = s.array(data.days, 'data.days', 1, WEATHER_DAYS_MAX);
  days.forEach((day, i) =>
    s.run(`data.days[${i}]`, () => asCalendarDate(s.text(day, `data.days[${i}]`), 'day')),
  );
  const locations = s.array(data.locations, 'data.locations', 1, WEATHER_LOCATIONS_MAX);
  locations.forEach((raw, i) => {
    const path = `data.locations[${i}]`;
    const location = s.object(raw, path);
    s.only(location, path, DATA_FIELDS.location);
    s.text(location.name, `${path}.name`);
    if (location.now !== undefined && location.now !== null) {
      const now = s.object(location.now, `${path}.now`);
      s.only(now, `${path}.now`, DATA_FIELDS.now);
      s.number(now.temp, `${path}.now.temp`);
      s.optionalText(now.conditions, `${path}.now.conditions`);
      s.optionalNumber(now.rainChancePct, `${path}.now.rainChancePct`, 0, RAIN_CHANCE_MAX);
    }
    const perDay = s.array(location.days, `${path}.days`, days.length, days.length);
    perDay.forEach((cell, d) => {
      const cellPath = `${path}.days[${d}]`;
      const values = s.object(cell, cellPath);
      s.only(values, cellPath, DATA_FIELDS.highLow);
      const high = s.number(values.high, `${cellPath}.high`);
      const low = s.number(values.low, `${cellPath}.low`);
      if (low > high) s.fail(`${cellPath}.low is above its high`);
    });
    s.optionalText(location.note, `${path}.note`);
    s.optionalText(location.alert, `${path}.alert`);
  });
  checkOptionalSections(s, data);
}

/** Market: the figures on the mockup's Market brief card, and its short notes. */
function checkMarket(data: JsonObject): void {
  const s = new Shape('market data');
  s.only(data, 'data', DATA_FIELDS.market);
  const quotes = s.array(data.quotes, 'data.quotes', 1, QUOTES_MAX);
  quotes.forEach((raw, i) => {
    const path = `data.quotes[${i}]`;
    const quote = s.object(raw, path);
    s.only(quote, path, DATA_FIELDS.quote);
    s.text(quote.label, `${path}.label`);
    s.number(quote.value, `${path}.value`);
    s.optionalNumber(quote.changePct, `${path}.changePct`);
  });
  if (data.notes !== undefined && data.notes !== null) {
    s.array(data.notes, 'data.notes', 0, MARKET_NOTES_MAX).forEach((note, i) => s.text(note, `data.notes[${i}]`));
  }
  checkOptionalSections(s, data);
}

/** OSINT: the card's "Watch:" line. */
function checkOsint(data: JsonObject): void {
  const s = new Shape('osint data');
  s.only(data, 'data', DATA_FIELDS.osint);
  s.optionalText(data.watch, 'data.watch');
  checkOptionalSections(s, data);
}

/** BLUF: no data of its own. When data is sent it is exactly `{ sections }` (NEWS-367). */
function checkBluf(data: JsonObject): void {
  const keys = Object.keys(data);
  if (keys.length !== 1 || keys[0] !== DATA_FIELDS.bluf[0]) {
    throw new DashboardStoreError('bluf data: a BLUF item carries no data but sections');
  }
  checkSections(new Shape('bluf data'), data.sections);
}

/** Check a Morning item's data for its kind. BLUF carries only sections. */
export function checkMorningData(kind: MorningKind, data: JsonObject | null): void {
  if (data === null) return;
  refuseTooDeep(data, `${kind} data`);
  if (sizeOf(data) > MORNING_DATA_MAX_BYTES) {
    throw new DashboardStoreError(`${kind} data is larger than ${MORNING_DATA_MAX_BYTES} bytes`);
  }
  switch (kind) {
    case 'weather':
      return checkWeather(data);
    case 'market':
      return checkMarket(data);
    case 'osint':
      return checkOsint(data);
    case 'bluf':
      return checkBluf(data);
    default: {
      const unexpected: never = kind;
      throw new DashboardStoreError(`unexpected morning kind ${String(unexpected)}`);
    }
  }
}

/** A bloc takes at most this many parties (NEWS-443). */
export const PARTIES_MAX = 20;
/** A party name fits a legend row: the same length as a source label (NEWS-494). */
export const PARTY_NAME_MAX = 80;

/**
 * A segment's optional parties (NEWS-443): whole seat counts that add up exactly to
 * the segment's value. A name is text up to PARTY_NAME_MAX characters (UTF-16 length of
 * the name as sent, like source labels), and no two parties in one bloc share a name
 * once trimmed and lower-cased (NEWS-494). The same name in two blocs is fine.
 */
function checkParties(s: Shape, raw: JsonValue | undefined, path: string, segmentValue: number): void {
  if (raw === undefined || raw === null) return;
  const parties = s.array(raw, path, 1, PARTIES_MAX);
  let sum = 0;
  const seen = new Map<string, number>();
  parties.forEach((entry, i) => {
    const partyPath = `${path}[${i}]`;
    const party = s.object(entry, partyPath);
    s.only(party, partyPath, DATA_FIELDS.party);
    const name = s.text(party.name, `${partyPath}.name`, PARTY_NAME_MAX);
    const key = name.normalize('NFC').trim().toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) {
      s.fail(`${partyPath}.name repeats ${path}[${first}] "${name.trim()}" in the same bloc`);
    }
    seen.set(key, i);
    const value = s.number(party.value, `${partyPath}.value`, 0);
    if (!Number.isInteger(value)) s.fail(`${partyPath}.value must be a whole number`);
    sum += value;
  });
  if (sum !== segmentValue) {
    s.fail(`${path} must add up to the segment's value (${segmentValue}), not ${sum}`);
  }
}

/**
 * Seats: the proposal's segments, values, threshold and note, and an optional
 * total number of seats (NEWS-330). A total holds the segments and the threshold.
 * A segment may list its parties (NEWS-443).
 */
function checkSeats(payload: JsonObject): void {
  const s = new Shape('seats payload');
  s.only(payload, 'payload', DATA_FIELDS.seats);
  const segments = s.array(payload.segments, 'payload.segments', 1, SEGMENTS_MAX);
  let sum = 0;
  segments.forEach((raw, i) => {
    const path = `payload.segments[${i}]`;
    const segment = s.object(raw, path);
    s.only(segment, path, DATA_FIELDS.segment);
    s.text(segment.name, `${path}.name`);
    const value = s.number(segment.value, `${path}.value`, 0);
    checkParties(s, segment.parties, `${path}.parties`, value);
    sum += value;
  });
  s.optionalNumber(payload.threshold, 'payload.threshold', 0);
  s.optionalNumber(payload.total, 'payload.total', 0);
  s.optionalText(payload.note, 'payload.note');
  const total = payload.total;
  if (typeof total !== 'number') return;
  if (total < sum) s.fail(`payload.total must be at least the segments' sum (${sum})`);
  const threshold = payload.threshold;
  if (typeof threshold === 'number' && total < threshold) {
    s.fail(`payload.total must be at least the threshold (${threshold})`);
  }
}

/** Check a story panel's payload for its kind. Kinds with no shape only have the size and depth caps. */
export function checkPanelPayload(kind: string, payload: JsonObject): void {
  refuseTooDeep(payload, 'payload');
  if (sizeOf(payload) > PANEL_PAYLOAD_MAX_BYTES) {
    throw new DashboardStoreError(`payload is larger than ${PANEL_PAYLOAD_MAX_BYTES} bytes`);
  }
  if (kind === 'seats') checkSeats(payload);
  else if (Object.hasOwn(MODULE_CHECKS, kind)) MODULE_CHECKS[kind]?.(payload);
}

/**
 * Story module kinds (NEWS-454): fronts, claims, figures, actors and watch. At most
 * 30 rows (watch: 20 items), text up to 500 characters a field. Whether a branch or
 * entry id points at this story is checked where the database is at hand (see
 * panelModuleRefs).
 */
export const MODULE_ROWS_MAX = 30;
export const WATCH_ITEMS_MAX = 20;
export const ACTOR_NAMES_MAX = 30;
/** The longest freshness limit a figure may set, in days: about two years, for a figure published once a year. */
export const FIGURE_STALE_DAYS_MAX = 730;

function moduleRows(s: Shape, payload: JsonObject, fields: readonly string[]): JsonObject[] {
  s.only(payload, 'payload', DATA_FIELDS.rows);
  const rows = s.array(payload.rows, 'payload.rows', 1, MODULE_ROWS_MAX);
  return rows.map((raw, i) => {
    const path = `payload.rows[${i}]`;
    const row = s.object(raw, path);
    s.only(row, path, fields);
    return row;
  });
}

function checkDate(s: Shape, value: JsonValue | undefined, path: string): void {
  s.run(path, () => asCalendarDate(s.text(value, path), 'date'));
}

function checkFronts(payload: JsonObject): void {
  const s = new Shape('fronts payload');
  moduleRows(s, payload, DATA_FIELDS.fronts).forEach((row, i) => {
    const path = `payload.rows[${i}]`;
    s.text(row.front, `${path}.front`);
    s.text(row.summary, `${path}.summary`);
    s.optionalText(row.branchId, `${path}.branchId`);
    s.optionalText(row.label, `${path}.label`);
  });
}

function checkLabel(s: Shape, value: JsonValue, path: string): void {
  const label = s.text(value, path);
  if (!(ENTRY_LABELS as readonly string[]).includes(label)) {
    s.fail(`${path} must be one of ${ENTRY_LABELS.join(', ')}`);
  }
}

function checkClaims(payload: JsonObject): void {
  const s = new Shape('claims payload');
  moduleRows(s, payload, DATA_FIELDS.claims).forEach((row, i) => {
    const path = `payload.rows[${i}]`;
    s.text(row.claim, `${path}.claim`);
    s.text(row.who, `${path}.who`);
    checkDate(s, row.date, `${path}.date`);
    checkLabel(s, row.label as JsonValue, `${path}.label`);
    s.optionalText(row.entryId, `${path}.entryId`);
  });
}

function checkFigures(payload: JsonObject): void {
  const s = new Shape('figures payload');
  moduleRows(s, payload, DATA_FIELDS.figures).forEach((row, i) => {
    const path = `payload.rows[${i}]`;
    s.text(row.row, `${path}.row`);
    s.text(row.value, `${path}.value`);
    s.text(row.source, `${path}.source`);
    checkDate(s, row.asOf, `${path}.asOf`);
    // Optional (NEWS-532): the page the figure comes from, and the days after which it is stale.
    const { url, staleAfterDays: days, note } = row;
    // Optional (NEWS-541): a line shown under the figure, such as a notice its source requires.
    if (note !== undefined && note !== null) s.text(note, `${path}.note`);
    if (url !== undefined && url !== null) checkSourceUrl(s, url, `${path}.url`);
    if (days !== undefined && days !== null) {
      if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > FIGURE_STALE_DAYS_MAX) {
        s.fail(`${path}.staleAfterDays must be a whole number from 1 to ${FIGURE_STALE_DAYS_MAX}`);
      }
    }
  });
}

function checkActors(payload: JsonObject): void {
  const s = new Shape('actors payload');
  moduleRows(s, payload, DATA_FIELDS.actors).forEach((row, i) => {
    const path = `payload.rows[${i}]`;
    s.text(row.group, `${path}.group`);
    s.array(row.names, `${path}.names`, 1, ACTOR_NAMES_MAX).forEach((name, j) =>
      s.text(name, `${path}.names[${j}]`),
    );
  });
}

function checkWatch(payload: JsonObject): void {
  const s = new Shape('watch payload');
  s.only(payload, 'payload', DATA_FIELDS.watch);
  s.array(payload.items, 'payload.items', 1, WATCH_ITEMS_MAX).forEach((item, i) =>
    s.text(item, `payload.items[${i}]`),
  );
}

/**
 * A story's brief (NEWS-482): 3 to 5 points written from the story's own entries, each citing
 * 1 to 5 of them. The label is not in the payload: the site works it out from the cited entries
 * when the page is read. `readEntryIds` are the entries the writer read, so the page can say how
 * many are newer.
 */
export const BRIEF_POINTS = { min: 3, max: 5 } as const;
export const BRIEF_CITES_MAX = 5;
export const BRIEF_READ_MAX = 50;
export const BRIEF_TEXT_MAX = 300;

function idList(s: Shape, value: JsonValue | undefined, path: string, max: number): string[] {
  const ids = s.array(value, path, 1, max).map((id, i) => s.text(id, `${path}[${i}]`));
  if (new Set(ids).size !== ids.length) s.fail(`${path} repeats an entry`);
  return ids;
}

function checkBrief(payload: JsonObject): void {
  const s = new Shape('brief payload');
  s.only(payload, 'payload', DATA_FIELDS.brief);
  s.run('payload.writtenAt', () => asInstant(s.text(payload.writtenAt, 'payload.writtenAt'), 'time'));
  const read = new Set(idList(s, payload.readEntryIds, 'payload.readEntryIds', BRIEF_READ_MAX));
  s.array(payload.points, 'payload.points', BRIEF_POINTS.min, BRIEF_POINTS.max).forEach((raw, i) => {
    const path = `payload.points[${i}]`;
    const point = s.object(raw, path);
    s.only(point, path, DATA_FIELDS.briefPoint);
    s.text(point.text, `${path}.text`, BRIEF_TEXT_MAX);
    for (const id of idList(s, point.entryIds, `${path}.entryIds`, BRIEF_CITES_MAX)) {
      if (!read.has(id)) s.fail(`${path}.entryIds cites ${id}, which is not in readEntryIds`);
    }
  });
}

/**
 * A story's Earthquakes card (NEWS-556): what USGS lists in the story's area, newest first. An empty
 * list is a card too, since it says nothing was measured. `total` counts the ones past the last row.
 */
export const QUAKE_ROWS_MAX = 100;
export const QUAKE_IDS_MAX = 20;
export const QUAKE_MAGNITUDE_MAX = 10;
export const QUAKE_DAYS_MAX = 365;

function checkQuakes(payload: JsonObject): void {
  const s = new Shape('quakes payload');
  s.only(payload, 'payload', DATA_FIELDS.quakes);
  s.number(payload.minMagnitude, 'payload.minMagnitude', 0, QUAKE_MAGNITUDE_MAX);
  if (!Number.isInteger(s.number(payload.days, 'payload.days', 1, QUAKE_DAYS_MAX))) {
    s.fail('payload.days must be a whole number');
  }
  const total = s.number(payload.total, 'payload.total', 0);
  if (!Number.isInteger(total)) s.fail('payload.total must be a whole number');
  const rows = s.array(payload.rows, 'payload.rows', 0, QUAKE_ROWS_MAX);
  if (total < rows.length) s.fail(`payload.total must be at least the number of rows (${rows.length})`);
  rows.forEach((raw, i) => {
    const path = `payload.rows[${i}]`;
    const row = s.object(raw, path);
    s.only(row, path, DATA_FIELDS.quake);
    s.array(row.ids, `${path}.ids`, 1, QUAKE_IDS_MAX).forEach((id, j) => s.text(id, `${path}.ids[${j}]`));
    s.number(row.magnitude, `${path}.magnitude`, 0, QUAKE_MAGNITUDE_MAX);
    s.text(row.place, `${path}.place`);
    s.run(`${path}.at`, () => asInstant(s.text(row.at, `${path}.at`), 'time'));
    checkSourceUrl(s, row.url as JsonValue, `${path}.url`);
    if (typeof row.reviewed !== 'boolean') s.fail(`${path}.reviewed must be true or false`);
    s.optionalText(row.type, `${path}.type`);
  });
}

/**
 * The record of a story's last check (NEWS-523): when it ran, how much it searched, the sites its
 * results came from and the entries it added, with the state line it wrote. Never the search words.
 * The line's label is not in the payload, as for a brief: the site works it out on each read.
 */
export const CHECK_LINE_MAX = 240;
export const CHECK_CITES_MAX = 5;
export const CHECK_SITES_MAX = 100;
export const CHECK_COUNT_MAX = 100;
/** A bare host name, so a path or a search can't be stored. */
export const HOST_NAME = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function checkStoryCheck(payload: JsonObject): void {
  const s = new Shape('check payload');
  s.only(payload, 'payload', DATA_FIELDS.check);
  s.run('payload.checkedAt', () => asInstant(s.text(payload.checkedAt, 'payload.checkedAt'), 'time'));
  for (const field of ['searches', 'entriesAdded'] as const) {
    if (!Number.isInteger(s.number(payload[field], `payload.${field}`, 0, CHECK_COUNT_MAX))) {
      s.fail(`payload.${field} must be a whole number`);
    }
  }
  const sites = s.array(payload.sites, 'payload.sites', 0, CHECK_SITES_MAX).map((site, i) => {
    if (typeof site !== 'string' || !HOST_NAME.test(site)) s.fail(`payload.sites[${i}] must be a host name such as example.com`);
    return site;
  });
  if (new Set(sites).size !== sites.length) s.fail('payload.sites repeats a site');
  if (payload.line === undefined) return;
  const line = s.object(payload.line, 'payload.line');
  s.only(line, 'payload.line', DATA_FIELDS.checkLine);
  s.text(line.text, 'payload.line.text', CHECK_LINE_MAX);
  idList(s, line.entryIds, 'payload.line.entryIds', CHECK_CITES_MAX);
}

/** The shape above, once `checkPanelPayload` has passed it. */
export type CheckPayload = {
  checkedAt: string;
  searches: number;
  sites: string[];
  entriesAdded: number;
  line?: { text: string; entryIds: string[] };
};

const MODULE_CHECKS: Record<string, ((payload: JsonObject) => void) | undefined> = {
  fronts: checkFronts,
  claims: checkClaims,
  figures: checkFigures,
  actors: checkActors,
  watch: checkWatch,
  quakes: checkQuakes,
  brief: checkBrief,
  check: checkStoryCheck,
};

/** The entries a brief's points cite, each once. The payload has passed `checkPanelPayload`. */
export function briefCitedIds(payload: JsonObject): string[] {
  const points = payload.points as { entryIds: string[] }[];
  return [...new Set(points.flatMap((point) => point.entryIds))];
}

/** The branch and entry ids a module's rows point at, for the store to check against the story. */
export function panelModuleRefs(kind: string, payload: JsonObject): { branchIds: string[]; entryIds: string[] } {
  if (kind === 'brief') return { branchIds: [], entryIds: briefCitedIds(payload) };
  if (kind === 'check') return { branchIds: [], entryIds: (payload as CheckPayload).line?.entryIds ?? [] };
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const pick = (field: string): string[] =>
    rows.flatMap((raw) => {
      const value = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw[field] : undefined;
      return typeof value === 'string' ? [value] : [];
    });
  return {
    branchIds: kind === 'fronts' ? pick('branchId') : [],
    entryIds: kind === 'claims' ? pick('entryId') : [],
  };
}

/** The panel kinds whose payload has a shape of its own. */
export const SHAPED_PANEL_KINDS: readonly string[] = ['seats', ...Object.keys(MODULE_CHECKS)];
