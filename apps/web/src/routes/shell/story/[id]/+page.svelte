<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import {
		parseBriefStatus,
		postRefresh,
		REFRESH_POLL_MAX_MS,
		REFRESH_POLL_MS,
		settleRefresh,
		type BriefStatus,
	} from '$lib/brief/briefClient';
	import FetchStatus from '$lib/dashboard/FetchStatus.svelte';
	import StoryTimeline, { isTimeline, type Timeline } from '$lib/dashboard/StoryTimeline.svelte';
	import { isRemovedStory } from '$lib/dashboard/removal';
	import { entryHighlightId } from '$lib/dashboard/storyEntryLink';
	import { isStoryRail, type StoryRail } from '$lib/dashboard/storyRail';

	/**
	 * Story at /shell/story/<id>. Same header as the home. Home is not the current page.
	 * Load /api/me, then the timeline. StoryTimeline writes the read marker.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'missing' }
		| { kind: 'removed'; text: string }
		| { kind: 'ready'; timeline: Timeline; status: BriefStatus | null; rail: StoryRail | null };

	let view = $state<View>({ kind: 'loading' });
	let refreshing = $state(false);
	/** A newer load drops an older one that is still in flight. */
	let loadGeneration = 0;
	/** False after unmount, so a poll in flight does not schedule another. */
	let refreshWatchAlive = true;
	let runningWatch: { timer: number | null; waited: number } | null = null;

	const storyId = $derived(typeof page.params.id === 'string' ? page.params.id : '');
	const highlightId = $derived(entryHighlightId(page.url.href, storyId));

	/** A string is the removal line: the story was removed after the timeline read. */
	async function loadRail(id: string): Promise<StoryRail | string | null> {
		try {
			const response = await fetch(`/api/stories/${encodeURIComponent(id)}/rail`, {
				credentials: 'include',
				cache: 'no-store',
			});
			if (!response.ok) return null;
			const body: unknown = await response.json().catch(() => null);
			if (isRemovedStory(body)) return body.text;
			return isStoryRail(body) ? body : null;
		} catch {
			return null;
		}
	}

	async function loadStatus(): Promise<BriefStatus | null> {
		try {
			const response = await fetch('/api/brief/overview', {
				credentials: 'include',
				cache: 'no-store',
			});
			if (!response.ok) return null;
			return parseBriefStatus(await response.json());
		} catch {
			return null;
		}
	}

	async function load(id: string): Promise<void> {
		const generation = ++loadGeneration;
		clearRunningWatch();
		view = { kind: 'loading' };
		try {
			const me = await fetch('/api/me', { credentials: 'include', cache: 'no-store' });
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (me.status === 401) {
				view = { kind: 'signed-out' };
				return;
			}
			if (id === '') {
				view = { kind: 'unavailable' };
				return;
			}
			const timeline = await fetch(`/api/stories/${encodeURIComponent(id)}/timeline`, {
				credentials: 'include',
				cache: 'no-store',
			});
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (timeline.status === 404) {
				view = { kind: 'missing' };
				return;
			}
			const body: unknown = await timeline.json().catch(() => null);
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (timeline.ok && isRemovedStory(body)) {
				view = { kind: 'removed', text: body.text };
				return;
			}
			if (!timeline.ok || !isTimeline(body)) {
				view = { kind: 'unavailable' };
				return;
			}
			const rail = await loadRail(id);
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (typeof rail === 'string') {
				view = { kind: 'removed', text: rail };
				return;
			}
			const status = await loadStatus();
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			view = { kind: 'ready', timeline: body, status, rail };
			watchRunningFetch();
		} catch {
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			view = { kind: 'unavailable' };
		}
	}

	function clearRunningWatch(): void {
		if (!runningWatch) return;
		if (runningWatch.timer !== null) window.clearTimeout(runningWatch.timer);
		runningWatch = null;
	}

	/**
	 * A load that found a fetch already running has no click to settle. Read the
	 * overview until that run stops. Do not POST. At the poll cap, leave the
	 * running line and do not invent a failure.
	 */
	function watchRunningFetch(): void {
		if (!refreshWatchAlive || refreshing) return;
		if (view.kind !== 'ready' || !view.status?.running) {
			clearRunningWatch();
			return;
		}
		if (runningWatch) return;
		const watch: { timer: number | null; waited: number } = { timer: null, waited: 0 };
		runningWatch = watch;
		const schedule = (): void => {
			watch.timer = window.setTimeout(() => {
				watch.timer = null;
				void readRunningFetch();
			}, REFRESH_POLL_MS);
		};
		const readRunningFetch = async (): Promise<void> => {
			if (!refreshWatchAlive || runningWatch !== watch) return;
			watch.waited += REFRESH_POLL_MS;
			const status = await loadStatus();
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (status && !status.running) {
				runningWatch = null;
				if (view.kind === 'ready') view = { ...view, status };
				return;
			}
			if (!refreshWatchAlive || runningWatch !== watch) return;
			if (watch.waited >= REFRESH_POLL_MAX_MS) {
				runningWatch = null;
				return;
			}
			schedule();
		};
		schedule();
	}

	async function refreshPipeline(): Promise<void> {
		if (refreshing) return;
		if (view.kind !== 'ready' || view.status === null || !view.status.keysOn || view.status.running) {
			return;
		}
		refreshing = true;
		clearRunningWatch();
		const generation = loadGeneration;
		const clickedAt = Date.now();
		try {
			const result = await postRefresh();
			if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
			if (!result.ok && !result.unauthenticated) {
				await settleRefresh(clickedAt);
				if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
			}
			const status = await loadStatus();
			if (!refreshWatchAlive || generation !== loadGeneration || view.kind !== 'ready') return;
			if (status === null) return;
			view = { ...view, status };
		} catch {
			// An unexpected throw leaves the line as it was.
		} finally {
			refreshing = false;
			if (refreshWatchAlive) watchRunningFetch();
		}
	}

	$effect(() => {
		void load(storyId);
	});

	onMount(() => {
		return () => {
			refreshWatchAlive = false;
			clearRunningWatch();
		};
	});
