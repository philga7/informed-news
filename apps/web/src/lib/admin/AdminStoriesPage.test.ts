import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminStoriesPage from './AdminStoriesPage.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

type Wire = Record<string, unknown>;

const wire = (over: Wire = {}): Wire => ({
	id: 's1',
	title: 'Story one',
	role: 'hub',
	hubId: null,
	status: 'developing',
	visibility: 'shared',
	draft: false,
	owner: null,
	visibilitySetAt: null,
	featured: false,
	agent: { id: 'a1', name: 'story-desk' },
	readerWritten: false,
	branches: 0,
	entries: 3,
	followers: 2,
	lastCheckedAt: null,
	nextCheckAt: null,
	removed: null,
	...over,
});

const RILEY = { id: 'u2', displayName: 'Riley' };
const STORIES = [
	wire({ id: 'iran', title: 'Iran talks', featured: true, followers: 7 }),
	wire({ id: 'spacex', title: "SpaceX's cell network", agent: { id: 'a2', name: 'claude-runner' } }),
	wire({ id: 'riley-own', title: "Riley's garden notes", visibility: 'private', owner: RILEY, readerWritten: true, agent: null }),
	wire({ id: 'mine', title: 'Private to Riley', visibility: 'private', owner: RILEY }),
	wire({ id: 'old', title: 'An old story', status: 'closed' }),
	wire({ id: 'gone', title: 'A duplicate', removed: { at: '2026-12-19T12:00:00.000Z', reason: 'a duplicate of iran', by: null } }),
];

function countsOf(stories: Wire[]) {
	const counts = { public: 0, draft: 0, private: 0, closed: 0, removed: 0 };
	for (const story of stories) {
		if (story.removed !== null) counts.removed += 1;
		else {
			if (story.draft) {
				counts.draft += 1;
				continue;
			}
			if (story.visibility === 'shared') counts.public += 1;
			else counts.private += 1;
			if (story.status === 'closed') counts.closed += 1;
		}
	}
	return counts;
}

type Call = { url: string; method: string; body: unknown };

