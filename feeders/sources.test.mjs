// feeders/sources.json: every address a feeder reads has a record, and every feed's record is true (NEWS-551).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { eiaSpec } from './eia/figure.mjs';
import { blsSpec } from './bls/figure.mjs';
import { weatherSpec } from './weather/card.mjs';
import { marketSpec } from './market/card.mjs';
import { placesSpec } from './places/quakes.mjs';
import { watchSpec } from './watch/watch.mjs';
import { isRealDate } from './lib/checks.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { sources, feeds } = JSON.parse(read('./sources.json'));
const byId = new Map(sources.map((s) => [s.id, s]));
const SPECS = [eiaSpec, blsSpec, weatherSpec, marketSpec, placesSpec, watchSpec];

/** The Claude jobs read the web, not one source, and keep their own lists. */
const NOT_FEEDS = ['lib', 'runner'];
/** In use before the records were (Phil, Dec 30, 2026). A feed added later must have settled terms. */
const UNSETTLED_ALLOWED = ['market'];
/** The failure line, and the link in a user agent. */
const OURS = ['https://api.telegram.org/bot', 'https://github.com/philga7/informed-news'];

/** Addresses written in a folder's code, each cut at the first value put into its path. */
function addressesIn(dir) {
	return readdirSync(new URL(`./${dir}/`, import.meta.url))
		.filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs'))
		.flatMap((name) => [...read(`./${dir}/${name}`).matchAll(/https?:\/\/(?:\$\{\w+\}|[\w-])[^\s'"`)]*/g)].map(([url]) => url.replace(/^(https?:\/\/[^/]*\/[^$]*)\$\{.*$/, '$1')))
		.filter((url) => !OURS.includes(url));
}

/** True when `address` begins with a source's own address, or is exactly one of its reader pages. A `${…}` in a host matches any one name. */
function known(address, source) {
	const host = address.replace(/[.*+?^()|[\]\\]/g, '\\$&').replace(/\$\{\w+\}/g, '[\\w-]+');
	return source.links.includes(address) || source.addresses.some((a) => address.startsWith(a) || new RegExp(`^${host}$`).test(a));
}

test('every folder that reads a source is a feed with a record, and the feed says it reports', () => {
	const folders = readdirSync(new URL('.', import.meta.url), { withFileTypes: true })
		.filter((d) => d.isDirectory() && !NOT_FEEDS.includes(d.name))
		.map((d) => d.name);
	assert.deepEqual(folders.sort(), feeds.map((f) => f.id).sort());
	assert.deepEqual(SPECS.map((s) => s.name).sort(), feeds.map((f) => f.id).sort());
	for (const spec of SPECS) assert.equal(spec.reports, true, spec.name);
});

test('every address in a feeder is in the record of one of its sources', () => {
	assert.deepEqual(addressesIn('lib'), [], 'shared code reads no source');
	for (const feed of feeds) {
		const used = addressesIn(feed.id);
		assert.ok(used.length > 0, `${feed.id} names no address`);
		for (const url of used) assert.ok(feed.sources.some((id) => known(url, byId.get(id))), `${feed.id} has ${url}, which is in no record in feeders/sources.json`);
	}
});

test('another address on a known host still needs a record', () => {
	const eia = byId.get('eia');
	assert.equal(known('https://ir.eia.gov/wpsr/psw00.csv', eia), true);
	assert.equal(known('https://www.eia.gov/petroleum/other.json', eia), false);
	assert.equal(known('https://api.bls.gov/publicAPI/v2/surveys', byId.get('bls')), false);
	assert.equal(known('https://${host}.finance.yahoo.com/v8/finance/chart/', byId.get('yahoo-finance')), true);
	assert.equal(known('https://${host}.finance.yahoo.com/v7/', byId.get('yahoo-finance')), false);
});

test('no feed but Market uses a source whose terms are not settled', () => {
	for (const feed of feeds) {
		const open = feed.sources.filter((id) => byId.get(id).audience === 'unsettled');
		if (!UNSETTLED_ALLOWED.includes(feed.id)) assert.deepEqual(open, [], `settle the terms before ${feed.id} goes live`);
	}
});

test('every source record is whole', () => {
	for (const s of sources) {
		for (const key of ['id', 'name', 'publisher']) assert.ok(s[key], `${s.id}.${key}`);
		assert.ok(s.addresses.length > 0, s.id);
		assert.ok(isRealDate(s.checkedOn), `${s.id}.checkedOn`);
		assert.ok(['all', 'admin', 'unsettled'].includes(s.audience), `${s.id}.audience`);
		if (s.audience !== 'unsettled') {
			assert.match(s.termsUrl ?? '', /^https:\/\//, `${s.id}.termsUrl`);
			assert.ok(s.credit, `${s.id}.credit`);
		}
	}
	assert.equal(byId.size, sources.length, 'ids are not repeated');
	assert.deepEqual([...new Set(feeds.flatMap((f) => f.sources))].sort(), [...byId.keys()].sort(), 'every source is used');
});

test("each feed's schedule and agent are the RUNBOOK's", () => {
	// A line may also look up the local model's address.
	const runbook = read('../docs/RUNBOOK.md').replaceAll(' EMBED_URL=$(/opt/informed-news/scripts/embed-url.sh)', '');
	for (const feed of feeds) {
		assert.ok(runbook.includes(`\n${feed.cron} root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/${feed.id}/post.mjs `), `${feed.id}: cron line`);
		assert.ok(runbook.includes(`\`feeders/${feed.id}/post.mjs\` | ${feed.agent} |`), `${feed.id}: agent name`);
	}
});

test('no schedule uses a form the server reads wrongly: a step of 0, or weekday 7 for Sunday', () => {
	for (const { id, cron } of feeds) {
		assert.doesNotMatch(cron, /\/0(\D|$)/, id);
		assert.doesNotMatch(cron.split(' ')[4], /7/, id);
	}
});

test('the server image carries the records', () => {
	assert.match(read('../Dockerfile'), /^COPY feeders\/sources\.json \/app\/feeders\/sources\.json$/m);
});

test('the OSINT job is gone: no token to set and no cron line to add (NEWS-419)', () => {
	assert.doesNotMatch(read('./feeders.env.example'), /OSINT/);
	const cron = [...read('../docs/RUNBOOK.md').matchAll(/```cron\n([\s\S]*?)```/g)].map((m) => m[1]).join('');
	assert.match(cron, /run-checks\.mjs/);
	assert.doesNotMatch(cron, /osint/i);
	assert.deepEqual(readdirSync(new URL('./runner/', import.meta.url)).filter((f) => f.includes('osint')), []);
});

test('the CFP and World events feeds are gone: no token to set and no cron line to add (NEWS-567)', () => {
	assert.doesNotMatch(read('./feeders.env.example'), /CFP|WORLD/);
	const cron = [...read('../docs/RUNBOOK.md').matchAll(/```cron\n([\s\S]*?)```/g)].map((m) => m[1]).join('');
	assert.doesNotMatch(cron, /feeders\/(cfp|world)\//);
});
