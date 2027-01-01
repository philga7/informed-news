import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto, replaceState } from '$app/navigation';
import { page } from '$app/state';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import { CONTENT_FILTER_STORAGE_KEY, SHARED_STORY_NOT_FOUND } from './assemble';
import BriefScreen from './BriefScreen.svelte';

// The unit runner has no SvelteKit router, so navigation is recorded instead of run.
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

type Overview = {
	ok: true;
	notices: string[];
	sections: Array<{
		topicId: string;
		name: string;
		level: 'core' | 'watch';
		storyIds: string[];
		moreIds: string[];
	}>;
	quiet: Array<{ id: string; name: string; level: 'core' | 'watch' }>;
	signedIn?: boolean;
	version?: string;
};

function setPath(path: string): void {
	// `$app/state` exposes `page.url` as a getter. Mutate the URL it already holds.
	page.url.href = `http://localhost${path}`;
}

function overview(
	partial: Pick<Overview, 'sections' | 'quiet'> &
		Partial<Pick<Overview, 'notices' | 'signedIn' | 'version'>>,
): Overview {
	return {
		ok: true,
			notices: [],
		signedIn: true,
		version: '0.41.0',
		...partial,
	};
}

function story(partial: Record<string, unknown> = {}) {
	return {
		id: 'story-1',
		cluster_number: 1,
		category: 'Brief',
		title: 'Battery storage rises',
		informed_article_id: 'story-1',
		informed_topic_id: 'grid',
		informed_topic_name: 'Grid',
		...partial,
	};
}

afterEach(() => {
	cleanup();
	setPath('/');
	vi.mocked(localStorage.getItem).mockReset();
	vi.mocked(goto).mockClear();
	vi.mocked(replaceState).mockClear();
	vi.unstubAllGlobals();
});

function install(options: {
	stories?: unknown[];
	brief?: Overview;
	onSeen?: () => Response | Promise<Response>;
	onUnseen?: () => Response | Promise<Response>;
	/** NEWS-445: what /api/me says; the admin by default, so the Brief actions show. */
	admin?: boolean;
}) {
	const stories = options.stories ?? [];
	const brief =
		options.brief ??
		overview({
			sections: [
				{
					topicId: 'grid',
					name: 'Grid',
					level: 'core',
					storyIds: stories.map((item) => (item as { id: string }).id),
					moreIds: [],
				},
			],
			quiet: [],
		});
	const seenBodies: unknown[] = [];
	const unseenUrls: string[] = [];
	const mock = installBriefFetchMock(({ url, method, body }) => {
		if (url === '/api/batches/latest') return jsonResponse(200, { id: 'batch-1' });
		if (url === '/api/batches/batch-1/categories') {
			return jsonResponse(200, { categories: [{ id: 'world', categoryName: 'Brief' }] });
		}
		if (url.startsWith('/api/batches/batch-1/categories/world/stories')) {
			return jsonResponse(200, { stories });
		}
		if (url === '/api/brief/overview') return jsonResponse(200, brief);
		if (url === '/api/brief/seen' && method === 'POST') {
			seenBodies.push(body);
			if (options.onSeen) return options.onSeen();
			return jsonResponse(200, { ok: true });
		}
		if (url.startsWith('/api/brief/seen/') && method === 'DELETE') {
			unseenUrls.push(url);
			if (options.onUnseen) return options.onUnseen();
			return jsonResponse(200, { ok: true, cleared: 1 });
		}
		if (url === '/api/me') return jsonResponse(200, { ok: true, user: null, admin: options.admin ?? true });
		return jsonResponse(404, { ok: false });
	});
	return {
		...mock,
		seenBodies,
		unseenUrls,
	};
}

