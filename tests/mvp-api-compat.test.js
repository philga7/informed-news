import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function compatRow(doc, method, path) {
	const row = doc.split('\n').find((line) => line.startsWith(`| ${method} | \`${path}\``));
	assert.ok(row, `expected a ${method} ${path} row`);
	return row;
}

describe('NEWS-43 MVP API compat surface', () => {
	it('keeps health and session-gated article/fetch/classify routes in the server', () => {
		const src = readFileSync(join(root, 'mvp/server/src/app.ts'), 'utf8');
		assert.match(src, /app\.get\('\/health'/);
		assert.match(src, /status:\s*'ok'/);
		assert.match(src, /app:\s*'mvp-server'/);
		assert.match(src, /app\.get\('\/api\/articles'/);
		assert.match(src, /app\.get\('\/api\/articles\/:id'/);
		assert.match(src, /app\.post\('\/api\/fetch'/);
		assert.match(src, /app\.post\('\/api\/classify'/);
		assert.match(src, /app\.post\('\/api\/classify\/:id'/);
		assert.match(src, /app\.get\('\/api\/radar'/);
		assert.match(src, /app\.get\('\/api\/brief\/membership'/);
		assert.match(src, /app\.post\('\/api\/brief\/accept'/);
		assert.match(src, /app\.post\('\/api\/brief\/unaccept'/);
		assert.match(src, /app\.post\('\/api\/brief\/seed'/);
		assert.match(src, /app\.post\('\/api\/brief\/track'/);
		assert.match(src, /app\.post\('\/api\/brief\/untrack'/);
		assert.match(src, /app\.get\('\/api\/brief\/tracked'/);
		assert.match(src, /app\.post\('\/api\/brief\/tracked\/ack'/);
		assert.match(src, /app\.get\('\/api\/brief\/mutes'/);
		assert.match(src, /app\.post\('\/api\/brief\/mutes'/);
		assert.match(src, /app\.delete\('\/api\/brief\/mutes\/:id'/);
		assert.match(src, /app\.get\('\/api\/topics'/);
		assert.match(src, /app\.post\('\/api\/topics'/);
		assert.match(src, /app\.patch\('\/api\/topics\/:id'/);
		assert.match(src, /app\.delete\('\/api\/topics\/:id'/);
		assert.match(src, /app\.get\('\/api\/feedback'/);
		assert.match(src, /app\.post\('\/api\/feedback'/);
		assert.match(src, /app\.patch\('\/api\/feedback\/:id'/);
		assert.match(src, /app\.delete\('\/api\/feedback\/:id'/);
		assert.match(src, /app\.get\('\/api\/triage\/filtered'/);
		assert.match(src, /app\.post\('\/api\/brief\/stories\/:articleId\/less-like-this'/);
		assert.match(src, /app\.post\('\/api\/brief\/stories\/:articleId\/remove'/);
		assert.match(src, /hiddenMutedCount/);
		assert.match(src, /requireApiSession/);
		assert.match(src, /createKiteBriefRouter/);
	});

	it('names the brief adapter and routes modules without Kite', () => {
		const services = join(root, 'mvp/server/src/services');
		assert.equal(existsSync(join(services, 'briefAdapter.ts')), true);
		assert.equal(existsSync(join(services, 'briefRoutes.ts')), true);
		assert.equal(existsSync(join(services, 'briefAdapter.test.ts')), true);
		assert.equal(existsSync(join(services, 'kiteBriefAdapter.ts')), false);
		assert.equal(existsSync(join(services, 'kiteBriefAdapter.test.ts')), false);
		assert.equal(existsSync(join(services, 'kiteBriefRoutes.ts')), false);

		const serverPkg = JSON.parse(readFileSync(join(root, 'mvp/server/package.json'), 'utf8'));
		assert.match(serverPkg.scripts.test, /src\/services\/briefAdapter\.test\.ts/);
		assert.equal(serverPkg.scripts.test.includes('kiteBrief'), false);

		for (const rel of [
			'mvp/server/src/services/index.ts',
			'mvp/server/src/services/briefRoutes.ts',
			'mvp/server/src/services/briefAdapter.test.ts',
			'mvp/server/src/services/briefFullStories.ts',
			'mvp/server/src/app.test.ts',
		]) {
			const text = readFileSync(join(root, rel), 'utf8');
			assert.equal(/kiteBriefAdapter|kiteBriefRoutes/.test(text), false, rel);
		}
	});

	it('default npm run dev still starts mvp/server with the shell', () => {
		const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
		assert.match(pkg.scripts.dev, /npm run server/);
		assert.match(pkg.scripts.dev, /npm run shell/);
		assert.match(pkg.scripts.server, /mvp\/server/);
	});

	it('documents the frozen compat surface', () => {
		const doc = readFileSync(join(root, 'docs/MVP_API_COMPAT.md'), 'utf8');
		assert.match(doc, /GET \| `\/health`/);
		assert.match(doc, /GET \| `\/api\/articles`/);
		assert.match(doc, /POST \| `\/api\/fetch`/);
		assert.match(doc, /POST \| `\/api\/classify`/);
		assert.match(doc, /GET \| `\/api\/radar`/);
		assert.match(doc, /GET \| `\/api\/brief\/membership`/);
		assert.match(doc, /POST \| `\/api\/brief\/accept`/);
		assert.match(doc, /POST \| `\/api\/brief\/unaccept`/);
		assert.match(doc, /POST \| `\/api\/brief\/seed`/);
		assert.match(doc, /POST \| `\/api\/brief\/track`/);
		assert.match(doc, /POST \| `\/api\/brief\/untrack`/);
		assert.match(doc, /GET \| `\/api\/brief\/tracked`/);
		assert.match(doc, /POST \| `\/api\/brief\/tracked\/ack`/);
		assert.match(doc, /GET \| `\/api\/brief\/mutes`/);
		assert.match(doc, /POST \| `\/api\/brief\/mutes`/);
		assert.match(doc, /DELETE \| `\/api\/brief\/mutes\/:id`/);
		assert.match(doc, /GET \| `\/api\/topics`/);
		assert.match(doc, /POST \| `\/api\/topics`/);
		assert.match(doc, /PATCH \| `\/api\/topics\/:id`/);
		assert.match(doc, /DELETE \| `\/api\/topics\/:id`/);
		assert.match(doc, /GET \| `\/api\/feedback`/);
		assert.match(doc, /POST \| `\/api\/feedback`/);
		assert.match(doc, /PATCH \| `\/api\/feedback\/:id`/);
		assert.match(doc, /DELETE \| `\/api\/feedback\/:id`/);
		assert.match(doc, /GET \| `\/api\/triage\/filtered`/);
		assert.match(doc, /POST \| `\/api\/brief\/stories\/:articleId\/less-like-this`/);
		assert.match(doc, /POST \| `\/api\/brief\/stories\/:articleId\/remove`/);
		assert.match(doc, /filteredOut/);
		assert.match(doc, /hiddenMutedCount/);
		assert.match(doc, /muted/);
		assert.match(doc, /pendingUpdate/);
		assert.match(doc, /Session/);
		assert.match(doc, /CFP/);
		assert.match(doc, /NEWS-46/);
	});

	it('retires xcancel ingest and points X history at birdclaw (NEWS-123)', () => {
		const doc = readFileSync(join(root, 'docs/MVP_API_COMPAT.md'), 'utf8');
		const fetchRow = compatRow(doc, 'POST', '/api/fetch');
		assert.doesNotMatch(fetchRow, /optional xcancel/i);
		assert.doesNotMatch(fetchRow, /`xcancel`/);
		assert.match(doc, /birdclaw/i);
		assert.match(doc, /NEWS-123/);
		assert.doesNotMatch(doc, /Empty `XCANCEL_PROFILES`/);

		const envExample = readFileSync(join(root, 'mvp/.env.example'), 'utf8');
		assert.doesNotMatch(envExample, /XCANCEL_/);
		assert.doesNotMatch(envExample, /x-profiles/i);

		assert.equal(
			existsSync(join(root, 'mvp/server/src/services/xcancelFetch.ts')),
			false,
		);
		assert.equal(existsSync(join(root, 'mvp/data/x-profiles.example.json')), false);
	});

	it('marks the Radar / claims / accept / track rows parked and refresh as tracked-sync free (NEWS-91)', () => {
		const doc = readFileSync(join(root, 'docs/MVP_API_COMPAT.md'), 'utf8');
		const rowFor = (method, path) => compatRow(doc, method, path);
		for (const [method, path] of [
			['GET', '/api/claims/radar'],
			['GET', '/api/radar'],
			['POST', '/api/claims/accept'],
			['POST', '/api/claims/review/dismiss'],
			['GET', '/api/claims/tracked'],
			['GET', '/api/brief/membership'],
			['POST', '/api/brief/accept'],
			['POST', '/api/brief/track'],
			['GET', '/api/brief/tracked'],
			['POST', '/api/claims/enrich'],
		]) {
			assert.match(rowFor(method, path), /Parked/, `${method} ${path} should be marked Parked`);
		}
		assert.match(rowFor('POST', '/api/fetch'), /no longer syncs tracked stories/);
	});

	it('parks story Unaccept and documents seeds on the topic Brief (NEWS-98)', () => {
		const doc = readFileSync(join(root, 'docs/MVP_API_COMPAT.md'), 'utf8');
		const rowFor = (method, path) => compatRow(doc, method, path);
		assert.match(rowFor('POST', '/api/brief/unaccept'), /\*\*Parked \(no UI, NEWS-98\)\.\*\* Server-only: no Kite proxy/);
		assert.match(rowFor('POST', '/api/brief/seed'), /topicId/);
		assert.doesNotMatch(rowFor('POST', '/api/brief/seed'), /acceptedClusterIds/);
		assert.match(rowFor('POST', '/api/brief/stories/:articleId/remove'), /not_a_seed/);
		assert.doesNotMatch(doc, /Kite still proxies[^\n]*\/api\/brief\/unaccept/);
	});

	it('README points operators at the compat doc', () => {
		const readme = readFileSync(join(root, 'README.md'), 'utf8');
		assert.match(readme, /docs\/MVP_API_COMPAT\.md/);
		assert.match(readme, /GET \/health/);
	});
});
