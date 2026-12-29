<script lang="ts">
	import { onMount } from 'svelte';
	/**
	 * Right rail of the story page. Empty panels are left out. The root is
	 * omitted when every panel is empty, so the page stays one column.
	 */
	import {
		entryChart,
		formatChartDay,
		formatChartMonth,
		formatStoryDateRange,
		formatModuleDate,
		httpCitation,
		newYorkDay,
		railPanels,
		type RailEntry,
		type StoryRail,
	} from './storyRail';
	import StoryArtifactsPanel from './StoryArtifactsPanel.svelte';
	import StoryCfpPanel from './StoryCfpPanel.svelte';
	import MatchedNote from './MatchedNote.svelte';
	import StoryModule from './StoryModule.svelte';
	import EntryLabelChip from './EntryLabelChip.svelte';
	import type { ChipKey } from './storyFilters';
	import SeatsChart from './SeatsChart.svelte';
	import { CHAMBER_MIN_WIDTH_PX } from './seatsChamber';

	/**
	 * NEWS-344 (PhoneStory): on a phone the rail sits under the timeline with each section
	 * folded until tapped. Wide screens open every section. Decided once, when the page opens.
	 */
	let folded = $state(false);
	/**
	 * NEWS-456: a screen 360px wide or more can draw seats as a chamber. Decided once, too.
	 * It starts true, so only a phone under 360px swaps (chamber to bar) after the page opens.
	 */
	let wide = $state(true);
	onMount(() => {
		const media = typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;
		folded = media !== null && media('(max-width: 39.99rem)').matches;
		wide = media !== null && media(`(min-width: ${CHAMBER_MIN_WIDTH_PX}px)`).matches;
	});

	/** Wide screens keep the rail open: a click on an open heading does nothing there. */
	function keepOpenWhenWide(event: MouseEvent): void {
		const fold = (event.currentTarget as HTMLElement).parentElement;
		const phone = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 39.99rem)').matches;
		if (!phone && fold instanceof HTMLDetailsElement && fold.open) event.preventDefault();
	}

	interface Props {
		rail: StoryRail | null;
		entries: RailEntry[];
		now?: Date;
		/** NEWS-456: the story, for module links to its entries. */
		storyId?: string;
		/** NEWS-456: the timeline chip a front picks, and what a tap on it does. */
		chipFor?: (front: string) => ChipKey | null;
		onPick?: (key: ChipKey) => void;
		/** NEWS-534: the operator may unlink an item the site matched. */
		admin?: boolean;
	}

	let { rail, entries, now = new Date(), storyId = '', chipFor, onPick, admin = false }: Props = $props();

	/** The lead panel is drawn above the timeline, not here (NEWS-456). */
	const panels = $derived(railPanels(rail));
	const seats = $derived(panels.seats);
	const modules = $derived(panels.modules);
	const branches = $derived(rail?.branches ?? []);
	/** Rows the operator unlinked on this visit (NEWS-534), as `kind:id`: gone from the server, so gone here. */
	let unlinked = $state<string[]>([]);
	const breaking = $derived((rail?.breaking ?? []).filter((item) => !unlinked.includes(`breaking:${item.id}`)));
	const cfp = $derived((rail?.cfp ?? []).filter((item) => !unlinked.includes(`cfp_item:${item.id}`)));
	const artifacts = $derived(rail?.artifacts ?? []);
	const alsoIn = $derived(rail?.alsoIn ?? []);
	const dates = $derived(rail?.dates ?? []);
	const chart = $derived(entryChart(entries));
	const buckets = $derived(chart.buckets);
	/** "day", "week" or "month" in the title and the chart's name (NEWS-330). */
	const unitWord = $derived(chart.unit);
	const sourceGroups = $derived((rail?.sources.groups ?? []).filter((group) => group.outlets.length > 0));
	const sourceNote = $derived(sourceGroups.length > 0 ? (rail?.sources.note ?? null) : null);
	const related = $derived(rail?.related ?? []);
	const visible = $derived(
		seats.length > 0 ||
			modules.length > 0 ||
			breaking.length > 0 ||
			cfp.length > 0 ||
			artifacts.length > 0 ||
			dates.length > 0 ||
			buckets.length > 0 ||
			sourceGroups.length > 0 ||
			related.length > 0 ||
			alsoIn.length > 0,
	);

	const chartEnds = $derived.by(() => {
		const first = buckets[0]?.date;
		const last = buckets[buckets.length - 1]?.date;
		if (first === undefined || last === undefined) return null;
		if (chart.unit === 'month') return { first: formatChartMonth(first), last: formatChartMonth(last) };
		const withYear = first.slice(0, 4) !== last.slice(0, 4);
		return { first: formatChartDay(first, withYear), last: formatChartDay(last, withYear) };
	});

	const chartMax = $derived(Math.max(1, ...buckets.map((bucket) => bucket.count)));
</script>

