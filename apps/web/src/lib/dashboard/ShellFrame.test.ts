import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_POLL_MS } from '$lib/brief/briefClient';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import ShellFrame from './ShellFrame.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }));

function overview(running: boolean) {
	return {
		ok: true,
		fixture: true,
		version: '9.9.9',
		signedIn: true,
		keysOn: true,
		refresh: { running, runningSince: running ? '2026-12-04T15:00:00.000Z' : null, last: { ok: true, completedAt: '2026-12-04T15:05:00.000Z' } },
	};
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('ShellFrame header (NEWS-340)', () => {
	it('watches a running refresh until it ends, then enables Refresh again', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let running = true;
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview(running));
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: null, admin: true });
			if (url === '/api/dashboard/updates') {
				return jsonResponse(200, { ok: true, updates: { storiesAt: null, cfpAt: null, alertsAt: null } });
			}
			return jsonResponse(404, { ok: false });
		});
		try {
			render(ShellFrame, { props: { children } });
			expect(await screen.findByRole('button', { name: 'Refreshing…' })).toBeDisabled();
			running = false;
			await vi.advanceTimersByTimeAsync(REFRESH_POLL_MS);
			expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled();
		} finally {
			mock.restore();
		}
	});
});

describe('ShellFrame header on a phone (NEWS-344)', () => {
	it('has one short "Updated … · next …" line that opens the other times', async () => {
		const mock = installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, { ...overview(false), refresh: { ...overview(false).refresh, nextAt: '2026-12-05T14:00:00.000Z' } });
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: null, admin: true });
			if (url === '/api/dashboard/updates') {
				return jsonResponse(200, {
					ok: true,
					updates: { storiesAt: '2026-12-04T15:00:00.000Z', cfpAt: '2026-12-04T15:02:00.000Z', alertsAt: null },
				});
			}
			return jsonResponse(404, { ok: false });
		});
		try {
			render(ShellFrame, { props: { children } });
			const fold = await screen.findByRole('button', { name: /^Updated / });
			expect(fold).toHaveAttribute('aria-expanded', 'false');
			expect(fold).toHaveAttribute('aria-controls', 'shell-header-times');
			expect(fold.textContent).toMatch(/Updated .+ · next .+/);
			expect(fold.textContent).not.toMatch(/CFP/);
			fold.click();
			await vi.waitFor(() => expect(fold).toHaveAttribute('aria-expanded', 'true'));
			expect(document.getElementById('shell-header-times')?.textContent).toMatch(/CFP/);
			// One Refresh, whatever the width: the phone layout moves it, it does not copy it.
			expect(screen.getAllByRole('button', { name: 'Refresh' })).toHaveLength(1);
		} finally {
			mock.restore();
		}
	});
});

describe('ShellFrame link color vs the header nav (NEWS-366)', () => {
	// jsdom does not apply component CSS, so this reads the source: the frame's blanket
	// link color must not match header links, whose dim color lives in ShellHeader.
	it('keeps the content link color off the header nav', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellFrame.svelte'), 'utf8');
		const rules = [...source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
		const linkColor = rules.filter(([, selector, body]) => /\ba\b/.test(selector) && /(^|[;\s])color:/.test(body) && /\.(dash|shell-frame)\b/.test(selector) && !/\.(?!dash\b|shell-frame\b|shell-header\b)[\w-]/.test(selector));
		expect(linkColor).toHaveLength(1);
		expect(linkColor[0][1]).toMatch(/:not\(\s*(:where\(\s*)?(\.shell-header|nav)\b[^)]*\ba\s*\)/);
		// NEWS-369: zero specificity, so any single-class color on a content link wins. The
		// whole selector sits in one :where(), with nothing outside it.
		expect(linkColor[0][1].trim()).toMatch(/^:global\(:where\([^]*\)\)$/);
	});

	// The rule is global (Svelte cannot scope a zero-specificity :where), so it must be rooted
	// at a class only ShellFrame's own root carries. Home, the story page and Sign in have
	// their own `.dash` roots; a `.dash` root would leak onto them after a client-side visit.
	it('is rooted at ShellFrame\'s own class, so it cannot match a .dash outside the frame', () => {
		const source = readFileSync(join(import.meta.dirname, 'ShellFrame.svelte'), 'utf8');
		const style = source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');
		const selector = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, s, body]) => /:where\(/.test(s) && /\ba\b/.test(s) && /(^|[;\s])color:/.test(body))?.[1] ?? '';
		expect(selector).toMatch(/:where\(\s*\.shell-frame\s+a\b/);
		expect(selector).not.toMatch(/(^|[^-\w])\.dash\b/);
		// The frame's own root carries that class.
		const markup = source.slice(0, source.indexOf('<style>'));
		expect(markup).toMatch(/<div class="dash shell-frame">/);
	});

	it('does not add the frame class to the other .dash roots', () => {
		const roots = ['DashboardHome.svelte', '../../routes/shell/story/[id]/+page.svelte', '../../routes/shell/sign-in/+page.svelte'];
		for (const file of roots) {
			const source = readFileSync(join(import.meta.dirname, file), 'utf8');
			expect(source, file).not.toMatch(/shell-frame/);
		}
	});
});

describe('ShellFrame Admin link (NEWS-463)', () => {
	function mount(admin: boolean) {
		installBriefFetchMock(({ url }) => {
			if (url === '/api/brief/overview') return jsonResponse(200, overview(false));
			if (url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin });
			if (url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: { storiesAt: null, cfpAt: null, alertsAt: null } });
			return jsonResponse(404, { ok: false });
		});
		render(ShellFrame, { props: { children } });
	}

	it('shows Admin to the operator beside Search and Settings', async () => {
		mount(true);
		expect(await screen.findByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/shell/admin');
		expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
	});

	it('shows no Admin link to a reader', async () => {
		mount(false);
		await screen.findByRole('link', { name: 'Settings' });
		expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
	});
});
