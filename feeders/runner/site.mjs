// The runner's reads from the site: the due list, a story's read-back, its recent entries (NEWS-420),
// and its latest entry (the fallback).
import { IngestError } from '../lib/ingest.mjs';

export function siteClient({ baseUrl, token, fetch, sleep }) {
	const root = baseUrl.replace(/\/+$/, '');

	async function get(path, { allow404 = false } = {}) {
		let last = '';
		for (let attempt = 0; attempt < 2; attempt += 1) {
			if (attempt) await sleep(10_000);
			let res;
			try {
				res = await fetch(`${root}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
			} catch {
				last = 'network error';
				continue;
			}
			if (res.status === 401) throw new IngestError('auth', 'the site refused the token (401)');
			if (res.status >= 500) {
				last = `HTTP ${res.status}`;
				continue;
			}
			if (res.status === 404 && allow404) return null;
			if (!res.ok) throw new IngestError('error', `the site answered HTTP ${res.status} for a read`);
			return res.json();
		}
		throw new IngestError('unavailable', `the site is unavailable after one retry (${last})`);
	}

	return {
		async due(limit) {
			const body = await get(`/api/ingest/due?limit=${limit}`);
			return Array.isArray(body?.items) ? body.items : [];
		},
		async story(id) {
			const body = await get(`/api/ingest/story/${encodeURIComponent(id)}`, { allow404: true });
			if (!body?.item) return null;
			// The admin's instructions sit beside the item (NEWS-522). The posts are built field by field, so they are never sent back.
			return body.watchInstructions ? { ...body.item, watchInstructions: body.watchInstructions } : body.item;
		},
		async entryExists(id) {
			return (await get(`/api/ingest/entry/${encodeURIComponent(id)}`, { allow404: true })) !== null;
		},
		/** An entry by id, with its tags and artifact ids, or null. */
		async entry(id) {
			const body = await get(`/api/ingest/entry/${encodeURIComponent(id)}`, { allow404: true });
			return body?.item ?? null;
		},
		/** An artifact by id, removed ones included (`removedAt`), or null. */
		async artifact(id) {
			const body = await get(`/api/ingest/artifact/${encodeURIComponent(id)}`, { allow404: true });
			return body?.item ?? null;
		},
		/** A Morning item by id, or null when the site has none. */
		async morning(id) {
			const body = await get(`/api/ingest/morning/${encodeURIComponent(id)}`, { allow404: true });
			return body?.item ?? null;
		},
		/** Every story this agent may see, from the paged story list. */
		async stories(maxPages = 5) {
			const out = [];
			let cursor = null;
			for (let page = 0; page < maxPages; page += 1) {
				const q = new URLSearchParams({ limit: '200' });
				if (cursor) q.set('cursor', cursor);
				const body = await get(`/api/ingest/story?${q}`);
				out.push(...(body?.items ?? []));
				cursor = body?.nextCursor;
				if (!cursor) break;
			}
			return out;
		},
		/**
		 * The story's latest entries, newest first (`GET /api/ingest/story/<id>/entries`, NEWS-420), or null
		 * when the site has no such read (an older server) or no such story.
		 */
		async recentEntries(id, limit = 10) {
			const body = await get(`/api/ingest/story/${encodeURIComponent(id)}/entries?limit=${limit}`, { allow404: true });
			return Array.isArray(body?.items) ? body.items : null;
		},
		/** The story's latest unremoved entry from the story list (`GET /api/ingest/story`), or null. */
		async latestEntry(id, maxPages = 5) {
			let cursor = null;
			for (let page = 0; page < maxPages; page += 1) {
				const q = new URLSearchParams({ limit: '200' });
				if (cursor) q.set('cursor', cursor);
				const body = await get(`/api/ingest/story?${q}`);
				const hit = (body?.items ?? []).find((s) => s.id === id);
				if (hit) return hit.latestEntry ?? null;
				cursor = body?.nextCursor;
				if (!cursor) return null;
			}
			return null;
		}
	};
}