describe('BriefScreen empty topic copy', () => {
	it('says No topics yet and links to Topics when nothing is quiet', async () => {
		const mock = install({
			brief: overview({ sections: [], quiet: [] }),
		});
		render(BriefScreen);
		expect(await screen.findByRole('heading', { name: 'Your topics', level: 2 })).toBeVisible();
		expect(screen.getByText(/No topics yet\./)).toBeVisible();
		expect(screen.getByRole('link', { name: 'Add topics' })).toHaveAttribute('href', '/shell/admin/categories');
		expect(screen.queryByText('No stories added to your topics in the last two days.')).not.toBeInTheDocument();
		mock.restore();
	});

	it('keeps the quiet-topics sentence when topics exist and nothing is new', async () => {
		const mock = install({
			brief: overview({
				sections: [],
				quiet: [{ id: 'grid', name: 'Grid', level: 'core' }],
			}),
		});
		render(BriefScreen);
		expect(await screen.findByText('No stories added to your topics in the last two days.')).toBeVisible();
		expect(screen.getByTestId('topic-brief-quiet')).toHaveTextContent('Nothing new: Grid');
		expect(screen.queryByText(/No topics yet\./)).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: 'Add topics' })).not.toBeInTheDocument();
		mock.restore();
	});
});

describe('BriefScreen settings button', () => {
	it('is named Brief settings, and its dialog title says the same (NEWS-476)', async () => {
		const mock = install({ brief: overview({ sections: [], quiet: [] }) });
		render(BriefScreen);
		await screen.findByRole('heading', { name: 'Your topics', level: 2 });
		expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Brief settings' }));
		const dialog = await screen.findByRole('dialog', { name: 'Brief settings' });
		expect(within(dialog).getByRole('heading', { name: 'Brief settings', level: 2 })).toBeVisible();
		mock.restore();
	});
});

describe('BriefScreen settings signed out (NEWS-357)', () => {
	it('has no Brief settings, Add story, #settings dialog or stories, and tells the page (NEWS-365)', async () => {
		const mock = install({
			stories: [story()],
			brief: overview({ sections: GRID_SECTION, quiet: [], signedIn: false }),
			admin: false,
		});
		location.hash = '#settings/filters';
		const onSignedOut = vi.fn();
		try {
			render(BriefScreen, { props: { onSignedOut } });
			await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
			expect(screen.queryByText('Battery storage rises')).not.toBeInTheDocument();
			expect(screen.queryByText('Grid')).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Brief settings' })).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Add story' })).not.toBeInTheDocument();
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		} finally {
			location.hash = '';
			mock.restore();
		}
	});

	it('opens #settings/filters when signed in', async () => {
		const mock = install({ brief: overview({ sections: [], quiet: [] }) });
		location.hash = '#settings/filters';
		try {
			render(BriefScreen);
			expect(await screen.findByRole('dialog', { name: 'Brief settings' })).toBeVisible();
		} finally {
			location.hash = '';
			mock.restore();
		}
	});
});

