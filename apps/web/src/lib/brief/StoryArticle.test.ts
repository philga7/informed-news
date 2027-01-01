import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StoryArticle from './StoryArticle.svelte';
import type { BriefStory } from './briefClient';

const story = {
	id: 'a',
	title: 'Grid story',
	cluster_number: 1,
	informed_article_id: 'a',
	informed_added_by_you: true,
	articles: [{ title: 'The piece', link: 'https://example.com/piece', domain: 'example.com' }],
} satisfies BriefStory;

function draw(props: { expanded?: boolean; admin?: boolean; onToggle?: () => void } = {}) {
	render(StoryArticle, {
		props: {
			story,
			storyIndex: 0,
			expanded: props.expanded ?? false,
			blurred: false,
			blurKeywords: [],
			selected: false,
			linked: false,
			shared: false,
			read: false,
			onToggle: props.onToggle ?? (() => {}),
			onReveal: () => {},
			onReadToggle: () => {},
			onRemoved: () => {},
			admin: props.admin ?? false,
		},
	});
}

afterEach(cleanup);

describe('StoryArticle (NEWS-572)', () => {
	it('shows the headline, that it was added by hand, and the original link, with nothing to open', () => {
		draw();
		expect(screen.getByText('Grid story')).toBeVisible();
		expect(screen.getByText('Added by you')).toBeVisible();
		expect(screen.getByRole('link', { name: 'example.com' })).toHaveAttribute('href', 'https://example.com/piece');
		expect(screen.queryByRole('button', { name: 'Grid story' })).toBeNull();
		expect(screen.queryByText(/summary|full story/i)).toBeNull();
	});

	it("opens the admin's Remove and Less like this from the headline", async () => {
		const onToggle = vi.fn();
		draw({ admin: true, onToggle });
		const title = screen.getByRole('button', { name: 'Grid story' });
		expect(title).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByRole('region', { name: 'Story actions' })).toBeNull();
		await fireEvent.click(title);
		expect(onToggle).toHaveBeenCalledTimes(1);
		cleanup();

		draw({ admin: true, expanded: true });
		expect(screen.getByRole('region', { name: 'Story actions' })).toBeVisible();
		expect(screen.getByTestId('seed-remove')).toBeInTheDocument();
		expect(screen.getByTestId('less-like-this')).toBeInTheDocument();
	});
});
