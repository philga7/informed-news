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
});
