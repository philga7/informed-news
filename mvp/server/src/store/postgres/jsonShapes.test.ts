import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PANEL_PAYLOAD_MAX_BYTES, checkMorningData, checkPanelPayload } from './jsonShapes.js';
import type { JsonObject, JsonValue } from './storeSupport.js';

/** The Weather card from the Round 2 mockup, as Grok Bot would send it. */
const WEATHER: JsonObject = {
  unit: 'F',
  issuedAt: '2026-11-20T11:32:00Z',
  alertsAt: '2026-11-20T02:59:00Z',
  days: ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'],
  locations: [
    {
      name: 'Jefferson',
      now: { temp: 52, conditions: 'clear', rainChancePct: 7 },
      days: [
        { high: 64, low: 54 },
        { high: 55, low: 42 },
        { high: 55, low: 38 },
        { high: 54, low: 32 },
      ],
      note: 'Fri night 35, patchy frost (NWS)',
    },
    {
      name: 'Dahlonega',
      now: { temp: 53, conditions: 'clear', rainChancePct: 16 },
      days: [
        { high: 57, low: 51 },
        { high: 51, low: 40 },
        { high: 50, low: 39 },
        { high: 53, low: 27 },
      ],
      alert: 'Freeze Watch: lows to 29, 2-8 AM Sat',
    },
  ],
};

const MARKET: JsonObject = {
  quotes: [
    { label: 'S&P', value: 7520.93, changePct: -0.38 },
    { label: 'Nasdaq', value: 0, changePct: -0.74 },
    { label: 'VIX', value: 18.65 },
  ],
  notes: ['Needs attention: SPG, RSI 79.6, trim candidate.'],
};

function withField(base: JsonObject, path: (copy: any) => void): JsonObject {
  const copy = structuredClone(base);
  path(copy);
  return copy;
}

test('the mockup Weather, Market and OSINT cards pass, and data may be left out', () => {
  checkMorningData('weather', WEATHER);
  checkMorningData('market', MARKET);
  checkMorningData('osint', { watch: 'Whether US aircraft return to UK bases.' });
  checkMorningData('osint', {});
  for (const kind of ['bluf', 'weather', 'market', 'osint'] as const) checkMorningData(kind, null);
});

test('a broken Weather grid is refused with the path that is wrong', () => {
  const cases: Array<[(copy: any) => void, RegExp]> = [
    [(c) => (c.unit = 'K'), /data.unit must be F or C/],
    [(c) => delete c.issuedAt, /data.issuedAt must be text/],
    [(c) => (c.issuedAt = '2026-11-20 06:32'), /data.issuedAt must be a timestamp/],
    [(c) => (c.days = []), /data.days must hold 1 to 10/],
    [(c) => (c.days[1] = 'Fri'), /data.days\[1\] must be a date/],
    [(c) => c.locations[0].days.pop(), /data.locations\[0\].days must hold 4 to 4/],
    [(c) => (c.locations[0].days[2].low = 99), /data.locations\[0\].days\[2\].low is above its high/],
    [(c) => (c.locations[1].now.rainChancePct = 140), /rainChancePct must be between 0 and 100/],
    [(c) => (c.locations[1].now.temp = '53'), /now.temp must be a number/],
    [(c) => (c.locations[0].wind = 3), /data.locations\[0\] has an unknown field wind/],
    [(c) => (c.grid = []), /data has an unknown field grid/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => checkMorningData('weather', withField(WEATHER, change)), message);
  }
});

test('a broken Market card, OSINT card or any BLUF data is refused', () => {
  assert.throws(() => checkMorningData('market', { quotes: [] }), /data.quotes must hold 1 to 20/);
  assert.throws(
    () => checkMorningData('market', withField(MARKET, (c) => (c.quotes[0].value = null))),
    /quotes\[0\].value must be a number/,
  );
  assert.throws(
    () => checkMorningData('market', withField(MARKET, (c) => (c.notes = ['a', 'b', 'c', 'd', 'e', 'f', 'g']))),
    /data.notes must hold 0 to 6/,
  );
  assert.throws(() => checkMorningData('osint', { watch: '' }), /data.watch must be text/);
  assert.throws(() => checkMorningData('osint', { body: 'x' }), /unknown field body/);
  assert.throws(() => checkMorningData('bluf', { a: 1 }), /a BLUF item carries no data/);
  assert.throws(
    () => checkMorningData('market', { quotes: [{ label: 'x'.repeat(40_000), value: 1 }] }),
    /larger than/,
  );
});

