import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderOpen } from './openCards';
import StoryRail from './StoryRail.svelte';
import { readStoryRail, type StoryRail as Rail } from './storyRail';

const NOW = new Date('2026-12-20T18:00:00');
const empty: Rail = { seats: [], dates: [], sources: { groups: [], note: null }, related: [] };
const tanker = { id: 'b:2', occurredAt: '2026-12-20T09:00:00Z', headline: 'Tanker hit', label: 'reported' as const, storyId: 's', entryId: null };
const flash = { id: 'b 1', occurredAt: '2026-12-20T10:00:00Z', headline: 'Strike reported', label: 'reported' as const, storyId: 's', entryId: null };

function draw(admin: boolean) {
	return renderOpen(StoryRail, {
		props: {
			rail: { ...empty, breaking: [{ ...flash, matched: true }, { ...tanker, matched: true }, { ...tanker, id: 'b:3', headline: 'Named by its poster' }] },
			entries: [],
			now: NOW,
			storyId: 's',
			admin,
		},
	});
}

const row = (text: string) => within(screen.getByText(text).closest('li') as HTMLElement);

afterEach(() => vi.unstubAllGlobals());

describe('matched automatically (NEWS-534)', () => {
	it('marks only the items the site matched, and gives a reader no button', () => {
		draw(false);
		expect(row('Tanker hit').getByText('matched automatically')).toBeVisible();
		expect(row('Strike reported').getByText('matched automatically')).toBeVisible();
		expect(row('Named by its poster').queryByText('matched automatically')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /unlink/i })).not.toBeInTheDocument();
	});

	it('lets the operator unlink one after asking, and takes the row away', async () => {
		const calls = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"ok":true}', { status: 200 }));
		vi.stubGlobal('fetch', calls);
		draw(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink: Strike reported' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Keep the link: Strike reported' }));
		expect(calls).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink: Strike reported' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink for good: Strike reported' }));
		await vi.waitFor(() => expect(screen.queryByText('Strike reported')).not.toBeInTheDocument());
		expect(calls.mock.calls[0]?.[0]).toMatch(/\/api\/admin\/matches\/breaking\/b%201\/remove$/);
		expect(calls.mock.calls[0]?.[1]?.method).toBe('POST');

		await fireEvent.click(screen.getByRole('button', { name: 'Unlink: Tanker hit' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink for good: Tanker hit' }));
		await vi.waitFor(() => expect(screen.queryByText('Tanker hit')).not.toBeInTheDocument());
		expect(calls.mock.calls[1]?.[0]).toMatch(/\/api\/admin\/matches\/breaking\/b%3A2\/remove$/);
		expect(screen.getByText('Named by its poster')).toBeVisible();
	});

	it('keeps the row and says so when the server refuses', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":false}', { status: 503 })));
		draw(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink: Tanker hit' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Unlink for good: Tanker hit' }));
		expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't unlink. Try again.");
		expect(screen.getByText('Tanker hit')).toBeVisible();
	});

	it('reads the mark from the rail', () => {
		const rail = readStoryRail({ ok: true, ...empty, breaking: [{ ...flash, matched: true }, tanker] });
		expect(rail?.breaking?.map((item) => 'matched' in item)).toEqual([true, false]);
	});
});
