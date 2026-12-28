import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The embed worker's model (NEWS-481). Private stories' text goes to it, so what keeps it private
// and out of the site's way is held here.

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const hasCompose = spawnSync('docker', ['compose', 'version']).status === 0;

function config(args, env = {}) {
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(COMPOSE|INFORMED_NEWS)_/.test(key)),
  );
  const result = spawnSync('docker', ['compose', ...args, 'config', '--format', 'json'], {
    cwd: root,
    env: { ...clean, INFORMED_NEWS_ENV_FILE: 'mvp/.env.example', ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('the model container is private, limited, and apart from the site', { skip: !hasCompose }, () => {
  const { name, services, networks } = config(['-f', 'compose.embed.yaml']);
  assert.equal(name, 'informed-news-embed');
  assert.deepEqual(Object.keys(services), ['embed']);
  const { embed } = services;
  assert.equal(embed.ports, undefined, 'no published port');
  assert.equal(embed.network_mode, undefined);
  assert.equal(embed.env_file, undefined, 'it needs no secrets');
  assert.equal(embed.volumes, undefined);
  assert.deepEqual(Object.keys(embed.networks).sort(), ['live', 'qa']);
  assert.equal(Number(embed.cpus), 1);
  assert.equal(Number(embed.mem_limit), 1024 ** 3);
  assert.equal(embed.oom_score_adj, 1000, 'ended before the site when memory runs out');
  assert.equal(embed.read_only, true);
  assert.deepEqual(embed.cap_drop, ['ALL']);
  for (const network of Object.values(networks)) assert.equal(network.external, true);
});

test("the model joins each site's own embed network, which has no way to the internet", { skip: !hasCompose }, () => {
  const model = config(['-f', 'compose.embed.yaml']);
  for (const [key, project] of [['live', 'informed-news'], ['qa', 'informed-news-qa']]) {
    const site = config(['-p', project]);
    assert.equal(site.networks.embed.name, `${project}-embed`);
    assert.equal(site.networks.embed.internal, true);
    assert.ok('embed' in site.services.app.networks, `${project}: the app is on it`);
    assert.equal(model.networks[key].name, site.networks.embed.name);
    // The site must start without the model.
    assert.ok(!('embed' in site.services));
  }
});

test('the server and the worker agree on the model name, and downloads are pinned', () => {
  const dockerfile = read('embed/Dockerfile');
  const served = read('mvp/server/src/embed/embedClient.ts').match(/SERVED_MODEL = '([^']+)'/)?.[1];
  assert.ok(served);
  assert.ok(dockerfile.includes(served), `embed/Dockerfile serves the model as ${served}`);
  const downloads = dockerfile.match(/^ADD .*/gm) ?? [];
  assert.equal(downloads.length, 2);
  for (const line of downloads) assert.match(line, /--checksum=sha256:[0-9a-f]{64}/);
});

test('going back to Alpine drops the vectors before the extension they need', () => {
  const runbook = read('docs/RUNBOOK.md');
  const table = runbook.indexOf('drop table if exists item_vectors');
  assert.ok(table !== -1 && table < runbook.indexOf('drop extension if exists vector'));
});