/** The OSINT detail page's first desk brief from the Round 3 mockup (NEWS-367). */
const SECTION = {
  heading: 'Intel',
  body: 'Washington is pairing talks with force protection on Iran.\nTehran denies any talks.',
  sources: [{ label: 'Reuters', url: 'https://example.com/a' }, { label: 'IRNA' }],
};

function sections(count: number, make: (i: number) => unknown = () => SECTION): JsonObject {
  return { sections: Array.from({ length: count }, (_, i) => make(i)) } as JsonObject;
}

test('sections are accepted on all four cards, beside each card own data (NEWS-367)', () => {
  checkMorningData('weather', { ...WEATHER, ...sections(2) });
  checkMorningData('market', { ...MARKET, ...sections(2) });
  checkMorningData('osint', { watch: 'Whether US aircraft return to UK bases.', ...sections(4) });
  checkMorningData('osint', sections(1));
  checkMorningData('bluf', sections(1));
  checkMorningData('bluf', sections(1, () => ({ heading: 'Why these', body: 'Picked the top three.' })));
});

test('sections at their limits pass, and one past each limit is refused (NEWS-367)', () => {
  const at = (field: Record<string, unknown>) => sections(1, () => ({ ...SECTION, ...field }));
  checkMorningData('osint', sections(8));
  checkMorningData('osint', at({ heading: 'h'.repeat(60) }));
  checkMorningData('osint', at({ body: 'b'.repeat(1500) }));
  checkMorningData('osint', at({ sources: Array.from({ length: 5 }, () => ({ label: 'l'.repeat(80) })) }));
  checkMorningData('osint', at({ sources: [{ label: 'A', url: `https://e.com/${'u'.repeat(500 - 14)}` }] }));
  checkMorningData('osint', at({ sources: [{ label: 'A', url: 'http://e.com/' }] }));

  const cases: Array<[JsonObject, RegExp]> = [
    [sections(9), /data.sections must hold 1 to 8/],
    [{ sections: [] } as JsonObject, /data.sections must hold 1 to 8/],
    [{ sections: 'x' } as JsonObject, /data.sections must be a list/],
    [at({ heading: 'h'.repeat(61) }), /data.sections\[0\].heading is longer than 60/],
    [at({ heading: ' ' }), /data.sections\[0\].heading must be text/],
    [at({ body: 'b'.repeat(1501) }), /data.sections\[0\].body is longer than 1500/],
    [at({ body: undefined }), /data.sections\[0\].body must be text/],
    [at({ extra: 1 }), /data.sections\[0\] has an unknown field extra/],
    [at({ sources: [] }), /data.sections\[0\].sources must hold 1 to 5/],
    [at({ sources: Array.from({ length: 6 }, () => ({ label: 'A' })) }), /sources must hold 1 to 5/],
    [at({ sources: [{ label: 'l'.repeat(81) }] }), /sources\[0\].label is longer than 80/],
    [at({ sources: [{ url: 'https://e.com' }] }), /sources\[0\].label must be text/],
    [at({ sources: [{ label: 'A', note: 'x' }] }), /sources\[0\] has an unknown field note/],
    [at({ sources: [{ label: 'A', url: 'javascript:alert(1)' }] }), /sources\[0\].url must start with http/],
    [at({ sources: [{ label: 'A', url: 'ftp://e.com' }] }), /sources\[0\].url must start with http/],
    [at({ sources: [{ label: 'A', url: '' }] }), /sources\[0\].url must start with http/],
    [at({ sources: [{ label: 'A', url: 'HTTPS://E.COM' }] }), /sources\[0\].url must start with http/],
    [at({ sources: [{ label: 'A', url: `https://e.com/${'u'.repeat(500 - 13)}` }] }), /url is longer than 500/],
  ];
  for (const [data, message] of cases) {
    assert.throws(() => checkMorningData('osint', data), message);
  }
});

