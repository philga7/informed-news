<script lang="ts">
	import Skeleton from '$lib/shell/Skeleton.svelte';
	import { countsLabel, topicHref, TOPICS_HREF, whyShown, type MyTopicsData } from './myTopics';
	import {
		HEAT_SELECTED_BORDER,
		HEAT_STEPS,
		HEAT_TEXT,
		heatmapIsQuiet,
		heatmapTopics,
		heatStep,
		tileCounts,
	} from './topicsHeatmap';

	/**
	 * The Topics heatmap on Home (NEWS-386), in place of the My topics list. One tile per topic
	 * the reader has not hidden, followed first, shaded by items shown in the last two days. A tap
	 * opens one "why shown" line under the grid; a second tap closes it. Each tile also links to
	 * its topic page. Until the reader's topic states land it shows neutral tiles with no names,
	 * so a hidden topic never shows.
	 */
	let {
		data,
		loaded,
		now,
	}: {
		/** Null while loading, or when the read failed (`loaded`). Unknown states count as failed. */
		data: MyTopicsData | null;
		loaded: boolean;
		/** For tests; the why-shown line otherwise reads the clock when it opens. */
		now?: Date;
	} = $props();

	const KEY = 'Shade = items shown, 2 days. Tap a tile for its counts and why shown. Hidden topics stay out.';

	let openId = $state<string | null>(null);

	const visible = $derived(data ? heatmapTopics(data.summaries, data.states) : []);
	const quiet = $derived(heatmapIsQuiet(visible));
	const open = $derived(visible.find((topic) => topic.topicId === openId) ?? null);

	// An open tile whose topic drops out (hidden elsewhere, a reload, the grid going quiet) is
	// forgotten, so it does not come back open on its own.
	$effect(() => {
		if (openId !== null && !visible.some((topic) => topic.topicId === openId)) openId = null;
	});

	function toggle(topicId: string): void {
		openId = openId === topicId ? null : topicId;
	}
</script>

<section
	class="heatmap"
	aria-labelledby="topics-heading"
	data-testid="topics-heatmap"
	style:--heat-name={HEAT_TEXT.name}
	style:--heat-counts={HEAT_TEXT.counts}
	style:--heat-selected={HEAT_SELECTED_BORDER}
