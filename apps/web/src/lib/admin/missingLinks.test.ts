import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import DashboardHome from '$lib/dashboard/DashboardHome.svelte';
import AdminChecksPage from './AdminChecksPage.svelte';
import MissingLinksLine from './MissingLinksLine.svelte';
import { agentMessage, missingLinksText, readMissingLinks, type MissingLinkGroup } from './missingLinks';

/** NEWS-547: entries with no source link, on Home and Checks, for the admin alone. */

const at = new Date().toISOString();
const group = (storyId: string, title: string, ids: string[], agentName = 'story-desk'): MissingLinkGroup => ({
	storyId,
	storyTitle: title,
	agentName,
	entries: ids.map((id) => ({ id, headline: `Headline ${id}`, receivedAt: at })),
});
const IRAN = group('desk:iran', 'Iran and Hormuz', ['desk:iran:2', 'desk:iran:1']);
const FED = group('desk:fed', 'The Fed', ['desk:fed:1'], 'claude-runner');

const emptyDashboard = {
	ok: true,
	developing: [],
	quiet: [],
	hidden: [],
	categories: [],
	trackers: { stories: [], weather: null },
	morning: { bluf: null, weather: null, market: null, osint: null },
	breaking: [],
	cfp: { items: [], newCount: 0, readUpTo: null, footer: null },
};

type Mock = ReturnType<typeof installBriefFetchMock>;
let active: Mock | null = null;
function install(options: { admin?: boolean; links?: () => Response | Promise<Response> } = {}): Mock {
	active = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/dashboard') return jsonResponse(200, emptyDashboard);
		if (call.url === '/api/admin/checks') return jsonResponse(200, { ok: true, counts: {}, checks: [] });
		if (call.url === '/api/admin/missing-links') return options.links?.() ?? jsonResponse(200, { ok: true, stories: [IRAN] });
		return jsonResponse(404, { ok: false });
	});
	return active;
}

function clipboard(writeText: (text: string) => Promise<void>): void {
	Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
}

afterEach(() => {
	cleanup();
	active?.restore();
	active = null;
	Reflect.deleteProperty(window.navigator, 'clipboard');
	vi.unstubAllGlobals();
});

const line = () => document.querySelector<HTMLElement>('[data-missing-links]');

describe('the words', () => {
	it.each([
		[[group('a', 'A', ['1'])], '1 entry has no source link'],
		[[IRAN], '2 entries have no source link'],
		[[IRAN, FED], '3 entries in 2 stories have no source link'],
		[[IRAN, group('desk:iran', 'Iran and Hormuz', ['x'], 'other')], '3 entries have no source link'],
	])('counts entries and stories', (groups, text) => {
		expect(missingLinksText(groups)).toBe(text);
	});

	it("names each entry's id in the message to the agent, and how to send it", () => {
		const text = agentMessage(IRAN);
		expect(text).toContain('desk:iran:1: Headline desk:iran:1');
		expect(text).toContain('desk:iran:2: Headline desk:iran:2');
		expect(text).toContain('the same id');
		expect(text).toContain('Do not change the database directly');
	});

	it('reads null for a failure or an answer it does not know', async () => {
		install({ links: () => jsonResponse(503, { ok: false }) });
		expect(await readMissingLinks()).toBeNull();
		active?.restore();
		install({ links: () => jsonResponse(200, { ok: true }) });
		expect(await readMissingLinks()).toBeNull();
	});
});

describe('Home', () => {
	it('shows the admin one line with the story and a link to Checks', async () => {
		install();
		render(DashboardHome);
		const link = await screen.findByRole('link', { name: 'See which' });
		expect(link).toHaveAttribute('href', '/shell/admin/checks');
		expect(line()).toHaveTextContent('2 entries have no source link. Iran and Hormuz');
	});

	it('names no story when there are several', () => {
		render(MissingLinksLine, { groups: [IRAN, FED] });
		expect(line()).toHaveTextContent('3 entries in 2 stories have no source link.');
		expect(line()).not.toHaveTextContent('Iran');
	});

	it('never asks for a reader, and shows them nothing', async () => {
		const mock = install({ admin: false });
		render(DashboardHome);
		await screen.findByRole('heading', { name: /tracker/i });
		expect(mock.calls.some((call) => call.url === '/api/admin/missing-links')).toBe(false);
		expect(line()).toBeNull();
	});

	it.each([
		['nothing is missing', () => jsonResponse(200, { ok: true, stories: [] })],
		['the read fails', () => jsonResponse(503, { ok: false })],
	])('draws no line when %s', async (_name, links) => {
		install({ links });
		render(DashboardHome);
		await screen.findByRole('heading', { name: /tracker/i });
		expect(line()).toBeNull();
	});

	it('is there when the first view is, though its read lands later than the dashboard', async () => {
		install({
			links: async () => {
				await new Promise((done) => setTimeout(done, 150));
				return jsonResponse(200, { ok: true, stories: [IRAN] });
			},
		});
		render(DashboardHome);
		await screen.findByRole('heading', { name: /tracker/i }, { timeout: 3_000 });
		expect(line()).not.toBeNull();
	});

	it('does not wait long for a read that hangs', async () => {
		install({ links: () => new Promise<Response>(() => {}) });
		render(DashboardHome);
		expect(await screen.findByRole('heading', { name: /tracker/i }, { timeout: 3_000 })).toBeInTheDocument();
	});
});

describe('Checks', () => {
	it('lists each story, its entries as links, and copies the message for its agent', async () => {
		const copied: string[] = [];
		clipboard(async (text) => void copied.push(text));
		install({ links: () => jsonResponse(200, { ok: true, stories: [IRAN, FED] }) });
		render(AdminChecksPage);
		const box = await screen.findByRole('region', { name: '3 entries in 2 stories have no source link' });
		expect(within(box).getByRole('link', { name: 'Headline desk:iran:1' })).toHaveAttribute(
			'href',
			'/shell/story/desk%3Airan?entry=desk%3Airan%3A1',
		);
		expect(box).toHaveTextContent(/2 entries · first one today, .* · posted by story-desk/);
		expect(box).toHaveTextContent(/1 entry · arrived today, .* · posted by claude-runner/);
		await fireEvent.click(within(box).getByRole('button', { name: 'Copy message for story-desk' }));
		expect(await within(box).findByText('Copied. Paste it to story-desk.')).toBeInTheDocument();
		expect(copied).toEqual([agentMessage(IRAN)]);
	});

	it('shows the message to select by hand when it cannot be copied', async () => {
		clipboard(async () => {
			throw new Error('denied');
		});
		install();
		render(AdminChecksPage);
		await fireEvent.click(await screen.findByRole('button', { name: 'Copy message for story-desk' }));
		expect(await screen.findByRole('textbox', { name: 'Message for story-desk' })).toHaveValue(agentMessage(IRAN));
	});

	it('does not wait long for a read that hangs', async () => {
		install({ links: () => new Promise<Response>(() => {}) });
		render(AdminChecksPage);
		expect(await screen.findByText('No stories have a next check.', undefined, { timeout: 3_000 })).toBeInTheDocument();
	});

	it('looks as it did when nothing is missing, or that read fails', async () => {
		install({ links: () => jsonResponse(503, { ok: false }) });
		render(AdminChecksPage);
		expect(await screen.findByText('No stories have a next check.')).toBeInTheDocument();
		expect(line()).toBeNull();
	});
});