test('BLUF data must be exactly sections; the 32 KB cap still holds (NEWS-367)', () => {
  assert.throws(() => checkMorningData('bluf', { ...sections(1), watch: 'x' }), /a BLUF item carries no data/);
  assert.throws(() => checkMorningData('bluf', {}), /a BLUF item carries no data/);
  // Eight full sections, each with five full sources, pass every field limit but not the 32 KB cap.
  const source = { label: 'l'.repeat(80), url: `https://e.com/${'u'.repeat(480)}` };
  const full = { heading: 'h', body: 'b'.repeat(1500), sources: Array.from({ length: 5 }, () => source) };
  assert.throws(() => checkMorningData('osint', sections(8, () => full)), /larger than/);
  assert.throws(() => checkMorningData('weather', { ...WEATHER, ...sections(0) }), /data.sections must hold 1 to 8/);
});

test('a Seats panel may carry a total number of seats, at least its segments and threshold (NEWS-330)', () => {
  const seats = {
    segments: [
      { name: 'Bloc A', value: 53 },
      { name: 'Bloc B', value: 48 },
    ],
    threshold: 61,
  };
  checkPanelPayload('seats', { ...seats, total: 120 });
  checkPanelPayload('seats', { ...seats, total: 101 });
  checkPanelPayload('seats', { ...seats, total: null });
  assert.throws(
    () => checkPanelPayload('seats', { ...seats, total: 100 }),
    /payload.total must be at least the segments' sum \(101\)/,
  );
  assert.throws(
    () => checkPanelPayload('seats', { segments: [{ name: 'A', value: 10 }], threshold: 61, total: 60 }),
    /payload.total must be at least the threshold \(61\)/,
  );
  assert.throws(() => checkPanelPayload('seats', { ...seats, total: 'all' }), /payload.total must be a number/);
});

test('a Seats segment may carry parties that add up to it (NEWS-443)', () => {
  const bloc = (parties: JsonValue | null, value = 58): JsonObject => ({
    segments: [
      { name: 'Coalition', value, parties },
      { name: 'Opposition', value: 52 },
    ],
    threshold: 61,
    total: 120,
  });
  const four = [
    { name: 'Party A', value: 32 },
    { name: 'Party B', value: 11 },
    { name: 'Party C', value: 8 },
    { name: 'Party D', value: 7 },
  ];
  checkPanelPayload('seats', bloc(four));
  checkPanelPayload('seats', { segments: [{ name: 'Coalition', value: 58 }] });
  checkPanelPayload('seats', bloc(null));
  checkPanelPayload('seats', bloc([{ name: 'Only', value: 58 }]));
  checkPanelPayload('seats', bloc([{ name: 'Nobody', value: 0 }], 0));

  assert.throws(
    () => checkPanelPayload('seats', bloc(four.slice(0, 3))),
    /parties must add up to the segment's value \(58\), not 51/,
  );
  assert.throws(
    () => checkPanelPayload('seats', bloc([...four, { name: 'Party E', value: 1 }])),
    /parties must add up to the segment's value \(58\), not 59/,
  );
  assert.throws(() => checkPanelPayload('seats', bloc([])), /parties must hold 1 to 20/);
  assert.throws(() => checkPanelPayload('seats', bloc('many')), /parties must be a list/);
  assert.throws(
    () => checkPanelPayload('seats', bloc([{ name: 'A', value: 57.5 }, { name: 'B', value: 0.5 }])),
    /parties\[0\].value must be a whole number/,
  );
  assert.throws(
    () => checkPanelPayload('seats', bloc([{ name: 'A', value: 60 }, { name: 'B', value: -2 }])),
    /parties\[1\].value must be between 0/,
  );
  assert.throws(
    () => checkPanelPayload('seats', bloc([{ name: '', value: 58 }])),
    /parties\[0\].name must be text/,
  );
  assert.throws(
    () => checkPanelPayload('seats', bloc([{ name: 'x'.repeat(81), value: 58 }])),
    /parties\[0\].name is longer than 80 characters/,
  );
  assert.throws(
    () => checkPanelPayload('seats', bloc([{ name: 'A', value: 58, colour: 'red' }])),
    /parties\[0\] has an unknown field colour/,
  );
});

test('a party name is at most 80 characters, counted as the source label cap is (NEWS-494)', () => {
  const one = (name: string): JsonObject => ({ segments: [{ name: 'Bloc', value: 5, parties: [{ name, value: 5 }] }] });
  checkPanelPayload('seats', one('x'.repeat(80)));
  assert.throws(() => checkPanelPayload('seats', one('x'.repeat(81))), /parties\[0\]\.name is longer than 80 characters/);
  // A 500-character segment name is still fine.
  checkPanelPayload('seats', { segments: [{ name: 'x'.repeat(500), value: 1 }] });
});

