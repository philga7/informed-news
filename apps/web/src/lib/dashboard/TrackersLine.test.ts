import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TrackersLine, { type Trackers } from './TrackersLine.svelte';

const none: Trackers = { stories: [], weather: null };
const three: Trackers = {
	stories: [
		{ id: 's1', title: 'Israel election', newCount: 2 },
		{ id: 's/2', title: 'Iran war', newCount: 1 },
	],
	weather: { newCount: 1 },
};

function renderLine(
	props: Partial<{
		trackers: Trackers;
		cfpNew: number;
		showSwitch: boolean;
		onlyWithNews: boolean;
		onToggle: (on: boolean) => void;
	}> = {},
) {
	return render(TrackersLine, {
		props: { trackers: none, cfpNew: 0, showSwitch: true, onlyWithNews: false, onToggle: () => {}, ...props },
	});
}

afterEach(() => cleanup());

describe('TrackersLine (NEWS-340)', () => {
	it('says 0 trackers have news and shows no pills', () => {
		renderLine();
		expect(screen.getByRole('heading', { name: '0 trackers have news' })).toBeVisible();
		expect(screen.queryAllByRole('link')).toHaveLength(0);
	});

	it('says 1 tracker has news for a single one', () => {
		renderLine({ trackers: { stories: [{ id: 's1', title: 'Iran war', newCount: 1 }], weather: null } });
		expect(screen.getByRole('heading', { name: '1 tracker has news' })).toBeVisible();
	});

	it('counts stories, CFP and Weather as trackers', () => {
		renderLine({ trackers: three, cfpNew: 11 });
		expect(screen.getByRole('heading', { name: '4 trackers have news' })).toBeVisible();
	});

	it('leaves CFP out of the count and the pills when nothing in it is new', () => {
		renderLine({ trackers: three, cfpNew: 0 });
		expect(screen.getByRole('heading', { name: '3 trackers have news' })).toBeVisible();
		expect(screen.queryByRole('link', { name: /CFP/ })).toBeNull();
	});

	it('links each story pill to its story, and CFP and Weather to their blocks, in order', () => {
		renderLine({ trackers: three, cfpNew: 11 });
		const links = screen.getAllByRole('link');
		expect(links.map((link) => link.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Israel election +2',
			'Iran war +1',
			'CFP roundups +11',
			'Weather +1',
		]);
		expect(links.map((link) => link.getAttribute('href'))).toEqual([
			'/shell/story/s1',
			'/shell/story/s%2F2',
			'#cfp',
			'#morning-weather',
		]);
	});

	it('shows the switch off at first and reports a toggle', async () => {
		const onToggle = vi.fn();
		renderLine({ trackers: three, onToggle });
		const toggle = screen.getByRole('switch', { name: 'Only trackers with news' });
		expect(toggle).toHaveAttribute('aria-checked', 'false');
		await fireEvent.click(toggle);
		expect(onToggle).toHaveBeenCalledWith(true);
	});

	it('shows the switch on when asked', () => {
		renderLine({ onlyWithNews: true });
		expect(screen.getByRole('switch', { name: 'Only trackers with news' })).toHaveAttribute('aria-checked', 'true');
	});

	it('hides the switch for the password-only sign-in', () => {
		renderLine({ trackers: three, showSwitch: false });
		expect(screen.queryByRole('switch')).toBeNull();
	});
});
