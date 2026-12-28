import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function stepBlock(contents, name) {
	const marker = `- name: ${name}`;
	const start = contents.indexOf(marker);
	assert.ok(start !== -1, `missing ${name} step`);
	const next = contents.indexOf('\n      - name:', start + marker.length);
	return next === -1 ? contents.slice(start) : contents.slice(start, next);
}

function configureAndStartStep(contents) {
	return stepBlock(contents, 'Configure and start container');
}

describe('NEWS-109 CI builds and starts the container', () => {
	it('contains the required docker build/start steps in the container job', () => {
		const contents = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

		const requiredSubstrings = [
			'docker build -t informed-news:ci .',
			'image_build_seconds',
			'container_start_seconds',
			'docker compose up -d --wait --no-build',
			'nanobot-mem0',
			'docker network create informed-news-db',
		];
		for (const substring of requiredSubstrings) {
			assert.ok(contents.includes(substring), `missing required substring: ${substring}`);
		}
	});

	it('runs the container build and start only on a push to main', () => {
		const contents = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
		// NEWS-475: the container check is its own job. A job-level if would leave it skipped on
		// pull requests, which the gate job counts as a failure.
		const jobAt = contents.indexOf('\n  container:\n');
		assert.ok(jobAt !== -1, 'missing container job');
		const stepsAt = contents.indexOf('\n    steps:\n', jobAt);
		assert.ok(stepsAt !== -1, 'missing steps list');
		assert.doesNotMatch(
			contents.slice(jobAt, stepsAt),
			/\n\s*if:/,
			'the push condition belongs on the container steps, not the job',
		);
		for (const name of ['Build container image', 'Configure and start container']) {
			const block = stepBlock(contents, name);
			assert.match(block, /^        if: github\.event_name == 'push'$/m);
		}
	});

	it('does not set a time cap on the job or its steps', () => {
		const contents = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
		assert.doesNotMatch(contents, /timeout-minutes/, 'must not set timeout-minutes');
	});

	it('creates the dummy env file with mode 600 before writing contents', () => {
		const block = configureAndStartStep(
			readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'),
		);
		const catWrite = block.indexOf('cat > "$env_file"');
		assert.ok(catWrite !== -1, 'expected cat > "$env_file" in configure step');
		const beforeCat = block.slice(0, catWrite);
		const scopedUmaskWrite = /\(umask 077;\s*cat > "\$env_file"/.test(block);
		const installMode600BeforeCat = /install -m 600/.test(beforeCat);
		assert.ok(
			scopedUmaskWrite || installMode600BeforeCat,
			'expected (umask 077; cat > ...) or install -m 600 before writing the env file',
		);
		assert.doesNotMatch(
			block,
			/\n\s*umask 077\s*\n\s*cat > "\$env_file"/,
			'umask 077 must be scoped to the env file write, not left in effect for the whole step',
		);
		assert.doesNotMatch(
			block,
			/cat > "\$env_file"[\s\S]*EOF[\s\S]*\n\s*umask 077/,
			'umask 077 must not appear after writing the env file',
		);
		assert.doesNotMatch(
			block,
			/cat > "\$env_file"[\s\S]*EOF[\s\S]*\n\s*chmod 600 "\$env_file"/,
			'must not chmod 600 only after writing the env file',
		);
	});

	it('exports INFORMED_NEWS_IMAGE, logs on compose up failure, tears down always', () => {
		const block = configureAndStartStep(
			readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'),
		);
		assert.match(block, /export INFORMED_NEWS_IMAGE=informed-news:ci/);
		assert.ok(block.includes('docker compose logs'), 'must print docker compose logs on failure');
		assert.ok(block.includes('docker compose down'), 'must run docker compose down');
		assert.match(block, /trap[\s\S]*docker compose down/, 'must trap teardown');
	});

	it('prints docker compose logs from the EXIT trap before teardown when the step fails', () => {
		const block = configureAndStartStep(
			readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'),
		);
		const trap = block.indexOf("trap 'status=$?;");
		const logs = block.indexOf('docker compose logs || true');
		const down = block.indexOf('docker compose down || true');
		assert.ok(trap !== -1, 'EXIT trap must record the status');
		assert.ok(logs !== -1 && logs > trap, 'trap must print docker compose logs');
		assert.ok(down !== -1 && down > logs, 'trap must tear down after printing logs');
		assert.match(
			block,
			/if \[ "\$status" -ne 0 \]; then docker compose logs \|\| true; fi/,
		);
		assert.match(block, /curl -fsS http:\/\/127\.0\.0\.1:3001\/healthz/);
	});
});

describe('CI Postgres service image comes from a mirror', () => {
	it('pulls Postgres with pgvector from mirror.gcr.io in CI', () => {
		// NEWS-475: Pre-Release Validation is retired; CI is the only workflow with a Postgres service.
		for (const file of ['.github/workflows/ci.yml']) {
			const contents = readFileSync(join(root, file), 'utf8');
			assert.match(contents, /^ {8}image: mirror\.gcr\.io\/pgvector\/pgvector:1\.0\.0-pg16-trixie$/m, file);
			assert.doesNotMatch(
				contents,
				/^\s*image:\s*["']?(docker\.io\/)?(library\/postgres|postgres|pgvector\/pgvector):/m,
				`${file} pulls from Docker Hub`
			);
		}
	});
});

describe('Dockerfile base images come from a mirror', () => {
	it('pulls every FROM image from mirror.gcr.io and pulls no Dockerfile frontend', () => {
		const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');
		const froms = [...dockerfile.matchAll(/^FROM\s+(\S+)/gim)].map((match) => match[1]);
		assert.deepEqual(froms, [
			'mirror.gcr.io/library/node:22-bookworm-slim',
			'mirror.gcr.io/oven/bun:1.4.3',
			'mirror.gcr.io/library/node:22-bookworm-slim'
		]);
		assert.doesNotMatch(dockerfile, /^#\s*syntax=/im, 'a syntax line pulls a frontend from Docker Hub');
	});
});

describe('CI container start pulls Postgres from a mirror', () => {
	it('sets INFORMED_NEWS_POSTGRES_IMAGE to mirror.gcr.io in the container-start step', () => {
		const contents = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
		assert.match(configureAndStartStep(contents), /export INFORMED_NEWS_POSTGRES_IMAGE=mirror\.gcr\.io\/pgvector\/pgvector:1\.0\.0-pg16-trixie\n/);
		assert.match(configureAndStartStep(contents), /grep -q 'image: mirror\.gcr\.io\/pgvector\/pgvector:1\.0\.0-pg16-trixie'/);
	});
});