describe('BriefScreen shared card', () => {
	it('blurs a keyword match, and shows it on a tap without making the title a button', async () => {
		setPath('/latest/world/0?shared=1');
		vi.mocked(localStorage.getItem).mockImplementation((key: string) => {
			if (key !== CONTENT_FILTER_STORAGE_KEY) return null;
			return JSON.stringify({
				keywords: ['battery'],
				filterMode: 'blur',
				filterScope: 'title',
				version: 1,
			});
		});
		const mock = install({ stories: [story()] });
		render(BriefScreen);

		const reveal = await screen.findByRole('button', { name: 'filtered (matches "battery")' });
		expect(screen.queryByRole('button', { name: 'Battery storage rises' })).not.toBeInTheDocument();

		await fireEvent.click(reveal);
		expect(await screen.findByText('Battery storage rises')).toBeVisible();
		expect(screen.queryByRole('button', { name: /^filtered/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Battery storage rises' })).not.toBeInTheDocument();
		mock.restore();
	});
});

describe('BriefScreen overview read and seen marks', () => {
	it('reads the overview fresh, never from the HTTP cache, and shows its notices', async () => {
		const mock = install({
			stories: [story()],
			brief: overview({ sections: [], quiet: [], notices: ['A source is late'] }),
		});
		render(BriefScreen);
		expect(await screen.findByTestId('brief-notices')).toHaveTextContent(/^A source is late$/);
		const init = mock.fetchMock.mock.calls.find(([url]) => url === '/api/brief/overview')?.[1];
		expect(init?.cache).toBe('no-store');
		mock.restore();
	});

	it('has exactly one level-1 heading, above the Your topics h2', async () => {
		const mock = install({ stories: [story()] });
		render(BriefScreen);
		await screen.findByRole('heading', { name: 'Your topics', level: 2 });
		const h1s = screen.getAllByRole('heading', { level: 1 });
		expect(h1s).toHaveLength(1);
		expect(h1s[0]).toHaveTextContent('Informed News');
		mock.restore();
	});

	it('opening, Mark as read, and Mark all as read each post seen marks', async () => {
		const second = story({
			id: 'story-2',
			cluster_number: 2,
			title: 'Ports stay open',
			informed_article_id: 'story-2',
		});
		const third = story({
			id: 'story-3',
			cluster_number: 3,
			title: 'Demand response',
			informed_article_id: 'story-3',
		});
		const mock = install({
			stories: [story(), second, third],
		});
		render(BriefScreen);
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		await vi.waitFor(() => expect(mock.seenBodies).toEqual([{ articleIds: ['story-1'] }]), {
			timeout: 2500,
		});

		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		await vi.waitFor(
			() =>
				expect(mock.seenBodies).toEqual([
					{ articleIds: ['story-1'] },
					{ articleIds: ['story-2'] },
				]),
			{ timeout: 2500 },
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
		await vi.waitFor(
			() =>
				expect(mock.seenBodies).toEqual([
					{ articleIds: ['story-1'] },
					{ articleIds: ['story-2'] },
					{ articleIds: ['story-3'] },
				]),
			{ timeout: 2500 },
		);
		mock.restore();
	});

});

function threeStories() {
	return [
		story(),
		story({
			id: 'story-2',
			cluster_number: 2,
			title: 'Ports stay open',
			informed_article_id: 'story-2',
		}),
		story({
			id: 'story-3',
			cluster_number: 3,
			title: 'Demand response',
			informed_article_id: 'story-3',
		}),
	];
}

function card(title: string): HTMLElement {
	return screen.getByRole('article', { name: `News story: ${title}` });
}

describe('BriefScreen visible read state (NEWS-204)', () => {
	it('Mark as read gives the card a visible Read marker and announces it politely', async () => {
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		expect(card('Battery storage rises')).not.toHaveAttribute('data-read');
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		const read = card('Battery storage rises');
		expect(read).toHaveAttribute('data-read', 'true');
		expect(within(read).getByText('Read')).toBeVisible();
		expect(card('Ports stay open')).not.toHaveAttribute('data-read');
		expect(screen.getByTestId('read-announcer')).toHaveAttribute('aria-live', 'polite');
		expect(screen.getByTestId('read-announcer')).toHaveTextContent(
			'Marked as read: Battery storage rises',
		);
		await fireEvent.click(within(read).getByRole('button', { name: 'Mark as unread' }));
		expect(card('Battery storage rises')).not.toHaveAttribute('data-read');
		mock.restore();
	});

	it('Mark all as read marks every rendered card and posts each id once', async () => {
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark all as read' })[0]);
		for (const title of ['Battery storage rises', 'Ports stay open', 'Demand response']) {
			expect(card(title)).toHaveAttribute('data-read', 'true');
		}
		await vi.waitFor(
			() => expect(mock.seenBodies).toEqual([{ articleIds: ['story-1', 'story-2', 'story-3'] }]),
			{ timeout: 2500 },
		);
		mock.restore();
	});

	it('a failed seen write is not shown as saved: error shown, local mark reverted', async () => {
		const mock = install({
			stories: threeStories(),
			onSeen: () => jsonResponse(500, { ok: false }),
		});
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		const alert = await screen.findByRole('alert', {}, { timeout: 2500 });
		expect(alert).toHaveTextContent("Couldn't save read marks.");
		expect(card('Battery storage rises')).not.toHaveAttribute('data-read');
		mock.restore();
	});

	it('a 401 seen write shows the error and reverts the read style', async () => {
		const mock = install({
			stories: threeStories(),
			onSeen: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }),
		});
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		await screen.findByRole('alert', {}, { timeout: 2500 });
		expect(card('Battery storage rises')).not.toHaveAttribute('data-read');
		mock.restore();
	});
});

describe('BriefScreen read state follows server seen state (NEWS-208)', () => {
	function seenFirst(): unknown[] {
		const stories = threeStories();
		Object.assign(stories[0] as object, {
			informed_seen: true,
			informed_seen_at: '2026-11-09T12:00:00.000Z',
		});
		return stories;
	}

	it('shows stories the server reports as seen as read after a load', async () => {
		const mock = install({ stories: seenFirst() });
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		expect(card('Battery storage rises')).toHaveAttribute('data-read', 'true');
		expect(card('Ports stay open')).not.toHaveAttribute('data-read');
		mock.restore();
	});

	it('opening a card shows it as read', async () => {
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		await vi.waitFor(() =>
			expect(card('Battery storage rises')).toHaveAttribute('data-read', 'true'),
		);
		mock.restore();
	});

	it('Mark as unread sends one DELETE with the exact story id', async () => {
		const mock = install({ stories: seenFirst() });
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		await fireEvent.click(
			within(card('Battery storage rises')).getByRole('button', { name: 'Mark as unread' }),
		);
		expect(card('Battery storage rises')).not.toHaveAttribute('data-read');
		await vi.waitFor(() => expect(mock.unseenUrls).toEqual(['/api/brief/seen/story-1']));
		mock.restore();
	});

	it('a 401 on Mark as unread shows the error and restores the read style', async () => {
		const mock = install({
			stories: seenFirst(),
			onUnseen: () => jsonResponse(401, { ok: false, error: 'Unauthorized' }),
		});
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		await fireEvent.click(
			within(card('Battery storage rises')).getByRole('button', { name: 'Mark as unread' }),
		);
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent("Couldn't save read marks.");
		await vi.waitFor(() =>
			expect(card('Battery storage rises')).toHaveAttribute('data-read', 'true'),
		);
		mock.restore();
	});

	it('opening a story the server already reports as seen sends no seen POST', async () => {
		const mock = install({ stories: seenFirst() });
		render(BriefScreen);
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		// A later mark flushes its own batch; story-1 must not ride along.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		await vi.waitFor(() => expect(mock.seenBodies).toEqual([{ articleIds: ['story-2'] }]), {
			timeout: 2500,
		});
		expect(card('Battery storage rises')).toHaveAttribute('data-read', 'true');
		mock.restore();
	});

	for (const status of [401, 500]) {
		it(`a server-seen story stays read after opening when a seen POST fails (${status})`, async () => {
			const mock = install({
				stories: seenFirst(),
				onSeen: () => jsonResponse(status, { ok: false }),
			});
			render(BriefScreen);
			await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
			// A failing write for another story: a stray story-1 write would also fail.
			await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
			await screen.findByRole('alert', {}, { timeout: 2500 });
			expect(card('Battery storage rises')).toHaveAttribute('data-read', 'true');
			expect(card('Ports stay open')).not.toHaveAttribute('data-read');
			mock.restore();
		});
	}
});

