<script lang="ts">
	import type { DashboardStory } from './DevelopingList.svelte';
	import { relativePhrase } from './relativeTime';
	import { followStory, PICKER_HREF, pluralCount, STATUS_WORD, STORIES_LIST_HREF } from '$lib/firstRun/firstRun';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';

	/**
	 * Home with nothing followed (NEWS-458): the "Your stories" box, the newest shared stories with
	 * Follow. It gives way to the normal Stories panel once something is followed.
	 */
	let {
		stories,
		total,
		onReload,
		onPending,
		canPick = true,
		actionsOff = null,
	}: {
		stories: DashboardStory[];
		total: number;
		onReload: () => void;
		onPending?: (pending: boolean) => void;
		/** False for the operator: the picker sends them back to Home, so the link is left out. */
		canPick?: boolean;
		/** Set while the news service can't be reached (NEWS-462): Follow is off, and this is its tooltip. */
		actionsOff?: string | null;
	} = $props();

	const FOLLOW_FAILED = 'Follow failed. Try again.';
	let failedId = $state<string | null>(null);
	/** A Follow in flight: taps wait for its answer, as the other Follow controls do. */
	let pendingId = $state<string | null>(null);
	const now = Date.now();

	async function follow(id: string): Promise<void> {
		if (pendingId !== null) return;
		pendingId = id;
		failedId = null;
		onPending?.(true);
		beginWrite();
		let ok = false;
		try {
			ok = await followStory(id);
		} finally {
			onPending?.(false);
			endWrite();
			pendingId = null;
		}
		if (ok) onReload();
		else failedId = id;
	}

	function meta(story: DashboardStory): string {
		const parts = [STATUS_WORD[story.status]];
		const category = story.categories[0];
		if (category) parts.push(category.name);
		if (story.latestEntryAt !== null) parts.push(relativePhrase(story.latestEntryAt, now));
		return parts.join(' · ');
	}
</script>

<div class="box-inner" data-your-stories>
	<h2>Your stories · 0 new</h2>
	<p class="lead">You're not following any stories yet.</p>
	<p class="sub">
		Follow one and Home will show you when it moves, with what's new since your last look.
		{stories.length === 4 ? 'These four moved most recently:' : 'These moved most recently:'}
	</p>
	<ul>
		{#each stories as story (story.id)}
			<li>
				<div class="text">
					<a class="title" href="/shell/story/{encodeURIComponent(story.id)}">{story.title}</a>
					<span class="meta">{meta(story)}</span>
					{#if failedId === story.id}<span class="failed" role="alert">{FOLLOW_FAILED}</span>{/if}
				</div>
				<button type="button" class="follow" aria-label="Follow {story.title}" disabled={pendingId !== null || actionsOff !== null} title={actionsOff ?? undefined} onclick={() => void follow(story.id)}
					>Follow</button
				>
			</li>
		{/each}
	</ul>
	<p class="links">
		<a href={STORIES_LIST_HREF}>Browse all {pluralCount(total, 'story', 'stories')} ›</a>
		{#if canPick}<a href={PICKER_HREF}>Pick several at once ›</a>{/if}
	</p>
</div>

<style>
	.box-inner {
		min-width: 0;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.lead {
		margin: 0;
		font-weight: 600;
	}

	.sub {
		margin: 0.2rem 0 0.5rem;
		color: #c4c4ca;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		border-top: 1px solid #1d1d21;
		padding: 0.4rem 0;
		min-width: 0;
	}

	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.title {
		color: #ededed;
		text-decoration: none;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.meta {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b93;
	}

	.failed {
		font-size: 0.8rem;
		color: #f87171;
	}

	.follow {
		flex: none;
		min-height: 36px;
		padding: 0 0.8rem;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 0 1.2rem;
		margin: 0.5rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.links a {
		color: #8fb3ff;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}

	@media (max-width: 39.99rem) {
		.title {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