{#if visible}
	<aside class="story-rail" aria-label="Story details">
		{#each seats as panel, panelIndex (panel.title + String(panelIndex))}
			<section class="card" aria-labelledby="rail-seats-{panelIndex}">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-seats-{panelIndex}">{panel.title}</span></summary>
				<SeatsChart {panel} {wide} />
				</details>
			</section>
		{/each}

		{#each modules as module (module.id)}
			<section class="card" aria-labelledby="rail-module-{module.id}" data-rail-module={module.kind}>
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-module-{module.id}">{module.title}</span></summary>
				<StoryModule {module} {storyId} {branches} {now} {chipFor} {onPick} />
				</details>
			</section>
		{/each}

		{#if breaking.length > 0}
			<section class="card" aria-labelledby="rail-breaking">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-breaking">BREAKING ABOUT THIS STORY</span></summary>
				<ul class="breaking">
					{#each breaking as item (item.id)}
						<li>
							<span class="when">{formatModuleDate(newYorkDay(new Date(item.occurredAt)), now)}</span>
							<EntryLabelChip label={item.label} />
							{#if item.entryId !== null && item.storyId !== null}
								<a href="/shell/story/{encodeURIComponent(item.storyId)}?entry={encodeURIComponent(item.entryId)}">{item.headline}</a>
							{:else}
								<span class="what">{item.headline}</span>
							{/if}
							{#if item.matched}
								<MatchedNote kind="breaking" id={item.id} title={item.headline} {admin} onUnlinked={() => unlinked.push(`breaking:${item.id}`)} />
							{/if}
						</li>
					{/each}
				</ul>
				</details>
			</section>
		{/if}

		<!-- Keyed by story, so "Show all" on one story never carries over to the next. -->
		{#key storyId}
			<StoryCfpPanel items={cfp} {now} {folded} onSummaryClick={keepOpenWhenWide} {admin} onUnlinked={(id) => unlinked.push(`cfp_item:${id}`)} />
		{/key}

		{#if dates.length > 0}
			<section class="card" aria-labelledby="rail-dates">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-dates">NEXT DATES</span></summary>
				<ul class="dates">
					{#each dates as date, index (`${date.startsOn}-${date.label}-${index}`)}
						<li>
							<span class="when">{formatStoryDateRange(date.startsOn, date.endsOn, now)}</span>
							<span class="what">{date.label}</span>
						</li>
					{/each}
				</ul>
				</details>
			</section>
		{/if}

		{#if buckets.length > 0 && chartEnds !== null}
			<section class="card" aria-labelledby="rail-chart">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-chart">ENTRIES PER {unitWord.toUpperCase()}</span></summary>
				<div
					class="chart"
					role="img"
					aria-label="Entries per {unitWord} from {chartEnds.first} to {chartEnds.last}"
				>
					<div class="bars">
						{#each buckets as bucket, index (bucket.date)}
							<div class="slot">
								<div
									class="bar"
									class:latest={index === buckets.length - 1}
									data-day={bucket.date}
									data-latest={index === buckets.length - 1 ? 'true' : undefined}
									style:height={bucket.count === 0 ? '0' : `${(bucket.count / chartMax) * 100}%`}
								></div>
							</div>
						{/each}
					</div>
					<div class="axis">
						<span>{chartEnds.first}</span>
						<span>{chartEnds.last}</span>
					</div>
				</div>
				</details>
			</section>
		{/if}

		<!-- Primary records, just above the news reporting (NEWS-515). Keyed as the CFP panel is. -->
		{#key storyId}
			<StoryArtifactsPanel items={artifacts} {folded} onSummaryClick={keepOpenWhenWide} />
		{/key}

		{#if sourceGroups.length > 0}
			<section class="card" aria-labelledby="rail-sources">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-sources">SOURCES - CITED IN THESE ENTRIES</span></summary>
				{#each sourceGroups as group, index (`${group.label ?? 'ungrouped'}-${index}`)}
					{#if group.label !== null}
						<p class="group">{group.label}</p>
					{/if}
					<p class="outlets">
						{#each group.outlets as outlet (outlet.name)}
							{#if httpCitation(outlet.url)}
								<a href={outlet.url}>{outlet.name} {outlet.count}</a>
							{:else}
								<span>{outlet.name} {outlet.count}</span>
							{/if}
						{/each}
					</p>
				{/each}
				{#if sourceNote !== null}
					<p class="note">{sourceNote}</p>
				{/if}
				</details>
			</section>
		{/if}

		{#if related.length > 0}
			<section class="card" aria-labelledby="rail-related">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-related">RELATED</span></summary>
				<ul class="related">
					{#each related as row (row.id)}
						<li>
							<a href="/shell/story/{encodeURIComponent(row.id)}">{row.title} <span aria-hidden="true">↗</span></a>
							<p class="note">{row.note}</p>
						</li>
					{/each}
				</ul>
				</details>
			</section>
		{/if}

		{#if alsoIn.length > 0}
			<section class="card" aria-labelledby="rail-also-in">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-also-in">ALSO IN</span></summary>
				<ul class="also-in">
					{#each alsoIn as group (group.tag.slug)}
						<li>
							<span class="tag">{group.tag.name.replace(/^#+/, '')}</span>
							{#each group.stories as story, index (story.id)}{#if index > 0}<span class="sep">, </span>{/if}<a href="/shell/story/{encodeURIComponent(story.id)}">{story.title}</a>{/each}
						</li>
					{/each}
				</ul>
				</details>
			</section>
		{/if}
	</aside>
{/if}

<style>
	.story-rail {
		--tl-card: #111114;
		--tl-line: #232328;
		--tl-text: #ececee;
		--tl-body: #9a9aa2;
		--tl-muted: #62626a;
		--tl-blue: #8fb0ff;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}

	.card {
		background: var(--tl-card);
		border: 1px solid var(--tl-line);
		border-radius: 8px;
		padding: 0.75rem 0.8rem 0.85rem;
		min-width: 0;
	}

	.h3,
	.group,
	.when {
		font-family: var(--font-mono);
		font-variant-caps: all-small-caps;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.h3 {
		display: block;
		margin: 0 0 0.55rem;
		color: var(--tl-muted);
		font-size: 0.72rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.dates,
	.related,
	.breaking,
	.also-in {
		list-style: none;
		margin: 0.55rem 0 0;
		padding: 0;
	}

	.dates li {
		display: flex;
		gap: 0.45rem;
		align-items: baseline;
		margin-top: 0.28rem;
		color: var(--tl-body);
		font-size: 0.82rem;
		overflow-wrap: anywhere;
	}

	.note {
		margin: 0.45rem 0 0;
		color: var(--tl-muted);
		font-size: 0.78rem;
		overflow-wrap: anywhere;
	}

	.dates li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		column-gap: 0.7rem;
	}

	.when {
		color: var(--tl-text);
		font-size: 0.78rem;
		white-space: nowrap;
	}

	.what {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.chart {
		min-width: 0;
	}

	.bars {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		height: 4.5rem;
	}

	.slot {
		flex: 1 1 0;
		min-width: 0;
		height: 100%;
		display: flex;
		align-items: flex-end;
	}

	.bar {
		width: 100%;
		background: var(--tl-body);
		border-radius: 2px 2px 0 0;
		min-height: 0;
	}

	.bar.latest {
		background: var(--tl-blue);
		min-height: 2px;
	}

	.axis {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		margin-top: 0.35rem;
		color: var(--tl-muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
	}

	.group {
		margin: 0.55rem 0 0.2rem;
		color: var(--tl-muted);
		font-size: 0.68rem;
	}

	.outlets {
		margin: 0;
		color: var(--tl-body);
		font-size: 0.82rem;
		line-height: 1.55;
		overflow-wrap: anywhere;
	}

	.outlets a,
	.outlets span {
		margin-right: 0.65rem;
		white-space: normal;
	}

	.outlets a {
		color: var(--tl-text);
	}

	.related a {
		color: var(--tl-text);
		overflow-wrap: anywhere;
	}

	.breaking li,
	.also-in li {
		margin-top: 0.45rem;
		color: var(--tl-body);
		font-size: 0.82rem;
		overflow-wrap: anywhere;
	}

	.breaking li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		align-items: baseline;
	}

	.breaking a,
	.also-in a {
		color: var(--tl-text);
		overflow-wrap: anywhere;
	}

	.tag {
		margin-right: 0.4rem;
		color: var(--tl-muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
	}

	.sep {
		color: var(--tl-muted);
	}

	.related li {
		margin-top: 0.55rem;
	}

	.fold > summary {
		display: block;
		list-style: none;
	}

	.fold > summary::-webkit-details-marker {
		display: none;
	}

	/* Closed on any width (a phone turned to landscape), the row shows it opens. */
	.fold:not([open]) > summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		cursor: pointer;
	}

	.fold:not([open]) > summary .h3 {
		margin: 0;
	}

	.fold:not([open]) > summary::after {
		content: '▾';
		color: var(--tl-muted);
		font-size: 0.75rem;
	}

	/* NEWS-344 (PhoneStory): each section is a 44px row that opens when tapped. */
	@media (max-width: 39.99rem) {
		.fold > summary {
			display: flex;
			align-items: center;
			justify-content: space-between;
			min-height: 44px;
			cursor: pointer;
		}

		.fold > summary .h3 {
			margin: 0;
		}

		.fold > summary::after {
			content: '▾';
			color: var(--tl-muted);
			font-size: 0.75rem;
		}

		.fold[open] > summary::after {
			content: '▴';
		}

		.fold[open] > summary {
			margin-bottom: 0.4rem;
		}
	}

	/* NEWS-344: standalone links are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
