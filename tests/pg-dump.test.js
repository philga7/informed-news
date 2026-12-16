import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const script = join(root, 'scripts/pg-dump.sh');

// The script needs GNU date, so these tests run on Linux (CI and the VPS), not macOS.
// A temp folder with fake `docker` and `curl` on PATH. The fake docker records
// its arguments and working directory, then prints DOCKER_OUT (or exits
// DOCKER_EXIT). The fake curl records each URL and exits CURL_EXIT.
function sandbox() {
	const dir = mkdtempSync(join(tmpdir(), 'informed-news-dump-'));
	const bin = join(dir, 'bin');
	const dest = join(dir, 'backups');
	mkdirSync(bin);
	mkdirSync(dest);
	writeFileSync(
		join(bin, 'docker'),
		`#!/bin/sh
printf '%s\\n' "$*" > "${dir}/docker-args"
pwd > "${dir}/docker-cwd"
if [ -n "\${DOCKER_EXIT:-}" ]; then exit "$DOCKER_EXIT"; fi
printf '%s' "\${DOCKER_OUT-PGDMP-fake-dump}"
`
	);
	writeFileSync(
		join(bin, 'curl'),
		`#!/bin/sh
for a in "$@"; do last=$a; done
printf '%s\\n' "$last" >> "${dir}/curl-urls"
exit "\${CURL_EXIT:-0}"
`
	);
	chmodSync(join(bin, 'docker'), 0o755);
	chmodSync(join(bin, 'curl'), 0o755);
	const run = (args, env = {}, cwd = dir) =>
		spawnSync(script, args, {
			cwd,
			encoding: 'utf8',
			env: {
				PATH: `${bin}:${process.env.PATH}`,
				HOME: dir,
				PG_DUMP_TEST_DATE: '2026-12-16',
				...env
			}
		});
	const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
	const pings = () => read('curl-urls').split('\n').filter(Boolean);
	return { dir, dest, run, read, pings };
}

const dumps = (dest) => readdirSync(dest).filter((f) => /^informed-news-.*\.dump$/.test(f)).sort();

