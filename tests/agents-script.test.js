import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const pkg = JSON.parse(readFileSync(new URL('../mvp/server/package.json', import.meta.url), 'utf8'));

test('`npm run agents` runs compiled JS, so it works where tsx is not installed', () => {
  assert.equal(pkg.scripts.agents, 'node dist/cli/agents.js');
  assert.ok(!/\btsx\b/.test(pkg.scripts.agents));
});

test('`agents:dev` runs the TypeScript source without a build', () => {
  assert.equal(pkg.scripts['agents:dev'], 'tsx src/cli/agents.ts');
});

test('`npm run users` runs compiled JS, so it works where tsx is not installed', () => {
  assert.equal(pkg.scripts.users, 'node dist/cli/users.js');
  assert.ok(!/\btsx\b/.test(pkg.scripts.users));
});

test('`users:dev` runs the TypeScript source without a build', () => {
  assert.equal(pkg.scripts['users:dev'], 'tsx src/cli/users.ts');
});

test('tsx stays a devDependency (the production image omits it)', () => {
  assert.ok(pkg.devDependencies.tsx);
  assert.ok(!pkg.dependencies.tsx);
});

test('`npm run checks` runs compiled JS, so it works where tsx is not installed (NEWS-400)', () => {
  assert.equal(pkg.scripts.checks, 'node dist/cli/checks.js');
  assert.ok(!/\btsx\b/.test(pkg.scripts.checks));
});

test('`checks:dev` runs the TypeScript source without a build (NEWS-400)', () => {
  assert.equal(pkg.scripts['checks:dev'], 'tsx src/cli/checks.ts');
});

test('`npm run categories` runs compiled JS, so it works where tsx is not installed (NEWS-406)', () => {
  assert.equal(pkg.scripts.categories, 'node dist/cli/categories.js');
  assert.ok(!/\btsx\b/.test(pkg.scripts.categories));
});

test('`categories:dev` runs the TypeScript source without a build (NEWS-406)', () => {
  assert.equal(pkg.scripts['categories:dev'], 'tsx src/cli/categories.ts');
});

test('`npm run vectors` runs compiled JS, and `vectors:dev` the TypeScript source (NEWS-481)', () => {
  assert.equal(pkg.scripts.vectors, 'node dist/cli/vectors.js');
  assert.equal(pkg.scripts['vectors:dev'], 'tsx src/cli/vectors.ts');
});

test('`npm run qa-seed` runs compiled JS, and `qa-seed:dev` the TypeScript source (NEWS-351)', () => {
  assert.equal(pkg.scripts['qa-seed'], 'node dist/cli/qaSeed.js');
  assert.equal(pkg.scripts['qa-seed:dev'], 'tsx src/cli/qaSeed.ts');
});
