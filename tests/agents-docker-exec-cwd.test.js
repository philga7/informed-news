import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

// Decision history keeps the command as it was written. NEWS-284 leaves it, same as NEWS-282.
const HISTORY = new Set(['docs/DECISIONS.md']);

const AGENTS_PREFIX = 'npm run agents --prefix mvp/server';
const EXEC_WORKDIR = '/app';
const PREFIX = 'mvp/server';

/** Last WORKDIR in the final image stage. `docker exec` starts there. */
function runtimeWorkdir(dockerfile) {
  const stages = dockerfile.split(/^FROM /m).slice(1);
  const finalStage = stages.at(-1);
  assert.ok(finalStage, 'Dockerfile has a runtime stage');
  const workdirs = [...finalStage.matchAll(/^WORKDIR\s+(\S+)\s*$/gm)].map((match) => match[1]);
  assert.ok(workdirs.length > 0, 'runtime stage names a WORKDIR');
  return workdirs.at(-1);
}

function imagePathToRepo(imagePath) {
  const rel = imagePath.replace(/^\/app\/?/, '');
  return join(root, rel);
}

function operatorDocs() {
  const docs = readdirSync(join(root, 'docs'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => join('docs', name))
    .filter((rel) => !HISTORY.has(rel));
  docs.push('mvp/.env.example');
  return docs;
}

function paragraphs(text) {
  return text.split(/\n\s*\n/);
}

test('documented agents command names a working directory docker exec can run', () => {
  const imageCwd = runtimeWorkdir(readFileSync(join(root, 'Dockerfile'), 'utf8'));
  assert.equal(imageCwd, '/app/mvp/server');

  // --prefix from the image's default exec directory looks one level too deep.
  const nested = imagePathToRepo(`${imageCwd}/${PREFIX}/package.json`);
  assert.equal(existsSync(nested), false);

  // -w /app plus the same --prefix is the copy of mvp/server/package.json in the image.
  const atApp = imagePathToRepo(`${EXEC_WORKDIR}/${PREFIX}/package.json`);
  assert.equal(existsSync(atApp), true);
  assert.notEqual(EXEC_WORKDIR, imageCwd);

  const hits = [];
  for (const rel of operatorDocs()) {
    const text = readFileSync(join(root, rel), 'utf8');
    for (const para of paragraphs(text)) {
      if (!para.includes(AGENTS_PREFIX)) continue;
      hits.push(rel);
      assert.match(
        para,
        /docker exec -w \/app(?![\w/])/,
        `${rel} shows \`${AGENTS_PREFIX}\` with no \`docker exec -w /app\` (image cwd is ${imageCwd})`,
      );
    }
  }

  assert.ok(
    hits.some((rel) => rel === 'docs/INGEST.md'),
    'docs/INGEST.md Agents section and the INGEST_TOKEN cut-over show the command',
  );
  const ingestHits = hits.filter((rel) => rel === 'docs/INGEST.md').length;
  assert.ok(ingestHits >= 2, `INGEST.md has the command in the Agents section and the cut-over (saw ${ingestHits})`);
  assert.ok(hits.includes('mvp/.env.example'), 'mvp/.env.example shows the command');

  const fromCheckout = spawnSync('npm', ['pkg', 'get', 'scripts.agents', '--prefix', PREFIX], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(fromCheckout.status, 0, fromCheckout.stderr);
  assert.match(fromCheckout.stdout, /dist\/cli\/agents\.js/);

  // Production-like tree: /app is the repo root in the image, and exec starts in mvp/server.
  const scratch = mkdtempSync(join(tmpdir(), 'agents-cwd-'));
  try {
    const app = join(scratch, 'app');
    mkdirSync(join(app, PREFIX), { recursive: true });
    writeFileSync(join(app, 'package.json'), '{ "name": "informed-news", "private": true }\n');
    cpSync(join(root, 'mvp/server/package.json'), join(app, PREFIX, 'package.json'));

    const fromApp = spawnSync('npm', ['pkg', 'get', 'scripts.agents', '--prefix', PREFIX], {
      cwd: app,
      encoding: 'utf8',
    });
    assert.equal(fromApp.status, 0, fromApp.stderr);
    assert.match(fromApp.stdout, /dist\/cli\/agents\.js/);

    const fromImageCwd = spawnSync('npm', ['pkg', 'get', 'scripts.agents', '--prefix', PREFIX], {
      cwd: join(app, PREFIX),
      encoding: 'utf8',
    });
    const err = `${fromImageCwd.stderr}\n${fromImageCwd.stdout}`;
    assert.notEqual(fromImageCwd.status, 0, err);
    assert.match(err, /ENOENT/);
    assert.match(err, /mvp\/server\/mvp\/server\/package\.json/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('the accounts command in operator docs and .env.example names the docker exec directory', () => {
  const command = 'npm run users --prefix mvp/server';
  const hits = [];
  for (const rel of operatorDocs()) {
    for (const para of paragraphs(readFileSync(join(root, rel), 'utf8'))) {
      if (!para.includes(command)) continue;
      hits.push(rel);
      assert.match(para, /docker exec -w \/app(?![\w/])/, `${rel} shows \`${command}\` with no \`docker exec -w /app\``);
    }
  }
  assert.ok(hits.includes('mvp/.env.example'), 'mvp/.env.example shows the command');
});

// NEWS-501: places the checks above miss. Another paragraph in the same file, or the bare
// `npm run <script> --` form, would not be seen by them.
test('the last copyable operator commands name the package and the docker exec directory (NEWS-501)', () => {
  const places = [
    ['docs/INGEST.md', "Agents can't create categories", 'categories', '-- list'],
    ['docs/INGEST.md', '- **Refused** (exit 1, nothing changed)', 'agents', '-- claim --name <name>'],
    ['docs/INGEST.md', "makes another agent the story's creator", 'checks', '-- reassign <story id> --to <agent name>'],
    ['feeders/feeders.env.example', '# One ingest agent token per feeder', 'agents', '-- add --name "<Feeder name>"'],
  ];
  for (const [rel, start, script, args] of places) {
    const para = paragraphs(readFileSync(join(root, rel), 'utf8')).find((p) => p.includes(start));
    assert.ok(para, `${rel} has the paragraph with "${start}"`);
    const command = `npm run ${script} --prefix ${PREFIX} ${args}`;
    const inContainer = `docker exec -w ${EXEC_WORKDIR} <container> ${command}`;
    assert.ok(para.includes(inContainer), `${rel} shows the docker exec form of \`${command}\``);
    // The docker exec form contains the plain one, so look for the plain one without it.
    assert.ok(para.replaceAll(inContainer, '').includes(command), `${rel} shows \`${command}\``);
    assert.doesNotMatch(para, new RegExp(`npm run ${script} -- (claim|add|list|reassign)`), `${rel} still shows the command with no --prefix`);
  }
});

// NEWS-239: the runner and OSINT job bullets, and any other bare form in the two operator docs.
test('INGEST and RUNBOOK never show an operator command without its package (NEWS-239)', () => {
  for (const rel of ['docs/INGEST.md', 'docs/RUNBOOK.md']) {
    const bare = readFileSync(join(root, rel), 'utf8').match(/npm run (agents|checks|categories|users|vectors)(:dev)? -- [^`]*/g) ?? [];
    assert.deepEqual(bare, [], `${rel} shows a command with no --prefix ${PREFIX}`);
  }
  const runbook = readFileSync(join(root, 'docs/RUNBOOK.md'), 'utf8');
  for (const name of ['Claude runner', 'OSINT feeder']) {
    const command = `docker exec -w ${EXEC_WORKDIR} informed-news-app-1 npm run agents --prefix ${PREFIX} -- add --name "${name}"`;
    assert.ok(runbook.includes(command), `docs/RUNBOOK.md mints "${name}" with the docker exec form`);
  }
});
