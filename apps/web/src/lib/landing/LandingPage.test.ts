import { cleanup, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { ENTRY_LABELS, entryLabelChip } from '$lib/dashboard/entryLabels';
import LandingPage from './LandingPage.svelte';
import { INVITE_ADDRESS } from './addresses';
import { FEATURED } from './featuredStory.fixture';

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;

beforeEach(() => {
	// No featured story unless a test says otherwise.
	active = installBriefFetchMock(() => new Response(null, { status: 204 }));
});

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	vi.useRealTimers();
});

function serveFeatured(handler: Parameters<typeof installBriefFetchMock>[0]): Mock {
	active?.restore();
	active = installBriefFetchMock(handler);
	return active;
}

describe('the landing page (NEWS-457, Main and PhoneLanding drawings)', () => {
	it('has the drawn words, and no example story card when none is featured', async () => {
		render(LandingPage);
		expect(screen.getByText('INVITE ONLY · EARLY TEST')).toBeVisible();
		expect(
			screen.getByRole('heading', { level: 1, name: 'Follow a few stories. See what changed since you last looked.' }),
		).toBeVisible();
		expect(
			screen.getByText(
				'A living intelligence dossier for analysts, researchers and specialist writers. Each entry says what it rests on: a ruling, an official record, two outlets, one outlet, or a claim with nothing behind it. Sources are one tap away.',
			),
		).toBeVisible();
		expect(screen.queryByText(/SpaceX/)).not.toBeInTheDocument();
		expect(screen.queryByText(/frozen at build/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/not live/i)).not.toBeInTheDocument();
		await waitFor(() => expect(active?.calls.length).toBe(1));
		expect(screen.queryByRole('region', { name: 'Example story' })).not.toBeInTheDocument();
	});

	it('links Sign in and How labels are set, and names the invite address', () => {
		render(LandingPage);
		const hero = screen.getByRole('region', { name: 'Welcome' });
		expect(within(hero).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/shell/sign-in');
		expect(within(hero).getByRole('link', { name: 'How labels are set' })).toHaveAttribute('href', '/how-it-works#labels');
		expect(within(hero).getByText(INVITE_ADDRESS)).toBeVisible();
		expect(INVITE_ADDRESS).toBe('inviteinformednews+informedcrewbot@mail.grokbot.com');
		expect(within(hero).getByText(/Accounts are by invitation\. No account\? Ask for one at/)).toBeVisible();
	});

	it('says stories and a curated catalog, with no situations and no private ones', () => {
		const { container } = render(LandingPage);
		expect(
			screen.getByText('Follow stories from a curated catalog. Each one updates in place as new evidence lands.'),
		).toBeVisible();
		expect(container.textContent).not.toMatch(/situation/i);
		expect(container.textContent).not.toMatch(/private/i);
	});

	it('has the three steps and the eight labels, and the link to what each means', () => {
		render(LandingPage);
		expect(screen.getByText('1 · Follow')).toBeVisible();
		expect(screen.getByText('2 · Come back')).toBeVisible();
		expect(screen.getByText('3 · Catch up and check')).toBeVisible();
		expect(screen.getByText("Read only what's new since your last visit. Every entry carries a label and its sources.")).toBeVisible();
		expect(screen.getByText('The eight labels')).toBeVisible();
		const more = screen.getByRole('link', { name: /What each one means/ });
		expect(more).toHaveAttribute('href', '/how-it-works#labels');
		for (const label of ENTRY_LABELS) {
			const chip = entryLabelChip(label);
			expect(screen.getByText(chip.text)).toBeVisible();
		}
	});
});

describe('the live example story card (NEWS-487)', () => {
	it('reads only /api/public/featured', async () => {
		const mock = serveFeatured(() => jsonResponse(200, FEATURED));
		render(LandingPage);
		await screen.findByRole('region', { name: 'Example story' });
		expect(mock.calls.map((call) => [call.url, call.method, call.credentials])).toEqual([['/api/public/featured', 'GET', 'include']]);
	});

	it('renders the featured story from the route answer', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-20T15:00:00.000Z'));
		serveFeatured(() => jsonResponse(200, FEATURED));
		render(LandingPage);
		const card = await screen.findByRole('region', { name: 'Example story' });
		expect(within(card).getByText('Example story')).toBeVisible();
		expect(within(card).getByText('live \u00B7 updated 2h ago')).toBeVisible();
		expect(within(card).getByText('DEVELOPING')).toBeVisible();
		expect(within(card).getByText(/daily \u00B7 14 entries since Nov 2/)).toBeVisible();
		expect(within(card).getByText("SpaceX's nationwide cell network")).toBeVisible();
		expect(within(card).getByText('NOW')).toBeVisible();
		expect(within(card).getByText(FEATURED.nowSummary as string)).toBeVisible();
		expect(within(card).getByText('FCC grants the spectrum waiver')).toBeVisible();
		expect(within(card).getByText('A carrier is said to be close to a deal')).toBeVisible();
	});

	it('links each label chip to its how-it-works row, and each source that has a link', async () => {
		serveFeatured(() => jsonResponse(200, FEATURED));
		render(LandingPage);
		const card = await screen.findByRole('region', { name: 'Example story' });
		expect(within(card).getByRole('link', { name: 'OFFICIAL' })).toHaveAttribute('href', '/how-it-works#label-official');
		expect(within(card).getByRole('link', { name: 'SINGLE OUTLET' })).toHaveAttribute('href', '/how-it-works#label-single_outlet');
		expect(within(card).getByRole('link', { name: 'FCC' })).toHaveAttribute('href', 'https://www.fcc.gov/document/waiver');
		// A source with no link is named, not linked.
		expect(within(card).getByText('The Information')).toBeVisible();
		expect(within(card).queryByRole('link', { name: 'The Information' })).not.toBeInTheDocument();
	});

	it('leaves out a missing cadence, NOW line and first entry date', async () => {
		serveFeatured(() =>
			jsonResponse(200, { ...FEATURED, cadence: null, nowSummary: null, firstEntryAt: null, firstEntryPrecision: null, entryCount: 1 }),
		);
		render(LandingPage);
		const card = await screen.findByRole('region', { name: 'Example story' });
		expect(within(card).getByText('1 entry')).toBeVisible();
		expect(within(card).queryByText('NOW')).not.toBeInTheDocument();
	});

	it('is hidden while the read is in flight', async () => {
		let answer: (response: Response) => void = () => {};
		const held = new Promise<Response>((resolve) => {
			answer = resolve;
		});
		serveFeatured(() => held);
		render(LandingPage);
		await waitFor(() => expect(active?.calls.length).toBe(1));
		expect(screen.queryByRole('region', { name: 'Example story' })).not.toBeInTheDocument();
		expect(screen.queryByText(/Loading/i)).not.toBeInTheDocument();
		answer(jsonResponse(200, FEATURED));
		await screen.findByRole('region', { name: 'Example story' });
	});

	for (const [name, respond] of [
		['a 204', () => new Response(null, { status: 204 })],
		['a 429', () => jsonResponse(429, { error: 'too many requests' })],
		['a 503', () => jsonResponse(503, { error: 'data unavailable' })],
		[
			'a network error',
			() => {
				throw new TypeError('Failed to fetch');
			},
		],
	] as const) {
		it(`is not shown on ${name}, and the rest of the page still loads`, async () => {
			serveFeatured(respond);
			render(LandingPage);
			await waitFor(() => expect(active?.calls.length).toBe(1));
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(screen.queryByRole('region', { name: 'Example story' })).not.toBeInTheDocument();
			expect(screen.getByRole('region', { name: 'Welcome' })).toBeVisible();
			expect(screen.getByText('The eight labels')).toBeVisible();
		});
	}
});
