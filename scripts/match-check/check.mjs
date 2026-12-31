// Can the stored vectors match items to stories, spot repeats and answer searches (NEWS-478)?
// Reads the live database inside a read-only transaction and prints a report. It changes nothing.
// It runs inside the app's container, which can reach both Postgres and the model (NEWS-481):
//
//   docker exec -i -w /app/mvp/server informed-news-app-1 node --input-type=module - < scripts/match-check/check.mjs
//
// Shared stories only: private and removed stories, their branches, and anything linked to them are
// left out, so the report can be read off the VPS. It sends the model about 330 short texts.
import { createEmbedder, readEmbedUrl } from './dist/embed/embedClient.js';
import { embedText } from './dist/embed/embedText.js';
import { EMBED_MODEL } from './dist/embed/vectorStore.js';
import { openDashboardPool } from './dist/store/postgres/instanceGuard.js';

const PROBES = 300;
const DAY = 86_400_000;
const LIMITS = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4];
// English, the same in another language, and searches nothing on the site should answer.
const SEARCHES = [
  'Iran nuclear talks', 'مذاکرات هسته‌ای ایران',
  'ships attacked near the Strait of Hormuz', 'нападения на суда в Ормузском проливе',
  'migrant crossings at the southern border', 'cruces de migrantes en la frontera sur',
  'who controls the House after the election', 'judge blocks the administration',
  'oil price', 'what did the Fed decide', 'people losing their jobs at tech companies',
  'war powers vote in Congress', 'border wall miles', 'ceasefire',
  'best lasagna recipe', 'how to fix a leaking kitchen tap', 'medieval French poetry',
];

