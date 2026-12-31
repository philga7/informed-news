<script lang="ts">
	/**
	 * "What's moving" on Home (NEWS-383): Breaking items and one row per developing story with
	 * news, newest first, in the Round 4 feed slot. Relative times are worked out only after
	 * mount and swap text once a minute, on the minute (NEWS-372). The rows are keyed, so a tick
	 * or a reload with the same rows changes text and never redraws a row.
	 */
	import { onMount, tick as settle, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { breakingHref, type BreakingItem } from './breakingItem';
	import { cfpTimeLabel, isHttpUrl } from './cfpFormat';
	import type { DashboardStory, StoryStatus } from './DevelopingList.svelte';
	import LabelExplainer from './LabelExplainer.svelte';
	import {
		displayRows,
		FEED_LIMIT,
		movingRows,
		nextHold,
		NO_HOLD,
		releaseHold,
		type FeedHold,
		type FeedRow,
	} from './movingFeed';
	import NowSummary from './NowSummary.svelte';
	import { readUpToLine, relativePhrase, utcMonthDay } from './relativeTime';
	import { operatorRemovalText } from './removal';
	import type { FeedScope } from './homePanels';

	interface Props {
		breaking: BreakingItem[];
		developing: DashboardStory[];
		/**
		 * True when these lists came from a live push (NEWS-384): new rows then wait behind
		 * "↑ N new · show" instead of going in at once. Read when the lists change.
		 */
		pushed?: boolean;
		/**
		 * NEWS-459: the Yours/All switch. `scope` names the list the parent passed in (it filters
		 * Yours itself); null draws no switch. `onScope` asks the parent to change it.
		 */
		scope?: FeedScope | null;
		onScope?: (scope: FeedScope) => void;
	}

	let { breaking, developing, pushed = false, scope = null, onScope }: Props = $props();

	/** The browser's clock, null until mount so nothing time-dependent is drawn on the server. */
	let nowMs = $state<number | null>(null);
	const uid = $props.id();
	let showAll = $state(false);
	/** Stories whose NOW summary is unfolded (NEWS-508), kept by id across refreshes. */
	const unfolded = new SvelteSet<string>();

	const rows = $derived(nowMs === null ? [] : movingRows(breaking, developing, nowMs));
	let hold = $state<FeedHold>(NO_HOLD);
	const drawn = $derived(displayRows(rows, hold));
	const shown = $derived(showAll ? drawn : drawn.slice(0, FEED_LIMIT));
	const more = $derived(drawn.length - FEED_LIMIT);
	// A list that drops to 8 rows or fewer closes Show all, so a later longer list starts folded.
	$effect.pre(() => {
		if (more <= 0 && untrack(() => showAll)) showAll = false;
	});
	const waiting = $derived(hold.held.size);
	/** Rows just put in by a tap: a short fade and a faint blue wash until the next scroll. */
	let fresh = $state<ReadonlySet<string>>(new Set());
	/** Story rows whose +N just changed: blue for up to 600 ms. */
	let bumped = $state<ReadonlySet<string>>(new Set());
	let listEl = $state<HTMLElement | null>(null);
	let feedEl = $state<HTMLElement | null>(null);

	/** Not reactive, so the effect below depends only on the lists. */
	let mounted = false;

	onMount(() => {
		mounted = true;
		nowMs = Date.now();
		hold = releaseHold(movingRows(breaking, developing, nowMs));
		let timer: ReturnType<typeof setTimeout>;
		const tick = (): void => {
			// The next minute boundary, so every row's text changes together, once.
			timer = setTimeout(() => {
				nowMs = Date.now();
				tick();
			}, 60_000 - (Date.now() % 60_000));
		};
		tick();
		// A hidden tab's timers are slowed; catch the text up as soon as it is shown again.
		const onVisible = (): void => {
			if (document.visibilityState !== 'visible') return;
			clearTimeout(timer);
			nowMs = Date.now();
			tick();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			mounted = false;
			clearTimeout(timer);
			if (bumpTimer !== null) clearTimeout(bumpTimer);
			clearFresh?.();
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	function underReader(key: string): boolean {
		const row = listEl?.querySelector(`[data-key="${CSS.escape(key)}"]`);
		if (!row) return false;
		return row.matches(':hover') || row.contains(document.activeElement);
	}

	function counts(list: readonly FeedRow[]): Map<string, number> {
		return new Map(list.flatMap((row) => (row.kind === 'story' ? [[row.key, row.story.newCount] as const] : [])));
	}

	let bumpTimer: ReturnType<typeof setTimeout> | null = null;
	/** The rows on screen after the last render: what the reader sees when a push lands. */
	let lastShown: readonly FeedRow[] = [];
	$effect(() => {
		lastShown = drawn;
	});
	let clearFresh: (() => void) | null = null;

	// A new list (a re-check, a reload or a push) is labelled against the time it arrived. Before
	// the DOM changes, a push decides which rows wait and which shown row stays (NEWS-384).
	$effect.pre(() => {
		const nextBreaking = breaking;
		const nextDeveloping = developing;
		if (!mounted) return;
		untrack(() => {
			const now = Date.now();
			const next = movingRows(nextBreaking, nextDeveloping, now);
			const before = lastShown;
			const was = counts(before);
			hold = nextHold(hold, next, pushed, before, underReader);
			const changed = [...counts(next)].filter(([key, count]) => was.has(key) && was.get(key) !== count).map(([key]) => key);
			if (changed.length > 0) {
				bumped = new Set(changed);
				if (bumpTimer !== null) clearTimeout(bumpTimer);
				bumpTimer = setTimeout(() => (bumped = new Set()), 600);
			}
			nowMs = now;
		});
	});

	/** "↑ N new · show": put the waiting rows in at the top, keeping the feed where it was. */
	async function showWaiting(): Promise<void> {
		const top = feedEl?.getBoundingClientRect().top ?? null;
		const added = [...hold.held].filter((key) => !hold.known.has(key));
		hold = releaseHold(rows);
		fresh = new Set(added);
		await settle();
		const after = feedEl?.getBoundingClientRect().top ?? null;
		if (top !== null && after !== null && Math.abs(after - top) > 0.5) window.scrollBy(0, after - top);
		// The pill is gone; keep keyboard focus at the first row it put in.
		const first = added.length > 0 ? listEl?.querySelector<HTMLElement>(`[data-key="${CSS.escape(added[0] ?? '')}"] a`) : null;
		(first ?? listEl?.querySelector<HTMLElement>('a'))?.focus({ preventScroll: true });
		if (added.length > 0) {
			clearFresh?.();
			// After the frame, so the scroll this tap just made (or the browser's anchoring) does not
			// clear the wash at once.
			requestAnimationFrame(() => {
				if (!mounted) return;
				const onScroll = (): void => {
					fresh = new Set();
					clearFresh?.();
				};
				window.addEventListener('scroll', onScroll, { passive: true });
				clearFresh = () => {
					window.removeEventListener('scroll', onScroll);
					clearFresh = null;
				};
			});
		}
	}

	const STATUS_WORDS: Record<StoryStatus, string> = {
		developing: 'Developing',
		active: 'Active',
		stalled: 'Stalled',
		waiting: 'Waiting',
		closed: 'Closed',
	};

	type When = { relative: string | null; clock: string; iso: string } | null;

	function when(row: FeedRow, now: number): When {
		if (row.kind === 'breaking') {
			const iso = row.item.occurredAt;
			return { relative: relativePhrase(iso, now), clock: cfpTimeLabel(iso, new Date(now), true), iso };
		}
		const { latestEntryAt, latestEntryPrecision } = row.story;
		if (latestEntryAt === null) return null;
		// A day-only entry keeps its date label and gets no "ago".
		if (latestEntryPrecision === 'day') {
			return { relative: null, clock: utcMonthDay(latestEntryAt), iso: latestEntryAt.slice(0, 10) };
		}
		if (latestEntryPrecision === 'time') {
			return {
				relative: relativePhrase(latestEntryAt, now),
				clock: cfpTimeLabel(latestEntryAt, new Date(now), true),
				iso: latestEntryAt,
			};
		}
		return null;
	}
</script>

<div class="feed" bind:this={feedEl}>
	<div class="head">
		<h2>What's moving{scope === 'yours' ? ' · yours' : ''}</h2>
		{#if scope !== null}
			<!-- NEWS-459: Yours = followed stories with news and Breaking about them; All = everything. -->
			<div class="scope" role="group" aria-label="Show in What's moving">
				{#each [['yours', 'Yours'], ['all', 'All']] as const as [value, word] (value)}
					<button type="button" aria-pressed={scope === value} onclick={() => onScope?.(value)}>{word}</button>
				{/each}
			</div>
		{:else if rows.length > 0}<p class="note">newest first</p>{/if}
	</div>
	{#if nowMs !== null}
		{#if waiting > 0}
			<!-- LiveStates: the pill sits at the top of the feed, not over the page. -->
			<button
				type="button"
				class="pill-new"
				aria-label="Show {waiting} new {waiting === 1 ? 'row' : 'rows'}"
				onclick={() => void showWaiting()}><span aria-hidden="true">↑ {waiting} new · show</span></button
			>
		{/if}
		{#if drawn.length === 0}
			{#if scope === 'yours'}
				<!-- NEWS-459: Yours can be empty while All is not; offer All (Phil, Dec 18). -->
				<p class="nothing">
					Nothing new in the stories you follow · <button type="button" class="show-all" onclick={() => onScope?.('all')}
						>Show all</button
					>
				</p>
			{:else}
				<p class="nothing">nothing yet</p>
			{/if}
		{:else}
			<ul id="{uid}-rows" bind:this={listEl}>
				{#each shown as row (row.key)}
					{@const time = when(row, nowMs)}
					<li data-kind={row.kind} data-key={row.key} class:fresh={fresh.has(row.key)}>
						{#if row.kind === 'breaking'}
							{@const entry = row.item}
							{@const href = breakingHref(entry)}
							{@const linked = isHttpUrl(entry.url)}
							{@const mark = operatorRemovalText(entry)}
							{#if mark !== null}<span class="removal-mark">{mark}</span>{/if}
							<span class="when">
								{#if time?.relative}<span class="rel">{time.relative}</span>{/if}
								{#if time}<time class="clock" datetime={time.iso}>{time.clock}</time>{/if}
							</span>
							<span class="body">
								<span class="kind breaking-kind">Breaking</span>
								<span class="headline">
									{#if href}<a {href}>{entry.headline}</a>{:else}{entry.headline}{/if}
									{#if entry.private}<span class="private">Private</span>{/if}
									{#if entry.adminOnly}<span class="private">Only you</span>{/if}
								</span>
							</span>
							<span class="meta">
								<LabelExplainer label={entry.label} sourceCount={(entry.sourceName || linked ? 1 : 0) + (isHttpUrl(entry.viaUrl ?? null) ? 1 : 0)} />
								{#if entry.sourceName || entry.via || (linked && !entry.sourceName)}
									<span class="source" data-source
										>{#if entry.sourceName}{#if linked}<a href={entry.url}>{entry.sourceName}</a>{:else}{entry.sourceName}{/if}{/if}{#if entry.sourceName && entry.via}{' '}{/if}{#if entry.via}{#if isHttpUrl(entry.viaUrl ?? null)}<a class="credit" href={entry.viaUrl}>{entry.via}</a>{:else}via {entry.via}{/if}{/if}{#if linked && !entry.sourceName}{entry.via ? ' ' : ''}<a href={entry.url} aria-label="Open source">↗</a>{/if}</span
									>
								{/if}
							</span>
						{:else}
							{@const story = row.story}
							{@const mark = operatorRemovalText(story)}
							{#if mark !== null}<span class="removal-mark">{mark}</span>{/if}
							<span class="when">
								{#if time?.relative}<span class="rel">{time.relative}</span>{/if}
								{#if time}<time class="clock" datetime={time.iso}>{time.clock}</time>{/if}
							</span>
							<span class="body">
								<span class="kind"
									>{#if story.role === 'branch'}<span class="status">Branch</span>{:else}<span
											class="status"
											data-status={story.status}>{STATUS_WORDS[story.status]}</span
										>{/if}<span class="sep">{' · '}</span><span class="count" class:bumped={bumped.has(row.key)}>+{story.newCount} new</span></span
								>
								<span class="headline">
									<a href="/shell/story/{encodeURIComponent(story.id)}">{story.title}</a>
									{#if story.private}<span class="private">Private</span>{/if}
								</span>
								{#if story.role === 'branch' && story.hubTitle !== null}
									<span class="hub"><span aria-hidden="true">↳{' '}</span><span class="sr-only">part of{' '}</span>{story.hubTitle}</span>
								{/if}
								{#if story.nowSummary !== null}
									<span class="now"><NowSummary id={story.id} title={story.title} summary={story.nowSummary} word="NOW" {unfolded} /></span>
								{/if}
							</span>
							<span class="meta">
								{#if story.readUpTo !== null}<span class="read">{readUpToLine(story.readUpTo)}</span>{/if}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
			{#if more > 0}
				<button
					type="button"
					class="more"
					aria-expanded={showAll}
					aria-controls="{uid}-rows"
					onclick={() => (showAll = !showAll)}
				>
					{showAll ? 'Show fewer' : `${more} more · Show all`}
				</button>
			{/if}
		{/if}
	{/if}
</div>

<style>
	.feed {
		box-sizing: border-box;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0 0.25rem;
		overflow-wrap: anywhere;
		min-width: 0;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1rem;
		padding: 0 0.9rem;
	}

	/* NEWS-459: an empty Yours links to All, in the feed's link blue. */
	.show-all {
		background: none;
		border: none;
		padding: 0;
		color: #8fb3ff;
		font: inherit;
		cursor: pointer;
	}

	.show-all:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
		border-radius: 4px;
	}

	/* NEWS-459: the Yours/All switch, as drawn (HomeOne): the chosen word bright, the other dim. */
	.scope {
		display: flex;
		gap: 0.15rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.scope button {
		background: none;
		border: none;
		padding: 0.1rem 0.35rem;
		color: #8b8b93;
		font: inherit;
		cursor: pointer;
	}

	.scope button[aria-pressed='true'] {
		color: #ededed;
		font-weight: 600;
	}

	.scope button:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 1px;
		border-radius: 4px;
	}

	h2 {
		margin: 0 0 0.5rem;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.note {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b93;
	}

	.nothing {
		margin: 0.2rem 0 0.6rem;
		padding: 0 0.9rem;
		color: #8b8b93;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: grid;
		grid-template-columns: 5.25rem minmax(0, 1fr) fit-content(11rem);
		grid-template-areas:
			'mark mark mark'
			'when body meta';
		/* The mark row is empty on most rows; its own margin spaces it, so no row gap. */
		row-gap: 0;
		column-gap: 0.75rem;
		padding: 0.65rem 0.9rem 0.65rem 0.75rem;
		border-top: 1px solid #1d1d21;
	}

	/* Breaking rows carry a thin red edge, as the Round 4 drawing. */
	li[data-kind='breaking'] {
		box-shadow: inset 2px 0 0 #f0585d;
	}

	.removal-mark {
		grid-area: mark;
		margin: 0 0 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		color: #8b8b93;
	}

	.when {
		grid-area: when;
		display: flex;
		flex-direction: column;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		overflow-wrap: normal;
	}

	.rel {
		font-size: 0.75rem;
		color: #ededed;
	}

	.clock {
		font-size: 0.7rem;
		color: #8b8b93;
	}

	.body {
		grid-area: body;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		min-width: 0;
	}

	.kind {
		font-family: var(--font-mono);
		font-size: 0.64rem;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.breaking-kind {
		color: #f0585d;
	}

	.status[data-status='developing'] {
		color: #e5a53d;
	}

	.status[data-status='active'] {
		color: #f87171;
	}

	.count {
		color: #8fb3ff;
		font-variant-numeric: tabular-nums;
	}

	.headline {
		font-weight: 500;
		color: #ededed;
	}

	.headline a {
		color: inherit;
		text-decoration: none;
	}

	.headline a:hover {
		text-decoration: underline;
	}

	a:focus-visible,
	.more:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	.private {
		margin-left: 0.4em;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-weight: 400;
		color: #9a9aa2;
	}

	.hub {
		font-size: 0.8rem;
		color: #8b8b93;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	.now {
		font-size: 0.85rem;
		color: #b4b4bb;
	}

	.meta {
		grid-area: meta;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.25rem;
		text-align: right;
		min-width: 0;
	}

	/* The second report is a sentence of its own, under the source. */
	.source .credit {
		display: block;
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}

	.source,
	.source a,
	.read {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b93;
		text-decoration: none;
	}

	.more {
		display: block;
		width: 100%;
		margin: 0;
		padding: 0.5rem 0.9rem;
		border: 0;
		border-top: 1px solid #1d1d21;
		background: none;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #8b8b93;
		text-align: left;
		cursor: pointer;
	}

	.more:hover {
		color: #ededed;
	}

	/* Live push (NEWS-384, LiveStates motion storyboard). */
	.pill-new {
		display: inline-flex;
		align-items: center;
		margin: 0 0.9rem 0.5rem;
		padding: 0.15rem 0.7rem;
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		color: #ededed;
		background: #151b2b;
		border: 1px solid #8fb3ff;
		border-radius: 999px;
		cursor: pointer;
		animation: feed-fade 150ms ease-out;
	}

	.pill-new:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	li.fresh {
		background: rgba(143, 179, 255, 0.06);
		animation: feed-fade 200ms ease-out;
	}

	.count.bumped {
		animation: feed-bump 600ms ease-out;
	}

	@keyframes feed-fade {
		from {
			opacity: 0;
		}
	}

	@keyframes feed-bump {
		from {
			color: #ededed;
			text-shadow: 0 0 0.6em rgba(143, 179, 255, 0.8);
		}
	}

	/* No fades, slides or highlights: the pill still says "N new" and a tap shows the rows at once. */
	@media (prefers-reduced-motion: reduce) {
		.pill-new,
		li.fresh,
		.count.bumped {
			animation: none;
		}

		li.fresh {
			background: none;
		}
	}

	/* The phone row (PhoneHome): one column, the kind and time on one line, then the title. */
	@media (max-width: 39.99rem) {
		.feed {
			padding-top: 0.65rem;
		}

		.head {
			padding: 0 0.8rem;
		}

		li {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'mark'
				'when'
				'body'
				'meta';
			padding: 0.6rem 0.8rem;
		}

		.when {
			flex-direction: row;
			gap: 0.5rem;
			margin-bottom: 0.15rem;
		}

		/* A 44px target, as Developing's title link (NEWS-369). */
		.headline a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		.meta {
			margin-top: 0.15rem;
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			gap: 0.25rem 0.6rem;
			text-align: left;
		}

		.pill-new {
			min-height: 44px;
			margin: 0 0.8rem 0.5rem;
		}

		.more {
			min-height: 44px;
			padding: 0 0.8rem;
		}
	}
</style>
