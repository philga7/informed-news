import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBriefFetchMock, jsonResponse } from '$lib/brief/fetchMock';
import {
	addCategory,
	agentsSummary,
	lastWroteText,
	parseAgent,
	readAgents,
	readCategories,
	setAgentEnabled,
	type AdminAgent,
} from './adminAgentsClient';

afterEach(() => vi.unstubAllGlobals());

const WIRE = {
	id: 'a1',
	name: 'story-desk',
	enabled: true,
	createdAt: '2026-12-01T12:00:00.000Z',
	lastWroteAt: '2026-12-20T02:01:00.000Z',
};
const agent = (over: Partial<AdminAgent> = {}): AdminAgent => ({
	id: 'a1',
	name: 'story-desk',
	enabled: true,
	createdAt: '2026-12-01T12:00:00.000Z',
	lastWroteAt: '2026-12-20T02:01:00.000Z',
	...over,
});

describe('parseAgent (NEWS-465)', () => {
	it('reads the wire shape and refuses a row without a name or id', () => {
		expect(parseAgent(WIRE)).toEqual(agent());
		expect(parseAgent({ ...WIRE, lastWroteAt: null })?.lastWroteAt).toBeNull();
		expect(parseAgent({ ...WIRE, name: 3 })).toBeNull();
		expect(parseAgent({ ...WIRE, id: undefined })).toBeNull();
		expect(parseAgent(null)).toBeNull();
	});
});

describe('readAgents', () => {
	it('reads the list with the session', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, agents: [WIRE] }));
		expect(await readAgents()).toEqual({ kind: 'ready', agents: [agent()] });
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/agents', method: 'GET', credentials: 'include' });
	});

	it('says signed out on 401, and unavailable on any other failure', async () => {
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await readAgents()).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		expect(await readAgents()).toEqual({ kind: 'unavailable' });
		installBriefFetchMock(() => jsonResponse(200, { ok: true }));
		expect(await readAgents()).toEqual({ kind: 'unavailable' });
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		expect(await readAgents()).toEqual({ kind: 'unavailable' });
	});
});

describe('setAgentEnabled', () => {
	it('posts disable and enable to the named agent', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(200, { ok: true, agent: { ...WIRE, enabled: false } }));
		expect(await setAgentEnabled('story-desk', false)).toEqual({ kind: 'done', agent: agent({ enabled: false }) });
		await setAgentEnabled('a b', true);
		expect(mock.calls.map((call) => [call.method, call.url])).toEqual([
			['POST', '/api/admin/agents/story-desk/disable'],
			['POST', '/api/admin/agents/a%20b/enable'],
		]);
	});

	it('carries the server words when refused, and says signed out on 401', async () => {
		installBriefFetchMock(() =>
			jsonResponse(403, { ok: false, error: 'sign in with your email to change agents and categories' }),
		);
		expect(await setAgentEnabled('x', false)).toEqual({
			kind: 'refused',
			message: 'sign in with your email to change agents and categories',
		});
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await setAgentEnabled('x', false)).toEqual({ kind: 'signed-out' });
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		expect(await setAgentEnabled('x', false)).toEqual({ kind: 'refused', message: 'data unavailable' });
	});
});

describe('categories', () => {
	it('reads the list in the server order', async () => {
		const mock = installBriefFetchMock(() =>
			jsonResponse(200, { ok: true, categories: [{ id: 'world', name: 'World', sort: 0 }, { id: 'x' }, { id: 'a-b', name: 'A B', sort: 2 }] }),
		);
		expect(await readCategories()).toEqual({
			kind: 'ready',
			categories: [
				{ id: 'world', name: 'World', sort: 0 },
				{ id: 'a-b', name: 'A B', sort: 2 },
			],
		});
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/categories', method: 'GET' });
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await readCategories()).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(503, { ok: false }));
		expect(await readCategories()).toEqual({ kind: 'unavailable' });
	});

	it('adds a category by id and name, with no sort (it goes last)', async () => {
		const mock = installBriefFetchMock(() => jsonResponse(201, { ok: true, category: { id: 'economy', name: 'Economy', sort: 6 } }));
		expect(await addCategory('economy', 'Economy')).toEqual({ kind: 'done' });
		expect(mock.calls[0]).toMatchObject({ url: '/api/admin/categories', method: 'POST', body: { id: 'economy', name: 'Economy' } });
	});

	it('shows the server words for a taken id, a bad id or a 403', async () => {
		installBriefFetchMock(() => jsonResponse(409, { ok: false, error: 'a category with id economy already exists' }));
		expect(await addCategory('economy', 'Economy')).toEqual({ kind: 'refused', message: 'a category with id economy already exists' });
		installBriefFetchMock(() => jsonResponse(401, { ok: false }));
		expect(await addCategory('economy', 'Economy')).toEqual({ kind: 'signed-out' });
		installBriefFetchMock(() => jsonResponse(500, 'oops'));
		expect(await addCategory('economy', 'Economy')).toEqual({ kind: 'refused', message: 'data unavailable' });
	});
});

describe('lastWroteText', () => {
	const now = new Date(2026, 11, 20, 22, 0, 0);
	it('is a time today, a short date before, and "never" with no write', () => {
		expect(lastWroteText(new Date(2026, 11, 20, 21, 1, 0).toISOString(), now)).toBe('9:01 PM');
		expect(lastWroteText(new Date(2026, 11, 17, 21, 1, 0).toISOString(), now)).toBe('Dec 17');
		expect(lastWroteText(null, now)).toBe('never');
		expect(lastWroteText('not a date', now)).toBe('never');
	});
});

describe('agentsSummary', () => {
	it('counts agents and how many are on', () => {
		expect(agentsSummary([agent(), agent({ id: 'a2', enabled: false })])).toBe('2 agents · 1 on');
		expect(agentsSummary([agent()])).toBe('1 agent · 1 on');
		expect(agentsSummary([])).toBe('0 agents · 0 on');
	});
});