const say = (line = '') => console.log(line);
const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : 'n/a');
const clip = (text, n = 120) => {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const day = (at) => at.toISOString().slice(0, 10);
// The vectors are stored normalised, so cosine distance is 1 minus the dot product.
const distance = (a, b) => {
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return 1 - dot;
};
const numbers = (item) => new Set(`${item.title} ${item.text}`.match(/\d[\d,.]*\d|\d/g) ?? []);

const SHARED = `
  shared AS (
    SELECT s.id, s.title, s.status, coalesce(s.hub_id, s.id) AS family
      FROM stories s LEFT JOIN stories h ON h.id = s.hub_id
     WHERE s.owner_user_id IS NULL AND s.removed_at IS NULL
       AND h.owner_user_id IS NULL AND h.removed_at IS NULL),
  items AS (
    SELECT 'entry' AS kind, e.id, e.story_id, e.occurred_at AS at, e.headline AS title,
           concat_ws(E'\\n', e.body, array_to_string(e.changes, E'\\n')) AS text,
           ARRAY(SELECT src.url FROM story_entry_sources src WHERE src.entry_id = e.id) AS urls
      FROM story_entries e JOIN shared s ON s.id = e.story_id WHERE e.removed_at IS NULL
    UNION ALL
    SELECT 'breaking', b.id, b.story_id, b.occurred_at, b.headline, '', array_remove(ARRAY[b.url], NULL)
      FROM breaking_items b LEFT JOIN shared s ON s.id = b.story_id
     WHERE b.removed_at IS NULL AND NOT b.admin_only AND (b.story_id IS NULL OR s.id IS NOT NULL)
    UNION ALL
    SELECT 'cfp_item', c.id, c.story_id, c.roundup_at, c.title, '', ARRAY[c.url]
      FROM cfp_roundup_items c LEFT JOIN shared s ON s.id = c.story_id
     WHERE c.removed_at IS NULL AND (c.story_id IS NULL OR s.id IS NOT NULL))`;

/** The nearest story of `vector`: its closest entry, and the gap to the closest entry of another story family. */
function nearestStory(vector, entries, leaveOut) {
  let best = null;
  let other = null;
  for (const entry of entries) {
    if (leaveOut(entry)) continue;
    const d = distance(vector, entry.vector);
    if (best === null || d < best.d) {
      if (best !== null && best.entry.family !== entry.family) other = best;
      best = { entry, d };
    } else if (entry.family !== best.entry.family && (other === null || d < other.d)) other = { entry, d };
  }
  return best && { ...best, gap: other ? other.d - best.d : 1 };
}

async function main(client, embedder) {
  const started = Date.now();
  const schema = (await client.query(
    "SELECT quote_ident(n.nspname) AS name FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector'",
  )).rows[0].name;
  const { rows } = await client.query(
    `WITH ${SHARED}
     SELECT i.*, s.title AS "storyTitle", s.status, s.family, v.embedding::text AS vector
       FROM items i JOIN item_vectors v ON v.kind = i.kind AND v.item_id = i.id AND v.model = $1
       LEFT JOIN shared s ON s.id = i.story_id
      ORDER BY i.at DESC, i.kind, i.id`,
    [EMBED_MODEL],
  );
  const items = rows.map((row) => ({ ...row, vector: Float32Array.from(JSON.parse(row.vector)) }));
  const of = (kind) => items.filter((item) => item.kind === kind);
  const entries = of('entry');
  const loose = [...of('breaking'), ...of('cfp_item')];
  const now = Date.now();
  say(`Match check, ${new Date().toISOString().slice(0, 16)}Z, ${EMBED_MODEL}`);
  for (const kind of ['entry', 'breaking', 'cfp_item']) {
    const list = of(kind);
    say(`  ${kind}: ${list.length}, ${list.filter((i) => i.story_id).length} with a story, ${list.filter((i) => now - i.at < 7 * DAY).length} dated in the last 7 days`);
  }
  // Letters outside the Latin script, such as Persian or Russian. Spanish or French items are not counted.
  const foreign = items.filter((i) => /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(i.title));
  say(`  not in the Latin alphabet: ${foreign.length}`);

  say('\n1. WHICH STORY IS IT ABOUT, tried on headlines whose story is known');
  // An entry's headline alone, read as a Breaking or CFP headline would be, against every other story entry.
  const step = Math.max(1, Math.floor(entries.length / PROBES));
  const probes = entries.filter((_, n) => n % step === 0).slice(0, PROBES);
  const probeVectors = [];
  for (let n = 0; n < probes.length; n += 8) {
    const batch = probes.slice(n, n + 8).map((p) => embedText({ kind: 'cfp_item', id: p.id, title: p.title, text: '' }));
    probeVectors.push(...(await embedder.embed(batch)));
  }
  const tried = probes.map((probe, n) => ({
    probe,
    known: nearestStory(probeVectors[n], entries, (e) => e.id === probe.id),
    // Its own story and that story's hub and branches taken away: the right answer is now "none".
    absent: nearestStory(probeVectors[n], entries, (e) => e.family === probe.family),
  })).filter((t) => t.known && t.absent);
  say(`  ${tried.length} headlines. "Linked" is how many get a story at that limit. "Wrong" is a story outside the right hub and its branches.`);
  say('  "False" is how many still get a story once their own is taken away (as most CFP items have none).');
  for (const gap of [0, 0.03, 0.06]) {
    say(`  Lead over the next story family of at least ${gap}:`);
    for (const limit of LIMITS) {
      const pass = (hit) => hit.d <= limit && hit.gap >= gap;
      const linked = tried.filter((t) => pass(t.known));
      const wrong = linked.filter((t) => t.known.entry.family !== t.probe.family).length;
      const exact = linked.filter((t) => t.known.entry.story_id === t.probe.story_id).length;
      const absent = tried.filter((t) => pass(t.absent)).length;
      say(`    within ${limit.toFixed(2)}: linked ${pct(linked.length, tried.length)}, wrong ${wrong} (${pct(wrong, linked.length)}), exact story ${pct(exact, linked.length)}, false ${pct(absent, tried.length)}`);
    }
  }

  const open = entries.filter((e) => e.status !== 'closed');
  const matched = loose.map((item) => ({ item, hit: nearestStory(item.vector, open, () => false) })).filter((m) => m.hit);
  const linked = matched.filter((m) => m.item.story_id);
  const agree = linked.filter((m) => m.hit.entry.family === m.item.family);
  say(`\n2. BREAKING AND CFP ITEMS THAT ALREADY NAME A STORY: ${linked.length}; the nearest story is the same hub or branch for ${agree.length}`);
  const line = (m) => {
    say(`  ${m.hit.d.toFixed(3)} lead ${m.hit.gap.toFixed(3)} | ${m.item.kind} ${day(m.item.at)} | ${clip(m.item.title)}`);
    if (m.item.story_id) say(`        named: ${clip(m.item.storyTitle, 60)}`);
    say(`        -> ${clip(m.hit.entry.storyTitle, 60)} | ${day(m.hit.entry.at)} | ${clip(m.hit.entry.title, 100)}`);
  };
  linked.filter((m) => !agree.includes(m)).sort((a, b) => a.hit.d - b.hit.d).slice(0, 15).forEach(line);

  const free = matched.filter((m) => !m.item.story_id).sort((a, b) => a.hit.d - b.hit.d);
  say(`\n3. BREAKING AND CFP ITEMS WITH NO STORY: ${free.length}`);
  LIMITS.forEach((limit, n) => {
    const from = LIMITS[n - 1] ?? 0;
    const band = free.filter((m) => m.hit.d <= limit && m.hit.d > from);
    say(`  ${from.toFixed(2)} to ${limit.toFixed(2)}: ${band.length} items`);
    const every = Math.max(1, Math.floor(band.length / 12));
    band.filter((_, i) => i % every === 0).slice(0, 12).forEach(line);
  });

  say('\n4. REPEATS: the closest pairs dated within 3 days of each other');
  const pairs = [];
  items.forEach((a, n) => {
    for (let m = n + 1; m < items.length && a.at - items[m].at <= 3 * DAY; m += 1) {
      const d = distance(a.vector, items[m].vector);
      if (d <= 0.25) pairs.push({ a, b: items[m], d });
    }
  });
  pairs.sort((x, y) => x.d - y.d);
  const groups = [
    ['two entries of one story', (p) => p.a.kind === 'entry' && p.b.kind === 'entry' && p.a.story_id === p.b.story_id, 24],
    ['entries of two stories', (p) => p.a.kind === 'entry' && p.b.kind === 'entry' && p.a.story_id !== p.b.story_id, 12],
    ['an entry and a Breaking or CFP item', (p) => (p.a.kind === 'entry') !== (p.b.kind === 'entry'), 15],
    ['two Breaking or CFP items', (p) => p.a.kind !== 'entry' && p.b.kind !== 'entry', 12],
  ];
  for (const [name, test, show] of groups) {
    const list = pairs.filter(test);
    say(`  ${name}: ${LIMITS.filter((l) => l <= 0.25).map((l) => `${list.filter((p) => p.d <= l).length} within ${l}`).join(', ')}`);
    for (const { a, b, d } of list.filter((p) => p.d <= 0.2).slice(0, show)) {
      const [na, nb] = [numbers(a), numbers(b)];
      const same = [...na].filter((x) => nb.has(x)).length;
      const link = a.urls.some((u) => b.urls.includes(u)) ? 'same link' : 'no shared link';
      say(`   ${d.toFixed(3)} | ${link} | numbers: ${same} shared, ${na.size + nb.size - 2 * same} not`);
      for (const x of [a, b]) say(`        ${x.kind} ${x.at.toISOString().slice(0, 16)} | ${clip(x.title, 150)}`);
    }
  }

  say('\n5. SEARCH: the 6 closest items. "Words" is how many items hold the search as typed.');
  const embedMs = [];
  const sqlMs = [];
  for (const query of SEARCHES) {
    let t = performance.now();
    const [vector] = await embedder.embed([`task: search result | query: ${query}`]);
    embedMs.push(performance.now() - t);
    t = performance.now();
    const found = await client.query(
      `WITH ${SHARED}
       SELECT i.kind, i.title, i.at, s.title AS "storyTitle", v.embedding OPERATOR(${schema}.<=>) $2::${schema}.vector AS d
         FROM items i JOIN item_vectors v ON v.kind = i.kind AND v.item_id = i.id AND v.model = $1
         LEFT JOIN shared s ON s.id = i.story_id
        ORDER BY d LIMIT 6`,
      [EMBED_MODEL, JSON.stringify(vector)],
    );
    sqlMs.push(performance.now() - t);
    const needle = query.toLowerCase();
    const words = items.filter((i) => `${i.title}\n${i.text}`.toLowerCase().includes(needle)).length;
    say(`  "${query}" | words: ${words}`);
    for (const r of found.rows) say(`    ${r.d.toFixed(3)} | ${r.kind} ${day(r.at)} | ${clip(r.storyTitle ?? '-', 40)} | ${clip(r.title, 110)}`);
  }
  const both = embedMs.map((ms, n) => ms + sqlMs[n]);
  say(`  Time per search: ${Math.round(median(both))} ms median, ${Math.round(Math.max(...both))} ms worst (model ${Math.round(median(embedMs))} ms, Postgres ${Math.round(median(sqlMs))} ms, medians)`);
  say(`\nDone in ${Math.round((Date.now() - started) / 1000)} s. Nothing was changed.`);
}

const url = readEmbedUrl(process.env);
if (url === null) throw new Error('EMBED_URL is not set in this container');
const embedder = createEmbedder(url);
await embedder.check();
const pool = openDashboardPool(process.env);
const client = await pool.connect();
try {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await main(client, embedder);
} finally {
  await client.query('ROLLBACK').catch(() => {});
  client.release();
  await pool.end();
}
