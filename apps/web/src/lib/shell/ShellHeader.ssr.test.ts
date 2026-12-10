// @vitest-environment node
import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ShellHeader from './ShellHeader.svelte';

// NEWS-372: the server runs in UTC. The header must not print a UTC clock time in the
// server-rendered page, which the browser then swaps for the viewer's zone.
const STORIES_AT = '2026-12-10T13:05:00.000Z';

describe('ShellHeader server render (NEWS-372)', () => {
	const savedTz = process.env.TZ;
	beforeEach(() => {
		process.env.TZ = 'UTC';
	});
	afterEach(() => {
		if (savedTz === undefined) delete process.env.TZ;
		else process.env.TZ = savedTz;
	});

	const html = (): string =>
		render(ShellHeader, {
			props: {
				status: { version: '9.9.9', signedIn: true, running: false, lastFetchAt: STORIES_AT, lastFetchOk: true, keysOn: true, runningSince: null, nextAt: '2026-12-10T15:00:00.000Z' },
				updates: { storiesAt: STORIES_AT, cfpAt: null, alertsAt: null },
			},
		}).body;

	it('shows no clock time in the date line or the update times', () => {
		const body = html();
		// Text only: the ISO in a datetime attribute is not a displayed time.
		expect(body.replace(/<[^>]*>/g, ' ')).not.toMatch(/\d{1,2}:\d{2}/);
		expect(body).not.toMatch(/title="[^"]*\d{1,2}:\d{2}/);
		expect(body).toContain('class="date');
	});

	it('keeps the date line element so the header does not jump', () => {
		expect(html()).toMatch(/<p class="date[^"]*">(&nbsp;|\u00a0)<\/p>/);
	});
});
