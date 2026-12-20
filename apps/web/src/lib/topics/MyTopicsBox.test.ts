import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MyTopics from './MyTopics.svelte';
import type { MyTopicsData, TopicState, TopicSummary } from './myTopics';

function summary(topicId: string, fields: Partial<TopicSummary> = {}): TopicSummary {
	return { topicId, name: topicId, level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [], ...fields };
}

function data(fields: Partial<MyTopicsData> = {}): MyTopicsData {
	return {
		summaries: [
			summary('israel', { name: 'Israel politics', shown: 6, filteredOut: 41, keywords: ['Knesset', 'Eisenkot'] }),
			summary('iran', { name: 'Iran war', shown: 9, filteredOut: 63 }),
			summary('fed', { name: 'Fed & rates', level: 'watch', filteredOut: 12 }),
		],
		states: new Map<string, TopicState>(),
		signedIn: true,
		canFollow: true,
		...fields,
	};
}

afterEach(cleanup);

describe('MyTopics', () => {
	it('lists each topic with a link, counts and a closed "why shown"', () => {
		render(MyTopics, { props: { data: data(), admin: true } });
		const box = screen.getByTestId('my-topics');
		const link = within(box).getByRole('link', { name: 'Israel politics' });
		expect(link.getAttribute('href')).toBe('/shell/topics/israel');
		expect(box.textContent).toContain('6 shown · 41 filtered out');
		const details = box.querySelectorAll('details');
		expect(details).toHaveLength(3);
		expect([...details].every((d) => !d.open)).toBe(true);
		expect(details[0]?.textContent).toContain('Core · keywords Knesset, Eisenkot');
		// The heading is plain text (NEWS-397: the box's heading link went with it); Edit topics is there signed in.
		expect(within(box).getByRole('heading', { name: 'My topics' }).querySelector('a')).toBeNull();
		expect(within(box).getByRole('link', { name: 'Edit topics' }).getAttribute('href')).toBe('/shell/admin/categories');
	});

	it('puts followed topics first and hides hidden ones behind a line with Unhide', async () => {
		const onState = vi.fn();
		const states = new Map<string, TopicState>([
			['fed', 'follow'],
			['iran', 'hide'],
		]);
		render(MyTopics, { props: { data: data({ states }), onState } });
		const names = screen.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/shell/topics/') && !a.getAttribute('href')?.endsWith('/edit'));
		expect(names.map((a) => a.textContent)).toEqual(['Fed & rates', 'Israel politics']);
		expect(screen.getByText('Following')).toBeTruthy();
		expect(screen.getByText(/1 hidden topic/)).toBeTruthy();
		const show = screen.getByRole('button', { name: 'Show' });
		expect(show.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(show);
		await fireEvent.click(screen.getByRole('button', { name: 'Unhide Iran war' }));
		expect(onState).toHaveBeenCalledWith('iran', null);
		// The side column links to Filtered-out stories.
		expect(screen.getByRole('link', { name: 'Filtered-out stories' }).getAttribute('href')).toBe('/shell/filtered');
	});

	it('leaves Edit topics out for a signed-in reader who is not the admin (NEWS-445)', () => {
		render(MyTopics, { props: { data: data(), admin: false } });
		const box = screen.getByTestId('my-topics');
		expect(within(box).queryByRole('link', { name: 'Edit topics' })).toBeNull();
		expect(within(box).getByRole('link', { name: 'Israel politics' })).toBeTruthy();
	});

	it('marks the current topic', () => {
		render(MyTopics, { props: { data: data(), currentTopicId: 'iran' } });
		expect(screen.getByRole('link', { name: 'Iran war' }).getAttribute('aria-current')).toBe('page');
	});

	it('signed out: no edit, hidden line or filtered link, and a sign-in link back to this page', () => {
		render(MyTopics, {
			props: {
				data: data({ signedIn: false, canFollow: false }),
				signInHref: '/shell/sign-in?next=%2Fshell%2Ftopics%2Firan',
			},
		});
		expect(screen.queryByRole('link', { name: 'Edit topics' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Filtered-out stories' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
			'/shell/sign-in?next=%2Fshell%2Ftopics%2Firan',
		);
	});

	it('no topics: says so', () => {
		render(MyTopics, { props: { data: data({ summaries: [] }) } });
		expect(screen.getByText('No topics yet.')).toBeTruthy();
	});

	// NEWS-397: the side column is the only layout; the dashboard box (NEWS-350) went with NEWS-386's heatmap.
	describe('side column', () => {
		function many(n: number): TopicSummary[] {
			return Array.from({ length: n }, (_, i) => summary(`t${i}`, { name: `Topic ${i}`, shown: i + 1, filteredOut: 2 }));
		}

		it('is the side card, not the dashboard panel', () => {
			render(MyTopics, { props: { data: data() } });
			const box = screen.getByTestId('my-topics');
			expect(box.classList.contains('side')).toBe(true);
			expect(box.classList.contains('panel')).toBe(false);
		});

		it('lists every topic, followed first, with no cap and no All topics link', () => {
			const states = new Map<string, TopicState>([['t6', 'follow']]);
			render(MyTopics, { props: { data: data({ summaries: many(8), states }) } });
			const box = screen.getByTestId('my-topics');
			expect(box.querySelectorAll('li.row')).toHaveLength(8);
			expect(box.querySelector('a.name')?.textContent).toBe('Topic 6');
			expect(within(box).queryByRole('link', { name: /All topics/ })).toBeNull();
		});

		it('puts counts under the name line with the shown number emphasized', () => {
			render(MyTopics, { props: { data: data() } });
			const row = screen.getByTestId('my-topics').querySelector('li.row') as HTMLElement;
			expect(row.querySelector('.line .counts')).toBeNull();
			const counts = row.querySelector(':scope > .counts') as HTMLElement;
			expect(counts.textContent?.replace(/\s+/g, ' ').trim()).toBe('6 shown · 41 filtered out');
			expect(counts.querySelector('.shown-n.strong')?.textContent).toBe('6');
		});

		it('dims topics with 0 shown and does not emphasize the 0', () => {
			render(MyTopics, { props: { data: data() } });
			const rows = screen.getByTestId('my-topics').querySelectorAll('li.row');
			expect(rows[0]?.classList.contains('quiet')).toBe(false);
			const fed = rows[2] as HTMLElement;
			expect(fed.classList.contains('quiet')).toBe(true);
			expect(fed.querySelector('.shown-n')?.classList.contains('strong')).toBe(false);
		});

		it('keeps why shown closed, Edit topics and the Following tag', () => {
			const states = new Map<string, TopicState>([['iran', 'follow']]);
			render(MyTopics, { props: { data: data({ states }), admin: true } });
			const box = screen.getByTestId('my-topics');
			expect([...box.querySelectorAll('details')].every((d) => !d.open)).toBe(true);
			expect(within(box).getByRole('link', { name: 'Edit topics' })).toBeTruthy();
			expect(within(box).getByText('Following')).toBeTruthy();
		});
	});
});