describe('NEWS-224 and NEWS-428 nightly pg_dump', () => {
	it('refuses to run without a directory', () => {
		const { run } = sandbox();
		const result = run([]);
		assert.equal(result.status, 64);
		assert.match(result.stderr, /usage: scripts\/pg-dump\.sh DIRECTORY/);
	});

	it('refuses a missing directory and writes no dump file', () => {
		const { dir, run } = sandbox();
		const missing = join(dir, 'does-not-exist');
		const result = run([missing]);
		assert.equal(result.status, 66);
		assert.match(result.stderr, /backup directory does not exist/);
		assert.equal(existsSync(missing), false);
	});

	it('writes a compressed custom-format dump of the live database from the checkout', () => {
		const { dest, run, read } = sandbox();
		const result = run([dest]);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(dumps(dest), ['informed-news-2026-12-16.dump']);
		assert.equal(readFileSync(join(dest, 'informed-news-2026-12-16.dump'), 'utf8'), 'PGDMP-fake-dump');
		assert.equal(
			read('docker-args').trim(),
			'compose exec -T postgres pg_dump -U informed_news -Fc --no-owner --no-acl informed_news'
		);
		assert.equal(read('docker-cwd').trim(), root);
		assert.match(result.stdout, /dump ok: informed-news-2026-12-16\.dump .*kept 1, removed 0/);
		assert.deepEqual(readdirSync(dest).filter((f) => f.includes('.partial.')), []);
	});

	it('accepts a relative directory, even with CDPATH exported', () => {
		const { dir, dest, run } = sandbox();
		const result = run(['backups'], { CDPATH: `.:${dir}` }, dir);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(dumps(dest), ['informed-news-2026-12-16.dump']);
	});

	it('keeps nothing when pg_dump fails, and prunes nothing', () => {
		const { dest, run } = sandbox();
		writeFileSync(join(dest, 'informed-news-2026-01-01.dump'), 'PGDMP-old');
		const result = run([dest], { DOCKER_EXIT: '3' });
		assert.equal(result.status, 3);
		assert.deepEqual(readdirSync(dest), ['informed-news-2026-01-01.dump']);
	});

	it('refuses output that is not a custom-format dump', () => {
		const { dest, run } = sandbox();
		const result = run([dest], { DOCKER_OUT: '' });
		assert.equal(result.status, 65);
		assert.match(result.stderr, /not a pg_dump custom-format file/);
		assert.deepEqual(readdirSync(dest), []);
	});

	it('keeps 14 daily dumps and Sunday dumps for 8 weeks, and touches no other file', () => {
		const { dest, run } = sandbox();
		// Every day from 2026-10-01 to 2026-12-15, plus files the script must not touch.
		for (let t = Date.UTC(2026, 9, 1); t <= Date.UTC(2026, 11, 15); t += 86_400_000) {
			const day = new Date(t).toISOString().slice(0, 10);
			writeFileSync(join(dest, `informed-news-${day}.dump`), 'PGDMP-old');
		}
		const others = ['informed-news-2026-01-01.sql', 'informed-news-latest.dump', 'notes.txt', 'informed-news-2026-02-30.dump'];
		for (const f of others) writeFileSync(join(dest, f), 'x');

		const result = run([dest]);
		assert.equal(result.status, 0, result.stderr);

		const daily = [];
		for (let d = 3; d <= 16; d++) daily.push(`informed-news-2026-12-${String(d).padStart(2, '0')}.dump`);
		// Sundays from 2026-10-22 (today - 55 days) up to 2026-12-02.
		const sundays = ['2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'].map(
			(d) => `informed-news-${d}.dump`
		);
		assert.deepEqual(dumps(dest).filter((f) => !others.includes(f)), [...sundays, ...daily].sort());
		for (const f of others) assert.ok(existsSync(join(dest, f)), `${f} kept`);
		assert.match(result.stdout, /kept 20, removed 57/);
	});

	it('pings start and success when a healthcheck URL is in the env file', () => {
		const { dir, dest, run, pings } = sandbox();
		const env = join(dir, 'backup.env');
		writeFileSync(env, 'OTHER=1\nPG_DUMP_HEALTHCHECK_URL="https://hc-ping.example/uuid/"\n');
		const result = run([dest], { PG_DUMP_ENV_FILE: env });
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(pings(), ['https://hc-ping.example/uuid/start', 'https://hc-ping.example/uuid']);
	});

	it('pings the exit code when the dump fails', () => {
		const { dest, run, pings } = sandbox();
		const result = run([dest], { PG_DUMP_HEALTHCHECK_URL: 'https://hc-ping.example/uuid', DOCKER_EXIT: '2' });
		assert.equal(result.status, 2);
		assert.deepEqual(pings(), ['https://hc-ping.example/uuid/start', 'https://hc-ping.example/uuid/2']);
	});

	it('pings a failure for a missing directory', () => {
		const { dir, run, pings } = sandbox();
		const result = run([join(dir, 'nope')], { PG_DUMP_HEALTHCHECK_URL: 'https://hc-ping.example/uuid' });
		assert.equal(result.status, 66);
		assert.deepEqual(pings(), ['https://hc-ping.example/uuid/start', 'https://hc-ping.example/uuid/66']);
	});

	it('still backs up when the ping fails, and never runs the env file as code', () => {
		const { dir, dest, run } = sandbox();
		const env = join(dir, 'backup.env');
		writeFileSync(env, `touch ${join(dir, 'ran')}\nPG_DUMP_HEALTHCHECK_URL=https://hc-ping.example/uuid\n`);
		const result = run([dest], { PG_DUMP_ENV_FILE: env, CURL_EXIT: '7' });
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stderr, /healthcheck ping failed/);
		assert.deepEqual(dumps(dest), ['informed-news-2026-12-16.dump']);
		assert.equal(existsSync(join(dir, 'ran')), false);
	});

	it('sends no ping without a URL, and refuses an unreadable env file', () => {
		const { dir, dest, run, pings } = sandbox();
		assert.equal(run([dest]).status, 0);
		assert.deepEqual(pings(), []);
		const result = run([dest], { PG_DUMP_ENV_FILE: join(dir, 'missing.env') });
		assert.equal(result.status, 66);
		assert.match(result.stderr, /env file is not readable/);
	});

	it('stops before dumping or pruning when the date cannot be worked out', () => {
		const { dest, run, read } = sandbox();
		const files = ['informed-news-2026-12-10.dump', 'informed-news-2026-12-15.dump'];
		for (const f of files) writeFileSync(join(dest, f), 'PGDMP-old');
		for (const bad of ['2026-02-30', 'yesterday']) {
			const result = run([dest], { PG_DUMP_TEST_DATE: bad });
			assert.equal(result.status, 64, bad);
			assert.match(result.stderr, /cannot work out dates/);
			assert.deepEqual(readdirSync(dest).sort(), files);
			assert.equal(read('docker-args'), '');
		}
	});

	it('keeps the dump exit code when the failure ping also fails', () => {
		const { dest, run } = sandbox();
		const result = run([dest], { PG_DUMP_HEALTHCHECK_URL: 'https://hc-ping.example/uuid', DOCKER_EXIT: '2', CURL_EXIT: '7' });
		assert.equal(result.status, 2);
	});

	it('runs compose from the checkout when called by a relative path from elsewhere', () => {
		const { dir, dest, run, read } = sandbox();
		const result = spawnSync('sh', ['-c', `cd "${root}/docs" && ../scripts/pg-dump.sh "${dest}"`], {
			encoding: 'utf8',
			env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, PG_DUMP_TEST_DATE: '2026-12-16' }
		});
		assert.equal(result.status, 0, result.stderr);
		assert.equal(read('docker-cwd').trim(), root);
	});

	it('clears partial files a day old and leaves fresh ones', () => {
		const { dest, run } = sandbox();
		const old = join(dest, 'informed-news-2026-12-14.dump.partial.abc123');
		const fresh = join(dest, 'informed-news-2026-12-16.dump.partial.def456');
		writeFileSync(old, 'x');
		writeFileSync(fresh, 'x');
		const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
		utimesSync(old, twoDaysAgo, twoDaysAgo);
		assert.equal(run([dest]).status, 0);
		assert.equal(existsSync(old), false);
		assert.equal(existsSync(fresh), true);
	});

	it('reads the healthcheck URL from an env file with CRLF line ends and trailing spaces', () => {
		const { dir, dest, run, pings } = sandbox();
		const env = join(dir, 'backup.env');
		writeFileSync(env, 'PG_DUMP_HEALTHCHECK_URL=https://hc-ping.example/uuid  \r\n');
		assert.equal(run([dest], { PG_DUMP_ENV_FILE: env }).status, 0);
		assert.deepEqual(pings(), ['https://hc-ping.example/uuid/start', 'https://hc-ping.example/uuid']);
	});

	it('picks no VPS path itself, and the RUNBOOK names the dump and the cron', () => {
		const text = readFileSync(script, 'utf8');
		assert.doesNotMatch(text, /\/var\/backups/);
		assert.doesNotMatch(text, /\/opt\/informed-news/);
		const runbook = readFileSync(join(root, 'docs/RUNBOOK.md'), 'utf8');
		assert.match(runbook, /informed-news-YYYY-MM-DD\.dump/);
		assert.match(runbook, /PG_DUMP_ENV_FILE=\/etc\/informed-news\/backup\.env/);
		assert.doesNotMatch(runbook, /Do not install the cron/);
	});
});
