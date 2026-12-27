import { describe, expect, it } from 'vitest';
import type { BreakingItem } from './breakingItem';
import type { DashboardStory } from './DevelopingList.svelte';
import {
	defaultScope,
	followedIds,
	parsePanelSettings,
	readScope,
	shownPanels,
	yoursOnly,
	SCOPE_KEY,
} from './homePanels';

const story = (id: string, follow: boolean, hubId: string | null = null): DashboardStory => ({
	id,
	title: id,
	role: hubId === null ? 'hub' : 'branch',
	status: 'developing',
	nowSummary: null,
	latestEntryAt: '2026-12-18T12:00:00.000Z',
	latestEntryPrecision: null,
	newCount: follow ? 2 : 0,
	readUpTo: null,
	categories: [],
	followState: follow ? 'follow' : null,
	hubTitle: null,
	hubId,
	private: false,
});

const breaking = (id: string, storyId: string | null): BreakingItem =>
	({ id, storyId, occurredAt: '2026-12-18T11:00:00.000Z' }) as unknown as BreakingItem;

describe('parsePanelSettings (NEWS-459)', () => {
	it('reads the panels object of a /api/me/settings answer', () => {
		expect(parsePanelSettings({ ok: true, panels: { moving: true, cfp: false, morning: true } })).toEqual({
			moving: true,
			cfp: false,
			morning: true,
		});
	});

	it('keeps only true or false values, and gives null for anything that is not an answer', () => {
		expect(parsePanelSettings({ ok: true, panels: { cfp: 'no', quiet: false } })).toEqual({ quiet: false });
		expect(parsePanelSettings({ ok: false })).toBeNull();
		expect(parsePanelSettings(null)).toBeNull();
		expect(parsePanelSettings({ ok: true, panels: [] })).toBeNull();
	});
});

describe('shownPanels (NEWS-459): one Home, drawn from panel settings', () => {
	it('leaves Stories and Quiet out until the account opts in, with or without settings (NEWS-518)', () => {
		const context = { admin: false, morningSent: false };
		expect([...shownPanels(null, context)].sort()).toEqual(['cfp', 'moving', 'topics', 'trackers']);
		expect([...shownPanels({}, context)].sort()).toEqual(['cfp', 'moving', 'topics', 'trackers']);
		expect([...shownPanels({ stories: false, quiet: false }, context)].sort()).toEqual([
			'cfp',
			'moving',
			'topics',
			'trackers',
		]);
	});

	it('shows Stories and Quiet when the settings turn them on, each on its own (NEWS-518)', () => {
		const context = { admin: false, morningSent: false };
		const both = shownPanels({ stories: true, quiet: true }, context);
		expect([...both].sort()).toEqual(['cfp', 'moving', 'quiet', 'stories', 'topics', 'trackers']);
		expect(shownPanels({ stories: true }, context).has('quiet')).toBe(false);
		expect(shownPanels({ quiet: true }, context).has('stories')).toBe(false);
	});

	it('keeps Trackers on whatever the settings say', () => {
		expect(shownPanels({ trackers: false }, { admin: false, morningSent: false }).has('trackers')).toBe(true);
	});

	it('hides a panel its setting turns off', () => {
		const shown = shownPanels({ cfp: false, topics: false, moving: true }, { admin: false, morningSent: false });
		expect(shown.has('cfp')).toBe(false);
		expect(shown.has('topics')).toBe(false);
		expect(shown.has('moving')).toBe(true);
	});

	it('shows Morning only when the settings list it as on and the dashboard sent it', () => {
		expect(shownPanels({ morning: true }, { admin: true, morningSent: true }).has('morning')).toBe(true);
		expect(shownPanels({ morning: false }, { admin: true, morningSent: true }).has('morning')).toBe(false);
		expect(shownPanels({ morning: true }, { admin: true, morningSent: false }).has('morning')).toBe(false);
	});

	it('never shows Morning to an account whose settings do not list it, even if the dashboard sent it', () => {
		expect(shownPanels({ moving: true }, { admin: false, morningSent: true }).has('morning')).toBe(false);
	});

	it('with no settings (no account, or the read failed), Morning follows admin', () => {
		expect(shownPanels(null, { admin: true, morningSent: true }).has('morning')).toBe(true);
		expect(shownPanels(null, { admin: false, morningSent: true }).has('morning')).toBe(false);
		expect(shownPanels(null, { admin: false, morningSent: false }).has('cfp')).toBe(true);
	});
});

describe('Yours and All (NEWS-459)', () => {
	const developing = [story('a', true), story('b', false), story('c', false, 'a')];
	const quiet = [story('q', true)];

	it('collects the followed story ids from Developing and Quiet', () => {
		expect([...followedIds(developing, quiet)].sort()).toEqual(['a', 'q']);
	});

	it('Yours keeps followed stories and Breaking about a followed story', () => {
		const items = [breaking('b1', 'a'), breaking('b2', 'b'), breaking('b3', null), breaking('b4', 'q')];
		const yours = yoursOnly(items, developing, followedIds(developing, quiet));
		expect(yours.developing.map((s) => s.id)).toEqual(['a']);
		expect(yours.breaking.map((b) => b.id)).toEqual(['b1', 'b4']);
	});

	it('defaults to Yours when the account follows something, All otherwise; a stored choice wins', () => {
		expect(defaultScope(null, true)).toBe('yours');
		expect(defaultScope(null, false)).toBe('all');
		expect(defaultScope('all', true)).toBe('all');
		expect(defaultScope('yours', false)).toBe('yours');
	});

	it('reads only a known stored scope', () => {
		const store = new Map<string, string>();
		const storage = { getItem: (key: string) => store.get(key) ?? null };
		expect(readScope(storage)).toBeNull();
		store.set(SCOPE_KEY, 'all');
		expect(readScope(storage)).toBe('all');
		store.set(SCOPE_KEY, 'everything');
		expect(readScope(storage)).toBeNull();
		expect(
			readScope({
				getItem: () => {
					throw new Error('storage off');
				},
			}),
		).toBeNull();
	});
});