test('two parties in one bloc may not share a name, ignoring case and outer spaces (NEWS-494)', () => {
  const bloc = (...names: string[]): JsonObject => ({
    segments: [{ name: 'Bloc', value: names.length, parties: names.map((name) => ({ name, value: 1 })) }],
  });
  assert.throws(() => checkPanelPayload('seats', bloc('Likud', 'Likud')), /parties\[1\]\.name repeats \S*parties\[0\] "Likud" in the same bloc/);
  assert.throws(() => checkPanelPayload('seats', bloc('Likud', 'LIKUD')), /parties\[1\]\.name repeats \S*parties\[0\]/);
  assert.throws(() => checkPanelPayload('seats', bloc('A', 'Likud', '  likud ')), /parties\[2\]\.name repeats \S*parties\[1\] "likud"/);
  assert.throws(() => checkPanelPayload('seats', bloc('Z\u00fcrich', 'Zu\u0308rich')), /parties\[1\]\.name repeats/);
  assert.throws(() => checkPanelPayload('seats', bloc('Likud', 'Likud')), /payload\.segments\[0\]\.parties\[1\]/);
  checkPanelPayload('seats', bloc('Likud', 'Likud Beiteinu'));
  // The same name in two different blocs is allowed.
  checkPanelPayload('seats', {
    segments: [
      { name: 'Coalition', value: 1, parties: [{ name: 'Independent', value: 1 }] },
      { name: 'Opposition', value: 1, parties: [{ name: 'independent', value: 1 }] },
    ],
  });
  // No parties: unchanged.
  checkPanelPayload('seats', { segments: [{ name: 'Bloc', value: 3 }, { name: 'Bloc', value: 2, parties: null }] });
});

test('a bloc takes at most 20 parties (NEWS-443)', () => {
  const parties = (count: number, each = 1) =>
    Array.from({ length: count }, (_, i) => ({ name: `Party ${i}`, value: each }));
  checkPanelPayload('seats', { segments: [{ name: 'Bloc', value: 20, parties: parties(20) }] });
  assert.throws(
    () => checkPanelPayload('seats', { segments: [{ name: 'Bloc', value: 21, parties: parties(21) }] }),
    /parties must hold 1 to 20/,
  );
});

test('a Seats panel is checked; other panel kinds only have a size cap', () => {
  const seats = {
    segments: [
      { name: 'Bloc A', value: 58 },
      { name: 'Bloc B', value: 52 },
    ],
    threshold: 61,
    note: 'Ten seats undecided',
  };
  checkPanelPayload('seats', seats);
  assert.throws(() => checkPanelPayload('seats', { segments: [] }), /payload.segments must hold 1 to 20/);
  assert.throws(
    () => checkPanelPayload('seats', { segments: [{ name: 'A', value: -1 }] }),
    /value must be between 0/,
  );
  assert.throws(() => checkPanelPayload('seats', { ...seats, extra: true }), /unknown field extra/);

  assert.throws(() => checkPanelPayload('seats', { ...seats, total: -1 }), /total must be between 0/);

  checkPanelPayload('polls', { anything: ['goes', 1, { nested: true }] });
  assert.throws(
    () => checkPanelPayload('polls', { blob: 'x'.repeat(PANEL_PAYLOAD_MAX_BYTES) }),
    /payload is larger than/,
  );
});

/** An object `levels` deep: itself level 1, and each list inside it one more. */
function nested(levels: number): JsonObject {
  let value: JsonValue = [];
  for (let level = 2; level < levels; level += 1) value = [value];
  return { a: value };
}

test('a payload or data is at most 100 levels deep, however large or deep it is sent (NEWS-500)', () => {
  checkPanelPayload('map', nested(100));
  for (const levels of [101, 200_000]) {
    assert.throws(() => checkPanelPayload('map', nested(levels)), /^DashboardStoreError: payload is nested more than 100 levels deep$/);
    assert.throws(() => checkMorningData('osint', nested(levels)), /^DashboardStoreError: osint data is nested more than 100 levels deep$/);
  }
  // No card's shape is that deep, so 100 levels of data gets past the depth rule to the shape.
  assert.throws(() => checkMorningData('osint', nested(100)), /data has an unknown field a/);
  // A wide value is not a deep one.
  checkPanelPayload('map', { rows: Array.from({ length: 500 }, () => ({ at: [1] })) });
});