describe('BriefScreen seen marks across a reload (NEWS-204)', () => {
	it('marks post exact ids once, and a reload keeps the cards', async () => {
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		await vi.waitFor(() => expect(mock.seenBodies).toEqual([{ articleIds: ['story-1'] }]), {
			timeout: 2500,
		});
		// The opened card is now read, so index 0 is the second story.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
		await vi.waitFor(
			() =>
				expect(mock.seenBodies).toEqual([{ articleIds: ['story-1'] }, { articleIds: ['story-2'] }]),
			{ timeout: 2500 },
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
		await vi.waitFor(
			() =>
				expect(mock.seenBodies).toEqual([
					{ articleIds: ['story-1'] },
					{ articleIds: ['story-2'] },
					{ articleIds: ['story-3'] },
				]),
			{ timeout: 2500 },
		);

		// The server list is unchanged, so all cards stay.
		cleanup();
		render(BriefScreen);
		expect(await screen.findByRole('button', { name: 'Battery storage rises' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Ports stay open' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Demand response' })).toBeVisible();
		mock.restore();
	});
});

describe('BriefScreen story links (NEWS-204)', () => {
	it('/latest/world/0 opens the first card and the last loaded index opens the last card', async () => {
		setPath('/latest/world/0?shared=1');
		let mock = install({ stories: threeStories() });
		render(BriefScreen);
		expect(await screen.findByText('Viewing a shared story')).toBeVisible();
		expect(card('Battery storage rises')).toBeVisible();
		expect(screen.getAllByRole('article')).toHaveLength(1);
		cleanup();
		mock.restore();

		setPath('/latest/world/2?shared=1');
		mock = install({ stories: threeStories() });
		render(BriefScreen);
		expect(await screen.findByText('Viewing a shared story')).toBeVisible();
		expect(card('Demand response')).toBeVisible();
		expect(screen.getAllByRole('article')).toHaveLength(1);
		mock.restore();
	});

	it('an out-of-range shared index shows the not-found notice and clears shared', async () => {
		setPath('/latest/world/3?shared=1');
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		expect(await screen.findByText(SHARED_STORY_NOT_FOUND)).toBeVisible();
		expect(screen.queryByText('Viewing a shared story')).not.toBeInTheDocument();
		expect(screen.getAllByRole('article')).toHaveLength(3);
		expect(replaceState).toHaveBeenCalledWith('/latest/world/3', {});
		mock.restore();
	});

	it('an out-of-range index without shared shows the normal Brief and opens nothing', async () => {
		setPath('/latest/world/3');
		const mock = install({ stories: threeStories() });
		render(BriefScreen);
		await screen.findByRole('button', { name: 'Battery storage rises' });
		expect(screen.queryByText(SHARED_STORY_NOT_FOUND)).not.toBeInTheDocument();
		expect(screen.queryByText('Viewing a shared story')).not.toBeInTheDocument();
		for (const title of ['Battery storage rises', 'Ports stay open', 'Demand response']) {
			expect(screen.getByRole('button', { name: title })).toHaveAttribute('aria-expanded', 'false');
		}
		mock.restore();
	});

	it('leaving a shared view restores the full Brief, and View latest goes to All topics', async () => {
		setPath('/latest/world/1?shared=1');
		let mock = install({ stories: threeStories() });
		render(BriefScreen);
		expect(await screen.findByText('Viewing a shared story')).toBeVisible();
		await fireEvent.click(screen.getByRole('button', { name: 'View latest stories' }));
		expect(goto).toHaveBeenCalledWith('/shell/topics');
		cleanup();
		mock.restore();

		// Back lands on the previous URL, which remounts the Brief without `shared`.
		setPath('/');
		mock = install({ stories: threeStories() });
		render(BriefScreen);
		expect(await screen.findByRole('heading', { name: 'Your topics', level: 2 })).toBeVisible();
		expect(screen.queryByText('Viewing a shared story')).not.toBeInTheDocument();
		expect(screen.getAllByRole('article')).toHaveLength(3);
		mock.restore();
	});
});

const GRID_SECTION = [
	{ topicId: 'grid', name: 'Grid', level: 'core' as const, storyIds: ['story-1'], moreIds: [] },
];

describe('BriefScreen status line', () => {
	it('shows only the version when signed out', async () => {
		const mock = install({
			stories: [story()],
			brief: overview({ sections: GRID_SECTION, quiet: [], signedIn: false }),
		});
		render(BriefScreen);
		const banner = await screen.findByTestId('brief-status');
		expect(banner).toHaveTextContent('Version 0.41.0');
		expect(screen.queryByRole('button', { name: /^Refresh$/ })).not.toBeInTheDocument();
		mock.restore();
	});

	it('keeps Mark as read and Mark all as read when signed in (NEWS-221)', async () => {
		const mock = install({
			stories: [story()],
			brief: overview({ sections: GRID_SECTION, quiet: [] }),
		});
		render(BriefScreen);
		await screen.findByTestId('brief-status');
		expect(await screen.findByRole('button', { name: 'Mark all as read' })).toBeVisible();
		expect(screen.getAllByRole('button', { name: 'Mark as read' }).length).toBeGreaterThan(0);
		mock.restore();
	});

});

describe('BriefScreen after topic scoring (NEWS-572)', () => {
	it('has no Refresh, no filtered list, and asks for no summary, full story or feedback', async () => {
		const mock = install({ stories: [story()] });
		render(BriefScreen);
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		expect(screen.queryByRole('button', { name: /^Refresh/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Filtered' })).not.toBeInTheDocument();
		expect(screen.queryByText(/summary|full story|keys (on|off)|last fetch/i)).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^(Like|Not relevant)$/ })).not.toBeInTheDocument();
		await vi.waitFor(() => expect(mock.seenBodies).toEqual([{ articleIds: ['story-1'] }]), { timeout: 2500 });
		expect(mock.calls.some(({ url }) => /summary|\/full|feedback|triage|api\/fetch/.test(url))).toBe(false);
		mock.restore();
	});
});

describe('BriefScreen admin-only actions (NEWS-445)', () => {
	async function openCards() {
		await fireEvent.click(await screen.findByRole('button', { name: 'Battery storage rises' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Seeded grid story' }));
	}

	function stories() {
		return [
			story(),
			story({ id: 'seed-1', informed_article_id: 'seed-1', title: 'Seeded grid story', informed_added_by_you: true }),
		];
	}

	it('gives the admin Add story, and Less like this and Remove on an open card', async () => {
		const mock = install({ stories: stories(), admin: true });
		render(BriefScreen);
		await openCards();
		expect(await screen.findByRole('button', { name: 'Add story' })).toBeVisible();
		expect(screen.getAllByTestId('less-like-this')).toHaveLength(2);
		expect(screen.getByTestId('seed-remove')).toBeInTheDocument();
		mock.restore();
	});

	it('leaves them out for a signed-in reader who is not the admin, whose cards have nothing to open', async () => {
		const mock = install({ stories: stories(), admin: false });
		render(BriefScreen);
		expect(await screen.findByText('Battery storage rises')).toBeVisible();
		expect(screen.queryByRole('button', { name: 'Battery storage rises' })).not.toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(2);
		expect(screen.queryByRole('button', { name: 'Add story' })).not.toBeInTheDocument();
		expect(screen.queryByTestId('less-like-this')).not.toBeInTheDocument();
		expect(screen.queryByTestId('seed-remove')).not.toBeInTheDocument();
		mock.restore();
	});

	it('leaves a reader\'s story unread until they follow its link, by click or by Enter', async () => {
		const withLinks = stories().map((item) => ({
			...item,
			articles: [{ title: item.title, link: `https://example.com/${item.id}`, domain: 'example.com' }],
		}));
		const mock = install({ stories: withLinks, admin: false });
		render(BriefScreen);
		const title = await screen.findByText('Battery storage rises');
		const card = title.closest('article') as HTMLElement;
		const link = within(card).getAllByRole('link')[0]!;
		const followed = vi.fn((event: Event) => event.preventDefault());
		link.addEventListener('click', followed);

		await fireEvent.dblClick(within(screen.getByRole('list', { name: 'News categories' })).getByRole('button'));
		expect(card).not.toHaveAttribute('data-read');

		await fireEvent.keyDown(window, { key: 'j' });
		const selected = document.querySelector<HTMLElement>('article[aria-current="true"]')!;
		expect(selected).not.toHaveAttribute('data-read');
		const first = within(selected).getAllByRole('link')[0]!;
		if (first !== link) first.addEventListener('click', followed);
		await fireEvent.keyDown(window, { key: 'Enter' });
		expect(followed).toHaveBeenCalledTimes(1);
		await waitFor(() => expect(selected).toHaveAttribute('data-read', 'true'));

		const other = screen.getByText('Seeded grid story').closest('article') as HTMLElement;
		expect(other).not.toHaveAttribute('data-read');
		const otherLink = within(other).getByRole('link');
		otherLink.addEventListener('click', followed);
		await fireEvent.click(otherLink);
		await waitFor(() => expect(other).toHaveAttribute('data-read', 'true'));
		// Sent at once, not batched: the page is leaving.
		expect(mock.seenBodies).toEqual([{ articleIds: ['story-1'] }, { articleIds: ['seed-1'] }]);
		mock.restore();
	});

});
