import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DashboardHome from '$lib/dashboard/DashboardHome.svelte';
import StoryPage from '../../routes/shell/story/[id]/+page.svelte';
import LoadingStatus from './LoadingStatus.svelte';
import Skeleton from './Skeleton.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(), replaceState: vi.fn() }));

/** NEWS-362: static skeletons on Home and the story page while their data loads. */

let restore: (() => void) | null = null;

afterEach(() => {
	cleanup();
	restore?.();
	restore = null;
});

/** Holds /api/me until `release` runs, so the page stays in its loading view. */
function holdMe(after: 'signed-out' | 'none' = 'none') {
	let release: () => void = () => {};
	const held = new Promise<Response>((resolve) => {
		release = () => resolve(after === 'signed-out' ? jsonResponse(401, { ok: false }) : jsonResponse(500, {}));
	});
	const mock = installBriefFetchMock(({ url }) => {
		if (url === '/api/me') return held;
		return jsonResponse(404, { ok: false });
	});
	restore = mock.restore;
	return () => release();
}

describe('Skeleton (NEWS-362)', () => {
	it('is hidden from assistive tech', () => {
		const { container } = render(Skeleton, { props: { kind: 'bar', width: '40%' } });
		const bar = container.querySelector('[data-skeleton]');
		expect(bar).toHaveAttribute('aria-hidden', 'true');
		expect(bar).toHaveStyle({ width: '40%' });
	});

	it('is static: no animation or transition anywhere in its style', () => {
		const source = readFileSync(join(import.meta.dirname, 'Skeleton.svelte'), 'utf8');
		const css = source.slice(source.indexOf('<style>'));
		expect(css).not.toMatch(/animation|@keyframes|transition/);
	});

	it('has one visually hidden "Loading…" status line', () => {
		render(LoadingStatus);
		const status = screen.getByRole('status');
		expect(status).toHaveTextContent('Loading…');
		expect(status.className).toMatch(/sr-only/);
	});
});

describe('Home while it loads (NEWS-362)', () => {
	it('draws the skeleton in the grid areas, with one status line and no topic names', async () => {
		const release = holdMe();
		const { container } = render(DashboardHome);
		const skeleton = container.querySelector('[data-skeleton-page="home"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton).toHaveAttribute('aria-hidden', 'true');
		const areas = [...(skeleton?.querySelectorAll<HTMLElement>('[data-area]') ?? [])].map((el) => el.dataset.area);
		// NEWS-391: the same DOM order as the loaded Home, which is the phone's visual order. Quiet
		// starts off (NEWS-518), so it has no placeholder.
		expect(areas).toEqual(['trackers', 'moving', 'morning', 'developing', 'topics', 'cfp']);
		expect(skeleton?.querySelector('[data-column="left"]')).toBeNull();
		expect(skeleton?.querySelector('[data-column="right"]')).not.toBeNull();
		// Topic tiles are neutral: no names, so a hidden topic never flashes.
		expect(skeleton?.querySelector('[data-area="topics"]')?.textContent?.trim()).toBe('');
		expect(screen.getAllByRole('status')).toHaveLength(1);
		expect(screen.getByRole('status')).toHaveTextContent('Loading…');
		expect(screen.queryByRole('heading', { name: /Stories · following first/ })).not.toBeInTheDocument();
		release();
	});

	it('replaces the skeleton with the sign-in link when signed out', async () => {
		const release = holdMe('signed-out');
		const { container } = render(DashboardHome);
		expect(container.querySelector('[data-skeleton-page="home"]')).not.toBeNull();
		release();
		await screen.findByRole('link', { name: 'Sign in to see the dashboard' });
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('puts each skeleton area in the loaded grid area, by the same classes', () => {
		const release = holdMe();
		const { container } = render(DashboardHome);
		const skeleton = container.querySelector('[data-skeleton-page="home"]');
		expect(skeleton?.querySelector(':scope > .grid')).not.toBeNull();
		for (const area of skeleton?.querySelectorAll<HTMLElement>('[data-area]') ?? []) {
			expect(area.classList.contains('area')).toBe(true);
			expect(area.classList.contains(area.dataset.area ?? '')).toBe(true);
		}
		expect(skeleton?.querySelector('[data-column="right"]')?.classList.contains('column')).toBe(true);
		release();
	});
});

describe('the story page while it loads (NEWS-362)', () => {
	it('draws a skeleton title, timeline rows and rail, with one status line', () => {
		const release = holdMe();
		const { container } = render(StoryPage);
		const skeleton = container.querySelector('[data-skeleton-page="story"]');
		expect(skeleton).not.toBeNull();
		expect(skeleton).toHaveAttribute('aria-hidden', 'true');
		expect(skeleton?.querySelector('[data-skeleton-part="title"]')).not.toBeNull();
		expect(skeleton?.querySelectorAll('[data-skeleton-part="entry"]')).toHaveLength(3);
		expect(skeleton?.querySelectorAll('[data-skeleton-part="rail"]')).toHaveLength(4);
		expect(screen.getAllByRole('status')).toHaveLength(1);
		release();
	});

	it('replaces the skeleton with the sign-in link when signed out', async () => {
		const release = holdMe('signed-out');
		const { container } = render(StoryPage);
		release();
		await screen.findByRole('link', { name: 'Sign in to see this story' });
		expect(container.querySelector('[data-skeleton-page]')).toBeNull();
	});
});