</script>

<svelte:head>
	<title>{view.kind === 'ready' ? view.timeline.title : 'Informed News'}</title>
</svelte:head>

<div class="dash">
	<header>
		<div class="brand">
			<h1>Informed News</h1>
			<p>informed-news</p>
		</div>
		<nav>
			<a href="/shell">Home</a>
			<a href="/shell/topics">Topics</a>
		</nav>
		{#if view.kind === 'ready' && view.status}
			<div class="status">
				<FetchStatus
					running={refreshing || view.status.running}
					runningSince={view.status.runningSince}
					lastFetchAt={view.status.lastFetchAt}
					lastFetchOk={view.status.lastFetchOk}
					keysOn={view.status.keysOn}
					onRefresh={refreshPipeline}
				/>
			</div>
		{/if}
	</header>

	{#if view.kind === 'signed-out'}
		<p class="notice"><a href="/shell/sign-in">Sign in to see the dashboard</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="notice">data unavailable</p>
	{:else if view.kind === 'missing'}
		<p class="notice">Story not found</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'removed'}
		<p class="notice removal">{view.text}</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'ready'}
		<StoryTimeline timeline={view.timeline} highlightId={highlightId} rail={view.rail} />
	{/if}
</div>

<style>
	.dash {
		/* The 16px offsets the 8px body margin on each side, so a short page cannot scroll.
		   The short-page Playwright cases in e2e/story-timeline-clear.spec.ts cover it. */
		min-height: calc(100vh - 16px);
		min-height: calc(100dvh - 16px);
		box-sizing: border-box;
		background: #14161a;
		color: #e6e2d8;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem 1.25rem;
		padding-bottom: 0.85rem;
		border-bottom: 1px solid #2c3038;
	}

	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin-right: auto;
	}

	.brand :global(h1),
	.brand p {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.brand p {
		color: #9c978c;
		font-weight: 500;
	}

	nav {
		display: flex;
		gap: 0.9rem;
	}

	nav a {
		color: #c8c3b8;
		text-decoration: none;
	}

	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.65rem;
		color: #b7b2a6;
		font-size: 0.85rem;
	}

	.status :global(p) {
		margin: 0;
	}

	.status :global(button) {
		font: inherit;
		font-family: var(--font-mono);
		color: #f3efe6;
		background: transparent;
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.2rem 0.7rem;
		cursor: pointer;
	}

	.status :global(button:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	.notice,
	.back {
		margin: 0.4rem 0 1rem;
		color: #9c978c;
	}

	.removal {
		overflow-wrap: anywhere;
	}

	.notice a,
	.back a {
		color: #e6e2d8;
	}
</style>
