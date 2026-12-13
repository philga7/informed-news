import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	countsLabel,
	hiddenLabel,
	latestRedirectTarget,
	loadMyTopics,
	capMyTopics,
	orderMyTopics,
	parseTopicStates,
	parseTopicSummaries,
	topicHref,
	whyShown,
	withTopicState,
	writeTopicState,
	type TopicSummary,
} from './myTopics';

function summary(topicId: string, fields: Partial<TopicSummary> = {}): TopicSummary {
	return { topicId, name: topicId, level: 'core', shown: 0, filteredOut: 0, lastNewAt: null, keywords: [], ...fields };
}

afterEach(() => vi.unstubAllGlobals());

describe('parseTopicSummaries', () => {
	it('reads rows and skips malformed ones', () => {
		expect(
			parseTopicSummaries({
				topics: [
					{ topicId: 'iran', name: 'Iran war', level: 'core', shown: 9, filteredOut: 63, lastNewAt: null, keywords: ['Iran', ''] },
					{ topicId: 'fed', name: 'Fed', level: 'watch', shown: -1, filteredOut: 'x', lastNewAt: '2026-11-10T09:06:00Z' },
					{ name: 'no id' },
				],
			}),
		).toEqual([
			summary('iran', { name: 'Iran war', shown: 9, filteredOut: 63, keywords: ['Iran'] }),
			summary('fed', { name: 'Fed', level: 'watch', lastNewAt: '2026-11-10T09:06:00Z' }),
		]);
		expect(parseTopicSummaries({ ok: true })).toEqual([]);
	});
});

describe('parseTopicStates', () => {
	it('keeps follow and hide only', () => {
		const states = parseTopicStates({ states: [{ topicId: 'a', state: 'follow' }, { topicId: 'b', state: 'hide' }, { topicId: 'c', state: 'mute' }] });
		expect([...states]).toEqual([
			['a', 'follow'],
			['b', 'hide'],
		]);
	});
});

describe('orderMyTopics', () => {
	it('lists followed topics first and splits hidden ones off', () => {
		const rows = [summary('a'), summary('b'), summary('c'), summary('d')];
		const states = new Map([
			['c', 'follow' as const],
			['b', 'hide' as const],
		]);
		const { visible, hidden } = orderMyTopics(rows, states);
		expect(visible.map((s) => s.topicId)).toEqual(['c', 'a', 'd']);
		expect(hidden.map((s) => s.topicId)).toEqual(['b']);
	});
});

describe('capMyTopics', () => {
	it('keeps the first n and reports how many were left out', () => {
		const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => summary(id));
		const capped = capMyTopics(rows, 4);
		expect(capped.shown.map((s) => s.topicId)).toEqual(['a', 'b', 'c', 'd']);
		expect(capped.omitted).toBe(2);
		expect(capMyTopics(rows.slice(0, 3), 4)).toEqual({ shown: rows.slice(0, 3), omitted: 0 });
	});
});

describe('labels', () => {
	it('counts and hidden line', () => {
		expect(countsLabel({ shown: 6, filteredOut: 41 })).toBe('6 shown · 41 filtered out');
		expect(hiddenLabel(1)).toBe('1 hidden topic');
		expect(hiddenLabel(2)).toBe('2 hidden topics');
	});

	it('topicHref encodes the id and the story', () => {
		expect(topicHref('a b')).toBe('/shell/topics/a%20b');
		expect(topicHref('iran', 'x/1')).toBe('/shell/topics/iran?story=x%2F1');
	});
});

describe('whyShown', () => {
	const now = new Date('2026-11-12T22:00:00Z');

	it('names the level and at most four keywords', () => {
		expect(whyShown(summary('a', { keywords: ['Knesset', 'Eisenkot', 'Netanyahu', 'CEC', 'Likud'], shown: 2 }), now)).toBe(
			'Core · keywords Knesset, Eisenkot, Netanyahu, CEC',
		);
		expect(whyShown(summary('a', { level: 'watch' }), now)).toBe('Watch');
	});

	it('adds "nothing new since <day>" only when nothing is shown and the last story is older than two days', () => {
		const quiet = summary('fed', { level: 'watch', keywords: ['FOMC', 'CPI'], lastNewAt: '2026-11-10T14:06:00Z' });
		expect(whyShown(quiet, now, 'America/New_York')).toBe('Watch · keywords FOMC, CPI · nothing new since Tue');
		expect(whyShown(quiet, now, 'Asia/Tokyo')).toBe('Watch · keywords FOMC, CPI · nothing new since Tue');
		expect(whyShown({ ...quiet, lastNewAt: '2026-11-11T14:06:00Z' }, now)).toBe('Watch · keywords FOMC, CPI');
		expect(whyShown({ ...quiet, shown: 1 }, now)).toBe('Watch · keywords FOMC, CPI');
	});
});

