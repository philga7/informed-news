<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import RefreshHeader from '$lib/shell/RefreshHeader.svelte';
	import StoryTimeline, { isTimeline, type Timeline } from '$lib/dashboard/StoryTimeline.svelte';
	import { isRemovedStory } from '$lib/dashboard/removal';
	import { entryHighlightId, fromTelegramLink } from '$lib/dashboard/storyEntryLink';
	import { signInHref } from '$lib/shell/signInReturn';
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
		| { kind: 'ready'; timeline: Timeline; rail: StoryRail | null };

	let view = $state<View>({ kind: 'loading' });
	/** A newer load drops an older one that is still in flight. */
	let loadGeneration = 0;
	/** False after unmount. */
	let refreshWatchAlive = true;
	/** The header and its shared refresh watch (NEWS-345). */
	let header = $state<{ reload: () => Promise<void> } | null>(null);
	/** True once a story has been shown, so a later story reads the overview again. */
	let shownOnce = false;

	const storyId = $derived(typeof page.params.id === 'string' ? page.params.id : '');
	const highlightId = $derived(entryHighlightId(page.url.href, storyId));
	/**
	 * Read once per load, not from the live address: Dismiss drops `from=telegram`
	 * from the address, and the badge stays for the visit (NEWS-301).
	 */
	let fromTelegram = $state(false);
	/** Back to this story, and entry, after signing in (NEWS-301). */
	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));

	/** Dismiss: the address keeps `entry` and loses `from`, so a reload shows no banner. */
	function dropTelegramMark(): void {
		const url = new URL(page.url.href);
		url.searchParams.delete('from');
		try {
			replaceState(`${url.pathname}${url.search}${url.hash}`, {});
		} catch {
			history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
		}
	}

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

	async function load(id: string): Promise<void> {
		const generation = ++loadGeneration;
		view = { kind: 'loading' };
		fromTelegram = untrack(() => fromTelegramLink(page.url.href, id));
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
			view = { kind: 'ready', timeline: body, rail };
			if (shownOnce) void header?.reload();
			shownOnce = true;
		} catch {
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			view = { kind: 'unavailable' };
		}
	}

	$effect(() => {
		void load(storyId);
	});

	/**
	 * An in-app link to another entry on this story does not reload it: read the
	 * Telegram mark again then. Dismiss keeps `entry`, so it does not re-run this.
	 */
	$effect(() => {
		const id = storyId;
		void highlightId;
		untrack(() => {
			fromTelegram = fromTelegramLink(page.url.href, id);
		});
	});

	onMount(() => () => {
		refreshWatchAlive = false;
	});
</script>

<svelte:head>
	<title>{view.kind === 'ready' ? view.timeline.title : 'Informed News'}</title>
</svelte:head>

<div class="dash">
	<RefreshHeader bind:this={header} current="stories" active={view.kind === 'ready'} />

	{#if view.kind === 'signed-out'}
		<p class="notice"><a href={signIn}>Sign in to see this story</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="notice">data unavailable</p>
	{:else if view.kind === 'missing'}
		<p class="notice">Story not found</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'removed'}
		<p class="notice removal">{view.text}</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'ready'}
		<StoryTimeline
			timeline={view.timeline}
			{highlightId}
			rail={view.rail}
			{fromTelegram}
			onDismissTelegram={dropTelegramMark}
		/>
	{/if}
</div>

<style>
	.dash {
		min-height: 100vh;
		min-height: 100dvh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #e6e2d8;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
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

	/* NEWS-344: standalone links are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		.notice a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
