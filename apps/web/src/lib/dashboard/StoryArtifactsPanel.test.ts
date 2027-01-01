import { fireEvent, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { renderOpen } from './openCards';
import StoryRail from './StoryRail.svelte';
import { artifactTitle, readStoryRail, storyRailVisible, type Artifact, type ArtifactStub, type StoryRail as Rail } from './storyRail';

const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };

const item = (index: number, extra: Partial<Artifact> = {}): Artifact => ({
	id: `a${index}`,
	type: 'Report',
	title: `Record ${index}`,
	issuer: 'IAEA',
	url: `https://example.gov/${index}`,
	date: '2025-05-31',
	reference: null,
	...extra,
});

function draw(artifacts: (Artifact | ArtifactStub)[], extra: Partial<Rail> = {}, storyId = 's') {
	return renderOpen(StoryRail, { props: { rail: { ...empty, artifacts, ...extra }, entries: [], storyId } });
}

const panel = () => screen.getByRole('region', { name: 'ARTIFACTS' });

describe('ARTIFACTS on the story rail (NEWS-515)', () => {
	it('draws the type, date, title linked to the record in a new tab, and issuer', () => {
		draw([item(0, { type: 'Order', title: 'Reimposing Certain Sanctions', reference: 'EO 13846', issuer: 'White House', date: '2018-08-06' })]);
		expect(within(panel()).getByText('Order')).toBeVisible();
		expect(within(panel()).getByText('Aug 6, 2018')).toBeVisible();
		expect(within(panel()).getByText('White House')).toBeVisible();
		const link = within(panel()).getByRole('link', { name: 'Reimposing Certain Sanctions (EO 13846)' });
		expect(link).toHaveAttribute('href', 'https://example.gov/0');
		expect(link).toHaveAttribute('target', '_blank');
	});

	it('shows five of seven, opens to all in place, and starts closed on another story', async () => {
		const seven = Array.from({ length: 7 }, (_, i) => item(i));
		const view = draw(seven);
		expect(within(panel()).getAllByRole('listitem')).toHaveLength(5);
		expect(within(panel()).getByText('5 of 7')).toBeVisible();
		await fireEvent.click(within(panel()).getByRole('button', { name: 'Show all 7' }));
		expect(within(panel()).getAllByRole('listitem')).toHaveLength(7);
		expect(within(panel()).queryByText('5 of 7')).not.toBeInTheDocument();
		expect(within(panel()).getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
		await view.rerender({ rail: { ...empty, artifacts: seven }, storyId: 'other' });
		expect(within(panel()).getAllByRole('listitem')).toHaveLength(5);
	});

	it('shows no count or button for five, no date when there is none, and a removed one as a line', () => {
		draw([item(0, { date: null }), { id: 'x', removed: { text: 'Removed on 2026-12-26: withdrawn' } }]);
		expect(within(panel()).queryByRole('button')).not.toBeInTheDocument();
		expect(panel().querySelector('time')).toBeNull();
		expect(within(panel()).getByText('Removed on 2026-12-26: withdrawn')).toBeVisible();
		expect(within(panel()).getAllByRole('link')).toHaveLength(1);
	});

	it('sits just above Sources, and has no heading when there are none', () => {
		const rest: Partial<Rail> = {
			dates: [{ startsOn: '2026-12-28', endsOn: null, label: 'Vote' }],
			sources: { groups: [{ label: null, outlets: [{ name: 'AP', count: 1, url: null }] }], note: null },
		};
		const { unmount } = draw([item(0)], rest);
		expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
			'ARTIFACTS', 'SOURCES - CITED IN THESE ENTRIES',
		]);
		unmount();
		draw([], rest);
		expect(screen.queryByRole('heading', { name: 'ARTIFACTS' })).not.toBeInTheDocument();
	});
});

describe('reading artifacts from the rail (NEWS-515)', () => {
	const sent = { id: 'a', type: 'executive_order', title: 'T', issuer: 'White House', url: 'https://example.gov/a', date: '2018-08-06', reference: 'EO 1' };

	it('reads records and stubs, names the type, and leaves out what it cannot draw', () => {
		const base = { ok: true, ...empty };
		expect(readStoryRail(base)?.artifacts).toEqual([]);
		const rail = readStoryRail({
			...base,
			artifacts: [
				sent,
				{ ...sent, id: 'b', type: 'treaty', date: 'soon', reference: '' },
				{ id: 'c', removed: { text: 'Removed' } },
				{ ...sent, id: 'd', url: 'javascript:alert(1)' },
				{ ...sent, id: 'e', title: null },
				'x',
			],
		});
		expect(rail?.artifacts).toEqual([
			{ ...sent, type: 'Order' },
			{ ...sent, id: 'b', type: 'Document', date: null, reference: null },
			{ id: 'c', removed: { text: 'Removed' } },
		]);
	});

	it('adds the reference only when the title lacks it, and shows the rail on its own', () => {
		expect(artifactTitle(item(0, { title: 'Resolution 2231 (2015)', reference: 'Resolution 2231' }))).toBe('Resolution 2231 (2015)');
		expect(artifactTitle(item(0, { reference: 'GOV/2025/24' }))).toBe('Record 0 (GOV/2025/24)');
		expect(storyRailVisible({ ...empty, artifacts: [item(0)] }, [])).toBe(true);
	});
});
