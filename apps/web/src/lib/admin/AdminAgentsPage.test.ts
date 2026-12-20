import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import AdminAgentsPage from './AdminAgentsPage.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const at = (hour: number) => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), hour, 1).toISOString();
const wire = (over: Record<string, unknown>) => ({
	id: 'a',
	name: 'x',
	enabled: true,
	createdAt: '2026-12-01T12:00:00.000Z',
	lastWroteAt: null,
	...over,
});
const AGENTS = [
	wire({ id: 'a1', name: 'story-desk', lastWroteAt: at(9) }),
	wire({ id: 'a2', name: 'weather-feeder' }),
	wire({ id: 'a3', name: 'grok-bot', enabled: false, lastWroteAt: '2025-12-17T12:00:00.000Z' }),
];

type Call = { url: string; method: string; body: unknown };

function install(options: { admin?: boolean; agents?: unknown[]; change?: (call: Call) => Response; list?: () => Response } = {}) {
	let agents = options.agents ?? AGENTS;
	const mock = installBriefFetchMock((call) => {
		if (call.url === '/api/me') return jsonResponse(200, { ok: true, user: { id: 'u1' }, admin: options.admin ?? true });
		if (call.url === '/api/admin/agents' && call.method === 'GET') return options.list?.() ?? jsonResponse(200, { ok: true, agents });
		if (call.url.startsWith('/api/admin/agents/') && call.method === 'POST') {
			if (options.change) return options.change(call);
			const name = decodeURIComponent(call.url.split('/')[4]);
			const enabled = call.url.endsWith('/enable');
			agents = agents.map((agent) => ((agent as { name: string }).name === name ? { ...(agent as object), enabled } : agent));
			return jsonResponse(200, { ok: true, agent: agents.find((agent) => (agent as { name: string }).name === name) });
		}
		if (call.url === '/api/brief/overview') return jsonResponse(200, { ok: true, signedIn: true, keysOn: true, refresh: { running: false, last: null } });
		if (call.url === '/api/dashboard/updates') return jsonResponse(200, { ok: true, updates: null });
		return jsonResponse(404, { ok: false });
	});
	return mock;
}

const row = (name: string) => document.querySelector<HTMLElement>(`[data-agent="${name}"]`)!;