function install(options: { stories?: Wire[]; admin?: boolean; agentsFail?: boolean; change?: (call: Call, action: string, id: string) => Response | null } = {}) {
	let stories = (options.stories ?? STORIES).map((story) => ({ ...story }));
	const mock = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/admin/stories' && call.method === 'GET') return jsonResponse(200, { ok: true, counts: countsOf(stories), stories });
		if (call.url.startsWith('/api/admin/stories/') && call.method === 'POST') {
			const [, , , , rawId, action] = call.url.split('/');
			const id = decodeURIComponent(rawId);
			const custom = options.change?.(call, action, id);
			if (custom) return custom;
			if (action === 'feature') stories = stories.map((story) => ({ ...story, featured: story.id === id }));
			if (action === 'unfeature') stories = stories.map((story) => (story.id === id ? { ...story, featured: false } : story));
			if (action === 'close') stories = stories.map((story) => (story.id === id ? { ...story, status: 'closed' } : story));
			if (action === 'reassign') {
				const body = call.body as { to: string; dryRun: boolean };
				return jsonResponse(200, {
					ok: true,
					result: 'reassigned',
					dryRun: body.dryRun,
					from: { id: 'a1', name: 'story-desk' },
					to: { id: 'a2', name: body.to },
					moved: [{ id }],
					skipped: [],
					story: stories.find((story) => story.id === id),
				});
			}
			return jsonResponse(200, { ok: true, story: stories.find((story) => story.id === id) });
		}
		if (call.url === '/api/admin/agents' && options.agentsFail) return jsonResponse(503, { ok: false });
		if (call.url === '/api/admin/agents')
			return jsonResponse(200, {
				ok: true,
				agents: [
					{ id: 'a1', name: 'story-desk', enabled: true, createdAt: '', lastWroteAt: null },
					{ id: 'a2', name: 'claude-runner', enabled: true, createdAt: '', lastWroteAt: null },
					{ id: 'a3', name: 'grok-bot', enabled: false, createdAt: '', lastWroteAt: null },
				],
			});
		if (call.url === '/api/admin/users')
			return jsonResponse(200, {
				ok: true,
				users: [
					{ id: 'u1', email: 'phil@example.com', displayName: 'Phil', createdAt: '', disabledAt: null, admin: true, followedStories: 0, started: true },
					{ id: 'u2', email: 'riley@example.com', displayName: 'Riley', createdAt: '', disabledAt: null, admin: false, followedStories: 0, started: true },
				],
			});
		if (call.url === '/api/brief/overview') return jsonResponse(200, { ok: true, signedIn: true, keysOn: true, refresh: { running: false, last: null } });
		if (call.url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: null });
		return jsonResponse(404, { ok: false });
	});
	return mock;
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-story="${id}"]`)!;
/** Opens the row's More list unless it is open, and answers the row. */
const more = async (id: string) => {
	const button = within(row(id)).getByRole('button', { name: /^More/ });
	if (button.getAttribute('aria-expanded') !== 'true') await fireEvent.click(button);
	return within(row(id));
};
const posts = (mock: ReturnType<typeof install>) =>
	mock.calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body]);

async function ready() {
	render(AdminStoriesPage);
	await screen.findByRole('heading', { level: 1, name: 'Stories' });
	await waitFor(() => expect(row('iran')).not.toBeNull());
}

describe('AdminStoriesPage gate (NEWS-464)', () => {
	it('gives a reader the not-found words and never asks for the list', async () => {
		const mock = install({ admin: false });
		render(AdminStoriesPage);
		await waitFor(() => expect(document.querySelector('[data-admin-denied]')).not.toBeNull());
		expect(screen.queryByRole('heading', { name: 'Stories' })).toBeNull();
		expect(mock.calls.some((call) => call.url === '/api/admin/stories')).toBe(false);
	});
});

describe('AdminStoriesPage (NEWS-464)', () => {
	it('marks Stories as the current tab', async () => {
		install();
		await ready();
		const nav = screen.getByRole('navigation', { name: 'Admin' });
		expect(within(nav).getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
		expect(within(nav).getByRole('link', { name: 'Stories' })).toHaveAttribute('href', '/shell/admin/stories');
	});

	it('opens on Public, with the four filters and their counts, and the drawn columns', async () => {
		install();
		await ready();
		const filters = screen.getByRole('group', { name: 'Filter stories' });
		expect(within(filters).getByRole('button', { name: 'Public 3' })).toHaveAttribute('aria-pressed', 'true');
		expect(within(filters).getByRole('button', { name: 'Private 2' })).toHaveAttribute('aria-pressed', 'false');
		expect(within(filters).getByRole('button', { name: 'Closed 1' })).toBeInTheDocument();
		expect(within(filters).getByRole('button', { name: 'Removed 1' })).toBeInTheDocument();
		for (const name of ['Story', 'Who sees it', 'Checked by', 'Next check', 'Followers']) {
			expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
		}
		expect(row('iran')).toHaveTextContent('Iran talks');
		expect(row('iran')).toHaveTextContent('Everyone');
		expect(row('iran')).toHaveTextContent('story-desk');
		expect(row('iran')).toHaveTextContent('7');
		expect(row('spacex')).toHaveTextContent('claude-runner');
		expect(row('old')).not.toBeNull();
		expect(row('mine')).toBeNull();
		expect(row('gone')).toBeNull();
	});

	it("shows a reader's own private story view-only, and a removed story with its reason and no actions", async () => {
		install();
		await ready();
		await fireEvent.click(screen.getByRole('button', { name: 'Private 2' }));
		expect(row('riley-own')).toHaveTextContent('Only Riley');
		expect(row('riley-own')).toHaveTextContent('view only');
		expect(within(row('riley-own')).queryByRole('button')).toBeNull();
		expect(within(row('mine')).getByRole('button', { name: /^Close/ })).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Removed 1' }));
		expect(row('gone')).toHaveTextContent('a duplicate of iran');
		expect(within(row('gone')).queryByRole('button')).toBeNull();
	});
});

describe('Feature on landing (NEWS-488)', () => {
	it('shows Featured · Unfeature on the featured story and Feature on landing on the others', async () => {
		install();
		await ready();
		expect((await more('iran')).getByRole('button', { name: /^Featured · Unfeature/ })).toBeInTheDocument();
		expect((await more('spacex')).getByRole('button', { name: /^Feature on landing/ })).toBeInTheDocument();
		expect((await more('old')).getByRole('button', { name: /^Feature on landing/ })).toBeInTheDocument();
	});

	it('featuring one clears the other, and the rows are read again', async () => {
		const mock = install();
		await ready();
		await fireEvent.click((await more('spacex')).getByRole('button', { name: /^Feature on landing/ }));
		await waitFor(async () => expect((await more('spacex')).getByRole('button', { name: /^Featured · Unfeature/ })).toBeInTheDocument());
		expect((await more('iran')).getByRole('button', { name: /^Feature on landing/ })).toBeInTheDocument();
		expect(posts(mock)).toEqual([['/api/admin/stories/spacex/feature', {}]]);
		expect(mock.calls.filter((call) => call.url === '/api/admin/stories' && call.method === 'GET')).toHaveLength(2);
	});

	it('unfeatures the featured story', async () => {
		const mock = install();
		await ready();
		await fireEvent.click((await more('iran')).getByRole('button', { name: /^Featured · Unfeature/ }));
		await waitFor(async () => expect((await more('iran')).getByRole('button', { name: /^Feature on landing/ })).toBeInTheDocument());
		expect(posts(mock)).toEqual([['/api/admin/stories/iran/unfeature', {}]]);
	});

	it('has no landing action on a private, hidden or removed story', async () => {
		install();
		await ready();
		await fireEvent.click(screen.getByRole('button', { name: 'Private 2' }));
		expect(within(row('mine')).queryByRole('button', { name: /Feature/ })).toBeNull();
		expect(within(row('riley-own')).queryByRole('button', { name: /Feature/ })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Removed 1' }));
		expect(within(row('gone')).queryByRole('button', { name: /Feature/ })).toBeNull();
	});

	it("an API error shows the page's error line and leaves the rows as they were", async () => {
		const mock = install({
			change: (_call, action) => (action === 'feature' ? jsonResponse(403, { ok: false, error: 'sign in with your email to change stories' }) : null),
		});
		await ready();
		await fireEvent.click((await more('spacex')).getByRole('button', { name: /^Feature on landing/ }));
		expect(await screen.findByRole('alert')).toHaveTextContent('sign in with your email to change stories');
		expect((await more('spacex')).getByRole('button', { name: /^Feature on landing/ })).toBeInTheDocument();
		expect((await more('iran')).getByRole('button', { name: /^Featured · Unfeature/ })).toBeInTheDocument();
		expect(mock.calls.filter((call) => call.url === '/api/admin/stories' && call.method === 'GET')).toHaveLength(1);
	});
});

describe('the other row actions (NEWS-464)', () => {
	it('Close asks first, then closes with the optional summary', async () => {
		const mock = install();
		await ready();
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^Close/ }));
		const panel = screen.getByRole('region', { name: /Close SpaceX/ });
		await fireEvent.input(within(panel).getByLabelText(/Closing summary/), { target: { value: 'Service started.' } });
		await fireEvent.click(within(panel).getByRole('button', { name: 'Close story' }));
		await waitFor(() => expect(screen.queryByRole('region', { name: /Close SpaceX/ })).toBeNull());
		expect(posts(mock)).toEqual([['/api/admin/stories/spacex/close', { summary: 'Service started.' }]]);
	});

	it('Reassign previews with a dry run, then hands it over', async () => {
		const mock = install();
		await ready();
		await fireEvent.click((await more('iran')).getByRole('button', { name: /^Reassign/ }));
		const panel = screen.getByRole('region', { name: /Reassign Iran talks/ });
		const select = await within(panel).findByLabelText('To agent');
		// Only enabled agents other than its own are offered.
		expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose an agent', 'claude-runner']);
		await fireEvent.change(select, { target: { value: 'claude-runner' } });
		await fireEvent.click(within(panel).getByRole('button', { name: 'Preview' }));
		expect(await within(panel).findByText('From story-desk to claude-runner: moves 1 story.')).toBeInTheDocument();
		await fireEvent.click(within(panel).getByRole('button', { name: 'Reassign' }));
		await waitFor(() => expect(screen.queryByRole('region', { name: /Reassign Iran talks/ })).toBeNull());
		expect(posts(mock)).toEqual([
			['/api/admin/stories/iran/reassign', { to: 'claude-runner', dryRun: true }],
			['/api/admin/stories/iran/reassign', { to: 'claude-runner', dryRun: false }],
		]);
	});

	it('More holds Check now, Skip, Make private and Remove; Remove needs a reason', async () => {
		const mock = install();
		await ready();
		const more = within(row('spacex')).getByRole('button', { name: /^More/ });
		expect(more).toHaveAttribute('aria-expanded', 'false');
		await fireEvent.click(more);
		expect(more).toHaveAttribute('aria-expanded', 'true');
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Check now' }));
		await waitFor(() => expect(posts(mock)).toHaveLength(1));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Skip next check' }));
		await waitFor(() => expect(posts(mock)).toHaveLength(2));

		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Remove…' }));
		const panel = screen.getByRole('region', { name: /Remove SpaceX/ });
		await fireEvent.click(within(panel).getByRole('button', { name: 'Remove story' }));
		expect(within(panel).getByRole('alert')).toHaveTextContent('Give a reason');
		expect(posts(mock)).toHaveLength(2);
		await fireEvent.input(within(panel).getByLabelText(/Reason/), { target: { value: 'off topic' } });
		await fireEvent.click(within(panel).getByRole('button', { name: 'Remove story' }));
		await waitFor(() => expect(posts(mock)).toHaveLength(3));

		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Make private…' }));
		const privatePanel = screen.getByRole('region', { name: /Make private: SpaceX/ });
		const account = await within(privatePanel).findByLabelText('Private to');
		await fireEvent.change(account, { target: { value: 'u2' } });
		await fireEvent.click(within(privatePanel).getByRole('button', { name: 'Make private' }));
		await waitFor(() => expect(posts(mock)).toHaveLength(4));
		expect(posts(mock)).toEqual([
			['/api/admin/stories/spacex/check-now', {}],
			['/api/admin/stories/spacex/skip', {}],
			['/api/admin/stories/spacex/remove', { reason: 'off topic' }],
			['/api/admin/stories/spacex/visibility', { visibility: 'private', ownerUserId: 'u2' }],
		]);
	});

	it('a private story offers Make public, and a closed one has no Close, Check now or Skip', async () => {
		const mock = install();
		await ready();
		await fireEvent.click(within(row('old')).getByRole('button', { name: /^More/ }));
		expect(within(row('old')).queryByRole('button', { name: /^Close/ })).toBeNull();
		expect(within(row('old')).queryByRole('button', { name: 'Check now' })).toBeNull();
		expect(within(row('old')).queryByRole('button', { name: 'Skip next check' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Private 2' }));
		await fireEvent.click(within(row('mine')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('mine')).getByRole('button', { name: 'Make public' }));
		await waitFor(() => expect(posts(mock)).toEqual([['/api/admin/stories/mine/visibility', { visibility: 'shared' }]]));
	});

	it('focus goes back to the row: Escape on More, Cancel and a done change from a More panel', async () => {
		install();
		await ready();
		const more = within(row('spacex')).getByRole('button', { name: /^More/ });
		await fireEvent.click(more);
		within(row('spacex')).getByRole('button', { name: 'Check now' }).focus();
		await fireEvent.keyDown(window, { key: 'Escape' });
		await waitFor(() => expect(document.activeElement).toBe(within(row('spacex')).getByRole('button', { name: /^More/ })));

		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Remove…' }));
		await fireEvent.click(within(screen.getByRole('region', { name: /Remove SpaceX/ })).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(within(row('spacex')).getByRole('button', { name: /^More/ })));

		await fireEvent.click(within(row('spacex')).getByRole('button', { name: /^More/ }));
		await fireEvent.click(within(row('spacex')).getByRole('button', { name: 'Remove…' }));
		const panel = screen.getByRole('region', { name: /Remove SpaceX/ });
		await fireEvent.input(within(panel).getByLabelText(/Reason/), { target: { value: 'off topic' } });
		await fireEvent.click(within(panel).getByRole('button', { name: 'Remove story' }));
		await waitFor(() => expect(screen.queryByRole('region', { name: /Remove SpaceX/ })).toBeNull());
		await waitFor(() => expect(document.activeElement).toBe(within(row('spacex')).getByRole('button', { name: /^More/ })));
	});

	it('a failed agent read says so in the panel instead of loading forever', async () => {
		install({ agentsFail: true });
		await ready();
		await fireEvent.click((await more('iran')).getByRole('button', { name: /^Reassign/ }));
		const panel = screen.getByRole('region', { name: /Reassign Iran talks/ });
		expect(await within(panel).findByRole('alert')).toHaveTextContent('data unavailable');
	});
});

describe('drafts and editing (NEWS-522)', () => {
	const DRAFT = wire({ id: 'd1', title: 'The compact', visibility: 'private', draft: true, owner: { id: 'u1', displayName: 'Phil' } });

	it('New story and each shared row link to their pages; a private row has no Edit', async () => {
		install();
		await ready();
		expect(screen.getByRole('link', { name: 'New story' })).toHaveAttribute('href', '/shell/admin/stories/new');
		expect(within(row('spacex')).getByRole('link', { name: /^Edit/ })).toHaveAttribute('href', '/shell/admin/stories/spacex/edit');
		await fireEvent.click(screen.getByRole('button', { name: 'Private 2' }));
		expect(within(row('mine')).queryByRole('link', { name: /^Edit/ })).toBeNull();
	});

	it('a draft sits above Public and alone under Drafts, never under Private', async () => {
		install({ stories: [...STORIES, DRAFT] });
		await ready();
		expect(row('d1')).toHaveTextContent('DRAFT');
		expect(within(row('d1')).getByRole('link', { name: /^Review/ })).toHaveAttribute('href', '/shell/story/d1');
		expect(within(row('d1')).getByRole('link', { name: /^Edit/ })).toHaveAttribute('href', '/shell/admin/stories/d1/edit');
		await fireEvent.click(screen.getByRole('button', { name: 'Private 2' }));
		expect(row('d1')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Drafts 1' }));
		expect(document.querySelectorAll('[data-story]')).toHaveLength(1);
	});

	it('Discard asks first', async () => {
		const mock = install({ stories: [...STORIES, DRAFT] });
		await ready();
		await fireEvent.click(within(row('d1')).getByRole('button', { name: /^Discard/ }));
		expect(posts(mock)).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
		await waitFor(() => expect(posts(mock)).toEqual([['/api/admin/stories/d1/remove', { reason: 'Draft discarded' }]]));
	});
});
