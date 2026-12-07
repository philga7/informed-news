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
		render(MyTopics, { props: { data: data() } });
		const box = screen.getByTestId('my-topics');
		const link = within(box).getByRole('link', { name: 'Israel politics' });
		expect(link.getAttribute('href')).toBe('/shell/topics/israel');
		expect(box.textContent).toContain('6 shown · 41 filtered out');
		const details = box.querySelectorAll('details');
		expect(details).toHaveLength(3);
		expect([...details].every((d) => !d.open)).toBe(true);
		expect(details[0]?.textContent).toContain('Core · keywords Knesset, Eisenkot');
		// The box heading opens All topics; Edit topics is there signed in.
		expect(within(box).getByRole('link', { name: 'My topics' }).getAttribute('href')).toBe('/shell/topics');
		expect(within(box).getByRole('link', { name: 'Edit topics' }).getAttribute('href')).toBe('/shell/topics/edit');
	});

	it('puts followed topics first and hides hidden ones behind a line with Unhide', async () => {
		const onState = vi.fn();
		const states = new Map<string, TopicState>([
			['fed', 'follow'],
			['iran', 'hide'],
		]);
		render(MyTopics, { props: { data: data({ states }), variant: 'side', onState } });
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

	it('marks the current topic', () => {
		render(MyTopics, { props: { data: data(), variant: 'side', currentTopicId: 'iran' } });
		expect(screen.getByRole('link', { name: 'Iran war' }).getAttribute('aria-current')).toBe('page');
	});

	it('signed out: no edit, hidden line or filtered link, and a sign-in link back to this page', () => {
		render(MyTopics, {
			props: {
				data: data({ signedIn: false, canFollow: false }),
				variant: 'side',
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

	describe('dashboard box (NEWS-350)', () => {
		function many(n: number): TopicSummary[] {
			return Array.from({ length: n }, (_, i) => summary(`t${i}`, { name: `Topic ${i}`, shown: i + 1, filteredOut: 2 }));
		}

		it('caps at 4 rows, followed first, with a link to All topics', () => {
			const states = new Map<string, TopicState>([['t6', 'follow']]);
			render(MyTopics, { props: { data: data({ summaries: many(8), states }) } });
			const box = screen.getByTestId('my-topics');
			expect(box.querySelectorAll('li.row')).toHaveLength(4);
			const names = [...box.querySelectorAll('a.name')].map((a) => a.textContent);
			expect(names).toEqual(['Topic 6', 'Topic 0', 'Topic 1', 'Topic 2']);
			const all = within(box).getByRole('link', { name: /All topics/ });
			expect(all.getAttribute('href')).toBe('/shell/topics');
		});

		it('has no All topics footer link when nothing is omitted', () => {
			render(MyTopics, { props: { data: data() } });
			expect(screen.queryByRole('link', { name: /All topics/ })).toBeNull();
		});

		it('the side variant keeps the full list', () => {
			render(MyTopics, { props: { data: data({ summaries: many(8) }), variant: 'side' } });
			expect(screen.getByTestId('my-topics').querySelectorAll('li.row')).toHaveLength(8);
		});

		it('puts counts on the name line with the shown number emphasized', () => {
			render(MyTopics, { props: { data: data() } });
			const row = screen.getByTestId('my-topics').querySelector('li.row') as HTMLElement;
			const line = row.querySelector('.line') as HTMLElement;
			expect(line.querySelector('a.name')?.textContent).toBe('Israel politics');
			const counts = line.querySelector('.counts') as HTMLElement;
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

		it('is a rounded tinted panel, without flat row dividers', () => {
			render(MyTopics, { props: { data: data() } });
			const box = screen.getByTestId('my-topics');
			expect(box.classList.contains('panel')).toBe(true);
			expect(box.classList.contains('side')).toBe(false);
			expect(box.querySelector('.list')?.classList.contains('divided')).toBe(false);
		});

		it('keeps why shown closed, Edit topics and the Following tag', () => {
			const states = new Map<string, TopicState>([['iran', 'follow']]);
			render(MyTopics, { props: { data: data({ states }) } });
			const box = screen.getByTestId('my-topics');
			expect([...box.querySelectorAll('details')].every((d) => !d.open)).toBe(true);
			expect(within(box).getByRole('link', { name: 'Edit topics' })).toBeTruthy();
			expect(within(box).getByText('Following')).toBeTruthy();
		});
	});
});