describe('AdminAgentsPage gate (NEWS-465)', () => {
	it('gives a reader the not-found words and never asks for the list', async () => {
		const mock = install({ admin: false });
		render(AdminAgentsPage);
		await waitFor(() => expect(document.querySelector('[data-admin-denied]')).not.toBeNull());
		expect(screen.getByRole('heading', { level: 1, name: '404' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Agents' })).toBeNull();
		expect(mock.calls.some((call) => call.url === '/api/admin/agents')).toBe(false);
	});
});

describe('AdminAgentsPage (NEWS-465)', () => {
	it('marks Agents as the current tab, with Integrations a link to its slot', async () => {
		install();
		render(AdminAgentsPage);
		const nav = await screen.findByRole('navigation', { name: 'Admin' });
		expect(within(nav).getByRole('link', { name: 'Agents' })).toHaveAttribute('aria-current', 'page');
		expect(within(nav).getByRole('link', { name: 'Agents' })).toHaveAttribute('href', '/shell/admin/agents');
		expect(within(nav).getByRole('link', { name: 'Accounts' })).not.toHaveAttribute('aria-current');
		expect(within(nav).getByRole('link', { name: /^Categories/ })).toHaveAttribute('href', '/shell/admin/categories');
		expect(within(nav).getByRole('link', { name: 'Integrations (slot)' })).toHaveAttribute('href', '/shell/admin/agents#integrations');
	});

	it('lists every agent with its token state and last write, and the right button', async () => {
		install();
		render(AdminAgentsPage);
		await screen.findByText('3 agents · 2 on');
		expect(screen.getByRole('heading', { level: 1, name: 'Agents' })).toBeInTheDocument();
		const desk = row('story-desk');
		expect(within(desk).getByText('ON')).toBeInTheDocument();
		expect(within(desk).getByText(/^\d{1,2}:01 [AP]M$/)).toBeInTheDocument();
		expect(within(desk).getByRole('button', { name: /^Turn off/ })).toBeInTheDocument();
		expect(within(row('weather-feeder')).getByText('never')).toBeInTheDocument();
		const off = row('grok-bot');
		expect(within(off).getByText('OFF')).toBeInTheDocument();
		expect(within(off).getByText('Dec 17')).toBeInTheDocument();
		expect(within(off).getByRole('button', { name: /^Turn on/ })).toBeInTheDocument();
		// No token or hash is on the page.
		expect(document.body.textContent).not.toMatch(/token_hash|sk-/);
	});

	it('names the agent in each button, so a screen reader can tell them apart', async () => {
		install();
		render(AdminAgentsPage);
		await screen.findByText('3 agents · 2 on');
		expect(within(row('story-desk')).getByRole('button', { name: 'Turn off story-desk' })).toBeInTheDocument();
		expect(within(row('grok-bot')).getByRole('button', { name: 'Turn on grok-bot' })).toBeInTheDocument();
		expect(screen.getAllByRole('table', { name: 'Agents' })).toHaveLength(1);
	});

	it('says there are no agents outside the table, so the table keeps only rows', async () => {
		install({ agents: [] });
		render(AdminAgentsPage);
		const note = await screen.findByText('No agents yet.');
		expect(note.closest('[role="table"]')).toBeNull();
		expect(screen.getByText('0 agents · 0 on')).toBeInTheDocument();
	});

	it('says that making a token stays in the CLI, and draws Integrations as an empty slot', async () => {
		install();
		render(AdminAgentsPage);
		await screen.findByText('3 agents · 2 on');
		expect(
			screen.getByText(/Making a token and rotating one stay in the CLI/),
		).toHaveTextContent('npm run agents -- add | rotate');
		const slot = document.querySelector<HTMLElement>('[data-integrations-slot]')!;
		expect(slot).toHaveAttribute('id', 'integrations');
		expect(within(slot).getByRole('heading', { name: 'Integrations · slot' })).toBeInTheDocument();
		expect(within(slot).getByText('+ next sidecar')).toBeInTheDocument();
	});

	it('turns an agent off and back on, updating its row in place', async () => {
		const mock = install();
		render(AdminAgentsPage);
		await fireEvent.click(await within(await waitForRow('story-desk')).findByRole('button', { name: /^Turn off/ }));
		await within(row('story-desk')).findByRole('button', { name: /^Turn on/ });
		expect(within(row('story-desk')).getByText('OFF')).toBeInTheDocument();
		expect(screen.getByText('3 agents · 1 on')).toBeInTheDocument();
		await fireEvent.click(within(row('story-desk')).getByRole('button', { name: /^Turn on/ }));
		await within(row('story-desk')).findByRole('button', { name: /^Turn off/ });
		const posts = mock.calls.filter((call) => call.method === 'POST');
		expect(posts.map((call) => call.url)).toEqual(['/api/admin/agents/story-desk/disable', '/api/admin/agents/story-desk/enable']);
		expect(mock.calls.filter((call) => call.url === '/api/admin/agents' && call.method === 'GET')).toHaveLength(1);
	});

	it('shows the server words when a change is refused, and leaves the row as it was', async () => {
		install({ change: () => jsonResponse(403, { ok: false, error: 'sign in with your email to change agents and categories' }) });
		render(AdminAgentsPage);
		await fireEvent.click(await within(await waitForRow('story-desk')).findByRole('button', { name: /^Turn off/ }));
		expect(await screen.findByRole('alert')).toHaveTextContent('sign in with your email to change agents and categories');
		expect(within(row('story-desk')).getByText('ON')).toBeInTheDocument();
	});

	it('ignores a second tap while a change is out', async () => {
		let release: (response: Response) => void = () => {};
		const mock = install({ change: () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response });
		render(AdminAgentsPage);
		const button = await within(await waitForRow('story-desk')).findByRole('button', { name: /^Turn off/ });
		await fireEvent.click(button);
		await fireEvent.click(button);
		expect(mock.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
		release(jsonResponse(200, { ok: true, agent: { ...AGENTS[0] as object, enabled: false } }));
		await within(row('story-desk')).findByRole('button', { name: /^Turn on/ });
	});

	it('keeps the table when the change went through but the re-read fails, with the error above it', async () => {
		let reads = 0;
		install({
			change: () => jsonResponse(200, { ok: true }),
			list: () => (++reads === 1 ? jsonResponse(200, { ok: true, agents: AGENTS }) : jsonResponse(503, { ok: false })),
		});
		render(AdminAgentsPage);
		await fireEvent.click(await within(await waitForRow('story-desk')).findByRole('button', { name: /^Turn off/ }));
		expect(await screen.findByRole('alert')).toHaveTextContent('data unavailable');
		expect(row('story-desk')).not.toBeNull();
		expect(reads).toBe(2);
	});

	it('says data unavailable when the list cannot be read, and signed out on a 401', async () => {
		install({ list: () => jsonResponse(503, { ok: false }) });
		render(AdminAgentsPage);
		expect(await screen.findByText('data unavailable')).toBeInTheDocument();
		cleanup();
		install({ list: () => jsonResponse(401, { ok: false }) });
		render(AdminAgentsPage);
		expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/shell/sign-in?next=%2Fshell%2Fadmin%2Fagents');
	});

	async function waitForRow(name: string): Promise<HTMLElement> {
		await waitFor(() => expect(row(name)).not.toBeNull());
		return row(name);
	}
});