>
	<div class="head">
		<h2 id="topics-heading">Topics · <span class="long">last</span> 2 days</h2>
		<a class="all" href={TOPICS_HREF}>All topics ›</a>
	</div>

	{#if !data || data.statesUnknown}
		{#if loaded}
			<p class="note">My topics could not be loaded.</p>
		{:else}
			<div class="grid">
				{#each Array.from({ length: 6 }) as _, tile (tile)}
					<Skeleton kind="tile" />
				{/each}
			</div>
			<!-- Holds the key line's room so the tiles landing do not move the blocks below. -->
			<p class="key placeholder" aria-hidden="true">{KEY}</p>
		{/if}
	{:else if quiet}
		<p class="note">Topic scoring has been retired, so topics no longer fill on their own. A story added by hand shows here for two days.</p>
	{:else}
		<ul class="grid" aria-label="Topics">
			{#each visible as topic (topic.topicId)}
				{@const step = heatStep(topic.shown)}
				<li
					class="tile"
					class:open={topic.topicId === openId}
					data-heat={step}
					data-bg={HEAT_STEPS[step]}
					style:background={HEAT_STEPS[step]}
				>
					<button
						type="button"
						class="toggle"
						aria-expanded={topic.topicId === openId}
						aria-controls={topic.topicId === openId ? 'topics-why' : undefined}
						onclick={() => toggle(topic.topicId)}
					>
						<!-- NEWS-398: one unbreakable box per word, so a name wraps only between words. -->
						<span class="name" title={topic.name}
							><span class="name-text"
								>{#each topic.name.split(/\s+/).filter((word) => word !== '') as word, index (index)}{#if index > 0}{' '}{/if}<span
										class="word">{word}</span
									>{/each}</span
							></span
						>
						<span class="counts">{tileCounts(topic)}</span>
					</button>
					<a class="go" href={topicHref(topic.topicId)} aria-label={`Open ${topic.name}`}>›</a>
				</li>
			{/each}
		</ul>
		<!-- Always present, so a screen reader hears the line when a tile opens it. -->
		<div aria-live="polite" data-testid="topics-why-live">
			{#if open}
				<div class="why" id="topics-why" data-testid="topics-why">
					<p class="why-head"><span class="why-name">{open.name}</span> · {countsLabel(open)} · why shown</p>
					<p class="why-rules">{whyShown(open, now ?? new Date())}</p>
				</div>
			{/if}
		</div>
		<p class="key">{KEY}</p>
	{/if}
</section>

<style>
	.heatmap {
		box-sizing: border-box;
		padding: 1rem 1.1rem 1.1rem;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		color: #ededed;
		font-family: var(--font-sans);
		min-width: 0;
	}

	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 0 0 0.6rem;
	}

	h2 {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.all {
		font-size: 0.8rem;
		color: #8fb3ff;
		text-decoration: none;
		white-space: nowrap;
	}

	.all:hover {
		text-decoration: underline;
	}

	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}

	.tile {
		position: relative;
		min-width: 0;
		min-height: 72px;
		box-sizing: border-box;
		border: 1px solid #242428;
		border-radius: 8px;
	}

	/* Open: a blue border and a blue bar on the left edge. */
	.tile.open {
		border-color: var(--heat-selected);
		box-shadow: inset 3px 0 0 var(--heat-selected);
	}

	.toggle {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: 2px;
		width: 100%;
		min-height: 62px;
		box-sizing: border-box;
		padding: 8px 9px;
		background: none;
		border: 0;
		border-radius: 8px;
		color: var(--heat-name);
		font: inherit;
		font-size: 0.75rem;
		text-align: left;
		cursor: pointer;
	}

	/* Keyboard focus: each control draws its own ring, apart from the open border. */
	.toggle:focus-visible,
	.go:focus-visible {
		outline: 2px solid var(--heat-selected);
		outline-offset: -4px;
	}

	/* The name row ends 44px down and clear of the corner link, so a tap on the name or the
	   counts always opens the why-shown line; only the corner opens the topic page. */
	.name {
		display: flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 36px;
		max-width: 100%;
		padding-right: 36px;
		font-weight: 500;
		line-height: 1.2;
	}

	.name-text {
		display: block;
		min-width: 0;
		max-width: 100%;
	}

	/* A word too long for the tile is cut with an ellipsis, never split (NEWS-398). */
	.word {
		display: inline-block;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		vertical-align: bottom;
	}

	.counts {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 0.69rem;
		color: var(--heat-counts);
	}

	/* The tile's link to its topic page: a 44px target in the corner. */
	.go {
		position: absolute;
		top: 0;
		right: 0;
		display: inline-flex;
		align-items: flex-start;
		justify-content: flex-end;
		width: 44px;
		height: 44px;
		box-sizing: border-box;
		padding: 8px 9px 0 0;
		color: var(--heat-selected);
		font-size: 0.9rem;
		line-height: 1;
		text-decoration: none;
	}

	.grid :global([data-skeleton='tile']) {
		height: 72px;
	}

	.why {
		margin-top: 8px;
		padding: 8px 10px;
		border: 1px solid #242428;
		border-radius: 8px;
		font-family: var(--font-mono);
		font-size: 0.69rem;
		color: #8b8b93;
	}

	.why p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.why-name {
		color: #ededed;
	}

	.why-rules {
		padding-top: 3px;
	}

	.note {
		margin: 0;
		font-size: 0.8rem;
		color: #8b8b93;
	}

	.key.placeholder {
		visibility: hidden;
	}

	.key {
		margin: 6px 0 0;
		font-family: var(--font-mono);
		font-size: 0.63rem;
		color: #8b8b93;
	}

	/* Phone (NEWS-344): two columns, the heading's short form, 44px targets. */
	@media (max-width: 39.99rem) {
		.grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.long,
		.key {
			display: none;
		}

		.toggle {
			font-size: 0.8125rem;
		}

		.all {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			margin: -14px 0;
		}
	}
</style>
