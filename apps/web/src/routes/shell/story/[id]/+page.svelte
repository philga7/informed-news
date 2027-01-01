<script lang="ts">
	import DraftActions from '$lib/admin/DraftActions.svelte';
	import { apiUrl } from '$lib/api/apiUrl';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import Skeleton from '$lib/shell/Skeleton.svelte';
	import UnreachableNotice from '$lib/shell/UnreachableNotice.svelte';
	import { classifyFailure, isOnline, statusClass, type FailureKind } from '$lib/api/reachability';
	import { onMount, untrack } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import RefreshHeader from '$lib/shell/RefreshHeader.svelte';
	import StoryTimeline, { isTimeline, type Timeline } from '$lib/dashboard/StoryTimeline.svelte';
	import { isRemovedStory } from '$lib/dashboard/removal';
	import { entryHighlightId, fromTelegramLink } from '$lib/dashboard/storyEntryLink';
	import { accountOf, createPageAccount } from '$lib/shell/pageAccount';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { signInHref } from '$lib/shell/signInReturn';
	import { readStoryRail, type StoryRail } from '$lib/dashboard/storyRail';

	/**
	 * Story at /shell/story/<id>. Same header as the home. Home is not the current page.
	 * Load /api/me, then the timeline. StoryTimeline writes the read marker.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable'; failure: FailureKind; tries: number }
		| { kind: 'missing' }
		| { kind: 'removed'; text: string }
		| { kind: 'ready'; timeline: Timeline; rail: StoryRail | null };

	let view = $state<View>({ kind: 'loading' });
	/** NEWS-445: from /api/me; the header shows the Admin link to the admin only. */
	let admin = $state(false);
	/** A newer load drops an older one that is still in flight. */
	let loadGeneration = 0;
	/** False after unmount. */
	let refreshWatchAlive = true;
	const account = createPageAccount();
	/** The header and its shared watch (NEWS-345). */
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
			const response = await fetch(apiUrl(`/api/stories/${encodeURIComponent(id)}/rail`), {
				credentials: 'include',
				cache: 'no-store',
			});
			if (!response.ok) return null;
			const body: unknown = await response.json().catch(() => null);
			if (isRemovedStory(body)) return body.text;
			return readStoryRail(body);
		} catch {
			return null;
		}
	}

	/**
	 * NEWS-462: a retry keeps the unreachable state on screen (no skeleton flash) and counts the
	 * failed tries; a fresh load starts from the skeleton.
	 */
	async function load(id: string, retry = false): Promise<void> {
		const generation = ++loadGeneration;
		const priorTries = retry && view.kind === 'unavailable' ? view.tries : 0;
		const unavailable = (input: Parameters<typeof classifyFailure>[0] = { thrown: true }): void => {
			view = { kind: 'unavailable', failure: classifyFailure(input, isOnline()), tries: priorTries + 1 };
		};
		if (!(retry && view.kind === 'unavailable')) view = { kind: 'loading' };
		fromTelegram = untrack(() => fromTelegramLink(page.url.href, id));
		try {
			const me = await fetch(apiUrl('/api/me'), { credentials: 'include', cache: 'no-store' });
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (me.status === 401) {
				admin = false;
				view = { kind: 'signed-out' };
				return;
			}
			if (statusClass(me.status) !== 'ok') {
				unavailable({ status: me.status });
				return;
			}
			// NEWS-445: the header shows the Admin link to the admin only.
			const meBody: unknown = await me.json().catch(() => null);
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (account.changed(accountOf(meBody))) return;
			admin = typeof meBody === 'object' && meBody !== null && (meBody as { admin?: unknown }).admin === true;
			if (id === '') {
				unavailable({ status: 500, unparsable: true });
				return;
			}
			const timeline = await fetch(apiUrl(`/api/stories/${encodeURIComponent(id)}/timeline`), {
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
				unavailable({ status: timeline.status, unparsable: timeline.ok });
				return;
			}
			const rail = await loadRail(id);
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			if (typeof rail === 'string') {
				view = { kind: 'removed', text: rail };
				return;
			}
			view = { kind: 'ready', timeline: body, rail };
			// A retry after a failed first load reads the header again too: its own read on mount failed.
			if (shownOnce || retry) void header?.reload();
			shownOnce = true;
		} catch {
			if (generation !== loadGeneration || !refreshWatchAlive) return;
			unavailable();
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

	onMount(() => {
		const stopWatching = watchSession(() => {
			// A story read still on its way does not bring the story back.
			loadGeneration += 1;
			admin = false;
			view = { kind: 'signed-out' };
		}, account);
		return () => {
			stopWatching();
			refreshWatchAlive = false;
		};
	});
</script>

<svelte:head>
	<title>{view.kind === 'ready' ? view.timeline.title : 'Informed News'}</title>
</svelte:head>

<div class="dash">
	<RefreshHeader bind:this={header} current="stories" active={view.kind === 'ready'} pending={view.kind === 'loading'} signedOut={view.kind === 'signed-out'} {admin} cantReach={view.kind === 'unavailable' && view.failure === 'unreachable'} />

	{#if view.kind === 'loading'}
		<!-- NEWS-362: a static skeleton of the timeline and rail, laid out as StoryTimeline lays them. -->
		<LoadingStatus />
		<div class="sk-story" data-skeleton-page="story" aria-hidden="true">
			<Skeleton width="160px" />
			<div class="sk-frame">
				<div class="sk-main">
					<div data-skeleton-part="title">
						<Skeleton kind="box">
							<Skeleton width="30%" />
							<Skeleton kind="title" width="65%" height="22px" />
							<Skeleton />
							<Skeleton width="80%" />
						</Skeleton>
					</div>
					<Skeleton kind="box">
						<Skeleton width="40%" />
						<Skeleton />
						<Skeleton width="90%" />
						<Skeleton width="70%" />
					</Skeleton>
					<div class="sk-timeline">
						{#each ['85%', '72%', '80%'] as width, row (row)}
							<div class="sk-entry" data-skeleton-part="entry">
								<div class="sk-when"><Skeleton width="70px" /><Skeleton width="56px" /></div>
								<div class="sk-body"><Skeleton width="28%" /><Skeleton kind="title" {width} /><Skeleton /></div>
							</div>
						{/each}
					</div>
				</div>
				<div class="sk-rail">
					{#each ['104px', '92px', '72px', '120px'] as height, card (card)}
						<div class="sk-rail-card" data-skeleton-part="rail" style:--sk-height={height}>
							<Skeleton kind="box">
								<Skeleton width="50%" />
								<span class="sk-rail-more"><Skeleton /><Skeleton width="70%" /></span>
							</Skeleton>
						</div>
					{/each}
				</div>
			</div>
		</div>
	{:else if view.kind === 'signed-out'}
		<p class="notice"><a href={signIn}>Sign in to see this story</a></p>
	{:else if view.kind === 'unavailable'}
		<UnreachableNotice
			kind={view.failure}
			place="story"
			tries={view.tries}
			onRetry={() => load(storyId, true)}
		/>
	{:else if view.kind === 'missing'}
		<p class="notice">Story not found</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'removed'}
		<p class="notice removal">{view.text}</p>
		<p class="back"><a href="/shell">← Home</a></p>
	{:else if view.kind === 'ready'}
		{#if view.timeline.draft === true}
			<DraftActions storyId={view.timeline.id} onPublished={() => void load(storyId)} />
		{/if}
		<StoryTimeline
			timeline={view.timeline}
			{highlightId}
			rail={view.rail}
			{admin}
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

	/* NEWS-362: the loading skeleton, in StoryTimeline's two columns (rail under the timeline
	   below 640px, folded to one row per card as StoryRail folds on a phone). */
	.sk-story {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-top: 1rem;
	}

	.sk-frame {
		display: grid;
		grid-template-columns: minmax(0, 1.7fr) minmax(12rem, 0.85fr);
		gap: 14px;
		align-items: start;
	}

	.sk-main,
	.sk-rail {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	.sk-timeline {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}

	.sk-entry {
		display: grid;
		grid-template-columns: 110px minmax(0, 1fr);
		gap: 14px;
		padding: 14px;
		border-top: 1px solid #1d1d21;
	}

	.sk-entry:first-child {
		border-top: 0;
	}

	.sk-when,
	.sk-body {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}

	.sk-rail-card :global([data-skeleton='box']) {
		min-height: var(--sk-height);
	}

	.sk-rail-more {
		display: contents;
	}

	@media (max-width: 640px) {
		.sk-frame {
			grid-template-columns: minmax(0, 1fr);
		}

		.sk-entry {
			grid-template-columns: minmax(0, 1fr);
		}

		.sk-rail {
			gap: 6px;
		}

		.sk-rail-card :global([data-skeleton='box']) {
			min-height: 44px;
			justify-content: center;
		}

		.sk-rail-more {
			display: none;
		}
	}
</style>
