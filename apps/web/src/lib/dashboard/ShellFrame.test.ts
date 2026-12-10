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
		const linkColor = rules.filter(([, selector, body]) => /\ba\b/.test(selector) && /^\s*\.dash\b|:where\(\s*\.dash\b/.test(selector) && /(^|[;\s])color:/.test(body) && !/\.(?!dash\b|shell-header\b)[\w-]/.test(selector));
		expect(linkColor).toHaveLength(1);
		expect(linkColor[0][1]).toMatch(/:not\(\s*(:where\(\s*)?(\.shell-header|nav)\b[^)]*\ba\s*\)/);
		// NEWS-369: zero specificity, so any single-class color on a content link wins. The
		// whole selector sits in one :where(), with nothing outside it.
		expect(linkColor[0][1].trim()).toMatch(/^:global\(:where\([^]*\)\)$/);
	});
});
