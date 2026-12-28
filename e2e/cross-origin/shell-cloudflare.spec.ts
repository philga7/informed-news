import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Request } from '@playwright/test';
import { E2E_XO_RUN_FILE } from '../stack/config.mjs';

// NEWS-423: the static shell on one origin, the API on another (start-cross-origin.mjs), as on
// news.informedcrew.com and news-api.informedcrew.com. Nothing here is mocked: sign-in, Home,
// a story page and live push all go to the real API with the session cookie.

type Run = { email: string; password: string; token: string; storyId: string; storyTitle: string; apiOrigin: string; shellOrigin: string };
const run = (): Run => JSON.parse(readFileSync(E2E_XO_RUN_FILE, 'utf8')) as Run;

test.describe.configure({ mode: 'serial' });

/** Every /api request the page makes, kept for checks after the steps. */
function recordApiCalls(page: Page): Request[] {
	const calls: Request[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/api')) calls.push(request);
	});
	return calls;
}

/**
 * Content-Security-Policy violations (NEWS-430): the browser's `securitypolicyviolation`
 * events, kept on the page, plus Chromium's console reports. There must be none.
 */
async function recordCspViolations(page: Page): Promise<() => Promise<string[]>> {
	const logged: string[] = [];
	page.on('console', (message) => {
		if (/Content Security Policy/i.test(message.text())) logged.push(message.text());
	});
	await page.addInitScript(() => {
		const store = ((window as unknown as { __csp?: string[] }).__csp ??= []);
		document.addEventListener('securitypolicyviolation', (event) =>
			store.push(`${event.violatedDirective} ${event.blockedURI}`),
		);
	});
	return async () => [
		...logged,
		...(await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])),
	];
}

const chip = (page: Page) => page.locator('[data-header-slot="live"] button');

test('a deep link and the old Brief address load the static shell (SPA fallback)', async ({ page }) => {
	const { storyId, apiOrigin } = run();
	const calls = recordApiCalls(page);
	const violations = await recordCspViolations(page);
	const response = await page.goto(`/shell/story/${encodeURIComponent(storyId)}`);
	expect(response?.status()).toBe(200);
	await expect(page.locator('meta[http-equiv="content-security-policy"]')).toHaveCount(1);
	await expect(page.getByRole('link', { name: /sign in/i }).first()).toBeVisible();
	await page.goto('/brief');
	await expect(page).toHaveURL(/\/shell\/topics/);
	expect(calls.length).toBeGreaterThan(0);
	expect(calls.map((call) => new URL(call.url()).origin)).toEqual(calls.map(() => apiOrigin));
	expect(await violations()).toEqual([]);
});

test('the policy is enforced: a call to another origin is blocked and reported', async ({ page }) => {
	const violations = await recordCspViolations(page);
	await page.goto('/shell/topics');
	await expect(page.locator('meta[http-equiv="content-security-policy"]')).toHaveCount(1);
	await page.evaluate(() => fetch('https://elsewhere.example.invalid/x').catch(() => undefined));
	await expect.poll(async () => (await violations()).some((v) => /connect-src/.test(v))).toBe(true);
});

test('signing in on the shell sets the session on the API name; Home, live push and a story page work', async ({
	page,
}) => {
	const { email, password, token, storyId, storyTitle, apiOrigin } = run();
	const calls = recordApiCalls(page);
	const violations = await recordCspViolations(page);

	await page.goto('/shell/sign-in');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	// A new account follows nothing, so Home sends it to the first-run picker (NEWS-458). Follow
	// this run's story there: What's moving lists a story only for someone who follows it.
	await expect(page).toHaveURL(/\/shell\/welcome$/);
	await page.getByRole('checkbox', { name: storyTitle }).check();
	await page.getByRole('button', { name: 'Follow 1 and go to Home' }).click();
	await expect(page).toHaveURL(/\/shell$/);
	// Wait for the stream: leaving while it opens cuts a call whose headers the last check reads.
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');

	// Home reads the dashboard across origins and opens the stream with the cookie.
	await page.goto('/');
	await expect(chip(page)).toHaveAccessibleName('Live updates: LIVE');
	const feed = page.locator('[data-area="moving"]');
	await expect(feed).toContainText(storyTitle);
	// With a followed story the feed starts on Yours, which leaves out Breaking about no story.
	await feed.getByRole('button', { name: 'All', exact: true }).click();

	// Live push: an agent posts a Breaking item; Home hears it over the cross-origin stream.
	const posted = await fetch(`${apiOrigin}/api/ingest`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			kind: 'breaking',
			id: `${storyId}-b1`,
			occurredAt: new Date(Date.now() - 1_000).toISOString(),
			headline: 'Pushed across origins',
			label: 'reported',
		}),
	});
	expect(posted.status).toBeLessThan(300);
	const pill = feed.getByRole('button', { name: 'Show 1 new row' });
	await expect(pill).toBeVisible({ timeout: 15_000 });
	await pill.click();
	await expect(feed.getByRole('listitem').first()).toContainText('Pushed across origins');

	// A story page opened as a fresh load (a deep link) reads its timeline with the cookie, and
	// its read place goes back as a credentialed PUT (a preflighted cross-origin write).
	const marker = page.waitForResponse(
		(response) => response.url().endsWith('/read-marker') && response.request().method() === 'PUT',
	);
	await page.goto(`/shell/story/${encodeURIComponent(storyId)}`);
	expect((await marker).status()).toBeLessThan(300);
	await expect(page.getByRole('heading', { name: storyTitle })).toBeVisible();
	await expect(page.getByRole('article').getByText('Harbour reopens after the storm')).toBeVisible();

	// Every call went to the API's origin, and every one after sign-in carried the session.
	expect(calls.map((call) => new URL(call.url()).origin)).toEqual(calls.map(() => apiOrigin));
	const signIn = calls.findIndex((call) => call.url().endsWith('/api/login'));
	expect(signIn).toBeGreaterThanOrEqual(0);
	const after = calls.slice(signIn + 1);
	expect(after.some((call) => call.url().includes('/api/stream'))).toBe(true);
	for (const call of after) {
		expect((await call.allHeaders()).cookie ?? '', call.url()).toContain('mvp_session=');
	}
	expect(await violations()).toEqual([]);
});