describe('withTopicState', () => {
	it('sets and clears without touching the original', () => {
		const start = new Map([['a', 'hide' as const]]);
		expect([...withTopicState(start, 'b', 'follow')]).toEqual([
			['a', 'hide'],
			['b', 'follow'],
		]);
		expect([...withTopicState(start, 'a', null)]).toEqual([]);
		expect(start.size).toBe(1);
	});
});

describe('latestRedirectTarget', () => {
	const stories = [{ id: 'x' }, { id: 'y' }, { id: null }];
	const sections = [
		{ topicId: 'iran', storyIds: ['z'], moreIds: ['y'] },
		{ topicId: 'fed', storyIds: ['y'], moreIds: [] },
	];

	it('goes to the first topic that holds the story, with it open', () => {
		expect(latestRedirectTarget('/latest/world/1', stories, sections)).toBe('/shell/topics/iran?story=y');
	});

	it('goes to All topics when the story is in no topic, missing, or the path has no index', () => {
		expect(latestRedirectTarget('/latest/world/0', stories, sections)).toBe('/shell/topics');
		expect(latestRedirectTarget('/latest/world/2', stories, sections)).toBe('/shell/topics');
		expect(latestRedirectTarget('/latest/world/9', stories, sections)).toBe('/shell/topics');
		expect(latestRedirectTarget('/latest/world', stories, sections)).toBe('/shell/topics');
		expect(latestRedirectTarget('/latest', stories, sections)).toBe('/shell/topics');
	});
});

describe('loadMyTopics and writeTopicState', () => {
	function stubFetch(routes: Record<string, { status: number; body?: unknown } | Error>) {
		const calls: { url: string; init?: RequestInit }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				const route = routes[url];
				if (!route || route instanceof Error) throw route ?? new Error('no route');
				return new Response(route.body === undefined ? null : JSON.stringify(route.body), { status: route.status });
			}),
		);
		return calls;
	}

	it('signed out: counts only, no states read', async () => {
		const calls = stubFetch({ '/api/brief/overview': { status: 200, body: { signedIn: false, topics: [{ topicId: 'a', name: 'A' }] } } });
		const data = await loadMyTopics();
		expect(data?.signedIn).toBe(false);
		expect(data?.canFollow).toBe(false);
		expect(data?.summaries.map((s) => s.topicId)).toEqual(['a']);
		expect(calls.map((c) => c.url)).toEqual(['/api/brief/overview']);
	});

	it('signed in: reads states; no account (403) means no follow controls', async () => {
		stubFetch({
			'/api/brief/overview': { status: 200, body: { signedIn: true, topics: [] } },
			'/api/topic-states': { status: 200, body: { states: [{ topicId: 'a', state: 'hide' }] } },
		});
		const data = await loadMyTopics();
		expect(data?.canFollow).toBe(true);
		expect(data?.states.get('a')).toBe('hide');

		stubFetch({
			'/api/brief/overview': { status: 200, body: { signedIn: true, topics: [] } },
			'/api/topic-states': { status: 403, body: { ok: false } },
		});
		expect((await loadMyTopics())?.canFollow).toBe(false);

		stubFetch({
			'/api/brief/overview': { status: 200, body: { signedIn: true, topics: [] } },
			'/api/topic-states': { status: 503, body: { ok: false } },
		});
		expect((await loadMyTopics())?.canFollow).toBe(false);
	});

	it('marks the states unknown only when a signed-in states read fails, not for no account (NEWS-386)', async () => {
		const read = async (states: { status: number; body?: unknown } | Error, signedIn = true) => {
			stubFetch({
				'/api/brief/overview': { status: 200, body: { signedIn, topics: [] } },
				'/api/topic-states': states,
			});
			return (await loadMyTopics())?.statesUnknown ?? false;
		};
		expect(await read({ status: 200, body: { states: [] } })).toBe(false);
		expect(await read({ status: 403, body: { ok: false } })).toBe(false);
		// A lapsed session (401) is a failed read too: hidden topics are unknown.
		expect(await read({ status: 401, body: { ok: false } })).toBe(true);
		expect(await read({ status: 503, body: { ok: false } })).toBe(true);
		expect(await read(new Error('offline'))).toBe(true);
		expect(await read({ status: 503 }, false)).toBe(false);
	});

	it('a failed overview is null', async () => {
		stubFetch({ '/api/brief/overview': { status: 500 } });
		expect(await loadMyTopics()).toBeNull();
	});

	it('writeTopicState puts or deletes', async () => {
		const calls = stubFetch({ '/api/topics/a/follow-state': { status: 200, body: { ok: true } } });
		expect(await writeTopicState('a', 'follow')).toBe(true);
		expect(calls[0]?.init?.method).toBe('PUT');
		expect(calls[0]?.init?.body).toBe('{"state":"follow"}');
		stubFetch({ '/api/topics/a/follow-state': { status: 204 } });
		expect(await writeTopicState('a', null)).toBe(true);
		stubFetch({});
		expect(await writeTopicState('a', 'hide')).toBe(false);
	});
});
