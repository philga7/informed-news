import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminChecksPage from './AdminChecksPage.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const check = (over: Record<string, unknown>) => ({
	id: 's',
	title: 'T',
	agentName: 'story-desk',
	lastCheckedAt: hoursAgo(40),
	nextCheckAt: hoursAgo(0),
	state: 'due',
	...over,
});
const CHECKS = [
	check({ id: 'g', title: 'Gaza stabilisation force', state: 'missed', nextCheckAt: hoursAgo(37) }),
	check({ id: 'w', title: 'White House vs. Democratic oversight', state: 'late', nextCheckAt: hoursAgo(1.5) }),
	check({ id: 'i', title: 'Iran-US-Israel war and hostilities', state: 'due', nextCheckAt: hoursAgo(0.2) }),
	check({ id: 'u', title: 'US-Mexico border operations', agentName: 'claude-runner', state: 'due', nextCheckAt: hoursAgo(0.1) }),
	check({ id: 'e', title: "Israel's election", state: 'upcoming', nextCheckAt: hoursAgo(-30) }),
	check({ id: 'n', title: 'No agent story', agentName: null, state: 'upcoming', nextCheckAt: hoursAgo(-40), lastCheckedAt: null }),
];
const COUNTS = { missed: 1, late: 1, due: 2, upcoming: 2 };

function install(options: { admin?: boolean; checks?: unknown[]; change?: (url: string) => Response } = {}) {
	let checks = options.checks ?? CHECKS;
	const mock = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/admin/checks') return jsonResponse(200, { ok: true, counts: COUNTS, checks });
		if (call.method === 'POST' && options.change) return options.change(call.url);
		if (call.method === 'POST') return jsonResponse(200, { ok: true, story: {} });
		if (call.url === '/api/brief/overview') return jsonResponse(200, { ok: true, signedIn: true, keysOn: true, refresh: { running: false, last: null } });
		if (call.url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: null });
		return jsonResponse(404, { ok: false });
	});
	return { mock, setChecks: (next: unknown[]) => (checks = next) };
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-check="${id}"]`)!;

describe('AdminChecksPage (NEWS-401)', () => {
	it('gives a reader the not-found words and never asks for the checks', async () => {
		const { mock } = install({ admin: false });
		render(AdminChecksPage);
		await waitFor(() => expect(document.querySelector('[data-admin-denied]')).not.toBeNull());
		expect(screen.queryByRole('heading', { name: 'Checks' })).toBeNull();
		expect(mock.calls.some((call) => call.url === '/api/admin/checks')).toBe(false);
	});

	it('marks Checks as the current tab, a link to its own page', async () => {
		install();
		render(AdminChecksPage);
		const nav = await screen.findByRole('navigation', { name: 'Admin' });
		expect(within(nav).getByRole('link', { name: 'Checks' })).toHaveAttribute('href', '/shell/admin/checks');
		expect(within(nav).getByRole('link', { name: 'Checks' })).toHaveAttribute('aria-current', 'page');
		expect(within(nav).getByRole('link', { name: 'Accounts' })).not.toHaveAttribute('aria-current');
	});

	it('shows the counts, the states, the agent, both times and the actions for every check', async () => {
		install();
		render(AdminChecksPage);
		await screen.findByRole('heading', { level: 1, name: 'Checks' });
		await screen.findByText('Gaza stabilisation force');
		expect(screen.getByText('Missed 1')).toBeInTheDocument();
		expect(screen.getByText('Late 1')).toBeInTheDocument();
		expect(screen.getByText('Due 2')).toBeInTheDocument();
		expect(screen.getByText('Upcoming 2')).toBeInTheDocument();
		expect(screen.getByText('late = 1 h past due · missed = 24 h past due')).toBeInTheDocument();
		expect(row('g')).toHaveTextContent('MISSED');
		expect(row('g')).toHaveTextContent('story-desk');
		expect(row('g')).toHaveTextContent('37 h ago');
		expect(row('w')).toHaveTextContent('LATE');
		expect(row('w')).toHaveTextContent('1 h 30 m ago');
		expect(row('i')).toHaveTextContent('DUE');
		expect(row('u')).toHaveTextContent('claude-runner');
		expect(row('e')).toHaveTextContent('UPCOMING');
		expect(row('e')).not.toHaveTextContent('ago');
		expect(row('n')).toHaveTextContent('no agent');
		expect(row('n')).toHaveTextContent('never');
		for (const id of ['g', 'w', 'i', 'u', 'e', 'n']) {
			expect(within(row(id)).getByRole('button', { name: 'Check now' })).toBeInTheDocument();
			expect(within(row(id)).getByRole('button', { name: 'Skip' })).toBeInTheDocument();
		}
	});

	it('says so when nothing has a next check', async () => {
		install({ checks: [] });
		render(AdminChecksPage);
		expect(await screen.findByText('No stories have a next check.')).toBeInTheDocument();
	});

	it('Check now posts to check-now, says what it did, and reads the list again', async () => {
		const { mock, setChecks } = install();
		render(AdminChecksPage);
		await screen.findByText('Gaza stabilisation force');
		setChecks(CHECKS.map((c) => (c.id === 'g' ? { ...c, state: 'due' } : c)));
		await fireEvent.click(within(row('g')).getByRole('button', { name: 'Check now' }));
		await waitFor(() => expect(row('g')).toHaveTextContent('DUE'));
		const post = mock.calls.find((call) => call.method === 'POST');
		expect(post?.url).toBe('/api/admin/stories/g/check-now');
		expect(post?.body).toEqual({});
		expect(screen.getByRole('status')).toHaveTextContent(
			'✓ Gaza stabilisation force: next check set to now. story-desk sees it on its next due read. Who wrote the story is unchanged.',
		);
	});

	it('Skip posts to skip; the story leaves the list; the words say nothing checks it', async () => {
		const { mock, setChecks } = install();
		render(AdminChecksPage);
		await screen.findByText('Gaza stabilisation force');
		setChecks(CHECKS.filter((c) => c.id !== 'g'));
		await fireEvent.click(within(row('g')).getByRole('button', { name: 'Skip' }));
		await waitFor(() => expect(document.querySelector('[data-check="g"]')).toBeNull());
		expect(mock.calls.find((call) => call.method === 'POST')?.url).toBe('/api/admin/stories/g/skip');
		expect(screen.getByRole('status')).toHaveTextContent(
			'✓ Gaza stabilisation force: next check cleared. It is not checked until an agent sets one. Who wrote the story is unchanged.',
		);
	});

	it('Check now on a story with no agent says no agent will check it', async () => {
		install();
		render(AdminChecksPage);
		await screen.findByText('No agent story');
		await fireEvent.click(within(row('n')).getByRole('button', { name: 'Check now' }));
		await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No agent story: next check set to now. It has no agent, so no agent will check it.'));
	});

	it('shows the server words when a change is refused, and no success line', async () => {
		install({ change: () => jsonResponse(403, { ok: false, error: 'sign in with your email to change stories' }) });
		render(AdminChecksPage);
		await screen.findByText('Gaza stabilisation force');
		await fireEvent.click(within(row('g')).getByRole('button', { name: 'Skip' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('sign in with your email to change stories');
		expect(screen.queryByRole('status')).toBeNull();
	});
});
