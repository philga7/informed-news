import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { ensureDashboardSchema } from '../store/postgres/dashboardStore.js';
import { addCategory, listCategories, seedStoryCategories, storyCategorySeed } from '../store/postgres/categoryStore.js';
import { scratchSchemaPool } from '../testing/dashboardTestDb.js';
import { runCategoriesCli, type CategoriesCliIo } from './categoriesCli.js';

async function scratch(t: TestContext): Promise<Pool> {
  const { pool, drop } = await scratchSchemaPool(process.env.INFORMED_NEWS_TEST_DATABASE_URL);
  t.after(drop);
  await ensureDashboardSchema(pool);
  return pool;
}

function io(): CategoriesCliIo & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, out: (line) => lines.push(line), err: (line) => errors.push(line) };
}

test('list prints id, name and sort, one per line, in sort order', async (t) => {
  const pool = await scratch(t);
  const empty = io();
  assert.equal(await runCategoriesCli(['list'], pool, empty), 0);
  assert.deepEqual(empty.lines, ['No categories.']);

  await seedStoryCategories(pool);
  const out = io();
  assert.equal(await runCategoriesCli(['list'], pool, out), 0);
  assert.deepEqual(
    out.lines,
    storyCategorySeed().map((row) => `${row.id}\t${row.name}\t${row.sort}`),
  );
  assert.equal(out.lines[0], 'world\tWorld\t0');
});

test('add creates a category last, or at --sort, and prints it', async (t) => {
  const pool = await scratch(t);
  await seedStoryCategories(pool);
  const last = storyCategorySeed().length - 1;

  const out = io();
  assert.equal(await runCategoriesCli(['add', 'courts', 'Courts'], pool, out), 0);
  assert.deepEqual(out.lines, [`Added category courts (Courts), sort ${last + 1}`]);

  const sorted = io();
  assert.equal(await runCategoriesCli(['add', 'middle-east', 'Middle East', '--sort', '2'], pool, sorted), 0);
  assert.deepEqual(sorted.lines, ['Added category middle-east (Middle East), sort 2']);

  const rows = await listCategories(pool);
  assert.deepEqual(rows.find((row) => row.id === 'middle-east'), { id: 'middle-east', name: 'Middle East', sort: 2 });
});

test('add refuses an id or a name that already exists, and changes nothing', async (t) => {
  const pool = await scratch(t);
  await seedStoryCategories(pool);
  const before = await listCategories(pool);

  const takenId = io();
  assert.equal(await runCategoriesCli(['add', 'world', 'Planet'], pool, takenId), 1);
  assert.deepEqual(takenId.errors, ['a category with id world already exists']);

  const takenName = io();
  assert.equal(await runCategoriesCli(['add', 'planet', 'World'], pool, takenName), 1);
  assert.deepEqual(takenName.errors, ['a category named World already exists']);

  assert.deepEqual(await listCategories(pool), before);
});

test('bad input is a usage error (exit 2) and writes nothing', async (t) => {
  const pool = await scratch(t);
  const cases: string[][] = [
    [],
    ['rename', 'world', 'Earth'],
    ['list', 'extra'],
    ['add', 'courts'],
    ['add', 'courts', 'Courts', 'extra'],
    ['add', 'Courts', 'Courts'],
    ['add', 'courts', '   '],
    ['add', 'courts', 'Courts', '--sort', 'first'],
    ['add', 'courts', 'Courts', '--sort', '-1'],
    ['add', 'courts', 'Courts', '--bogus'],
  ];
  for (const argv of cases) {
    const out = io();
    assert.equal(await runCategoriesCli(argv, pool, out), 2, argv.join(' '));
    assert.ok(out.errors.some((line) => line.startsWith('Usage: npm run categories')), argv.join(' '));
  }
  assert.deepEqual(await listCategories(pool), []);
});

test('add takes an id of 200 characters, once trimmed, and refuses 201, naming the limit (NEWS-511)', async (t) => {
  const pool = await scratch(t);
  // A malformed long id gets the same answer, so no error echoes it back.
  for (const id of ['a'.repeat(201), 'A'.repeat(20_000)]) {
    const out = io();
    assert.equal(await runCategoriesCli(['add', id, 'Too Long'], pool, out), 2);
    assert.equal(out.errors[0], 'id is longer than 200 characters');
    assert.ok(!out.errors.join('\n').includes(id));
  }
  assert.deepEqual(await listCategories(pool), []);

  const id = 'a'.repeat(200);
  const out = io();
  assert.equal(await runCategoriesCli(['add', `  ${id}  `, 'Just Fits'], pool, out), 0);
  assert.deepEqual(await listCategories(pool), [{ id, name: 'Just Fits', sort: 0 }]);
});

test('list still prints a stored id over 200 characters (NEWS-511)', async (t) => {
  const pool = await scratch(t);
  const id = 'a'.repeat(201);
  await addCategory(pool, { id, name: 'Older' });
  const out = io();
  assert.equal(await runCategoriesCli(['list'], pool, out), 0);
  assert.deepEqual(out.lines, [`${id}\tOlder\t0`]);
});

test('the usage shows the local checkout and the docker exec forms (NEWS-328)', async () => {
  const out = io();
  assert.equal(await runCategoriesCli([], {} as Pool, out), 2);
  const printed = out.errors.join('\n').split('\n');
  assert.ok(printed.includes('Usage: npm run categories --prefix mvp/server -- <command>'));
  assert.ok(
    printed.includes('In the container: docker exec -w /app <container> npm run categories --prefix mvp/server -- <command>'),
  );
});
