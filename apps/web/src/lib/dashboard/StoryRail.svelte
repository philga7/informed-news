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
		httpCitation,
		type RailEntry,
		type StoryRail,
	} from './storyRail';

	/**
	 * NEWS-344 (PhoneStory): on a phone the rail sits under the timeline with each section
	 * folded until tapped. Wide screens open every section. Decided once, when the page opens.
	 */
	let folded = $state(false);
	onMount(() => {
		folded = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 39.99rem)').matches;
	});

	/** Wide screens keep the rail open: a click on an open heading does nothing there. */
	function keepOpenWhenWide(event: MouseEvent): void {
		const fold = (event.currentTarget as HTMLElement).parentElement;
		const phone = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 39.99rem)').matches;
		if (!phone && fold instanceof HTMLDetailsElement && fold.open) event.preventDefault();
	}

	let { rail, entries, now = new Date() }: { rail: StoryRail | null; entries: RailEntry[]; now?: Date } =
		$props();

	const COLORS = ['#8fb0ff', '#3ecf8e', '#f2a93b', '#e07a5f', '#c4b5fd', '#7fd1c7', '#f0d27a', '#f4a4c0'];

	const seats = $derived((rail?.seats ?? []).filter((panel) => panel.segments.length > 0));
	const dates = $derived(rail?.dates ?? []);
	const chart = $derived(entryChart(entries));
	const buckets = $derived(chart.buckets);
	/** "day", "week" or "month" in the title and the chart's name (NEWS-330). */
	const unitWord = $derived(chart.unit);
	const sourceGroups = $derived((rail?.sources.groups ?? []).filter((group) => group.outlets.length > 0));
	const sourceNote = $derived(sourceGroups.length > 0 ? (rail?.sources.note ?? null) : null);
	const related = $derived(rail?.related ?? []);
	const visible = $derived(
		seats.length > 0 || dates.length > 0 || buckets.length > 0 || sourceGroups.length > 0 || related.length > 0,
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

	function seatLabel(panel: (typeof seats)[number]): string {
		const parts = panel.segments.map((segment) => `${segment.name} ${segment.value}`);
		if (panel.threshold !== null && barSize(panel) > 0) parts.push(`threshold ${panel.threshold}`);
		if (typeof panel.total === 'number') parts.push(`total ${panel.total}`);
		return parts.join(', ');
	}

	function segmentSum(panel: (typeof seats)[number]): number {
		return panel.segments.reduce((total, segment) => total + segment.value, 0);
	}

	/** What the whole bar stands for: the sent total when it holds the segments, else their sum (NEWS-330). */
	function barSize(panel: (typeof seats)[number]): number {
		const sum = segmentSum(panel);
		return typeof panel.total === 'number' && panel.total >= sum ? panel.total : sum;
	}

	/** Seats in the total that no segment holds: the empty end of the bar. */
	function restOf(panel: (typeof seats)[number]): number {
		return barSize(panel) - segmentSum(panel);
	}

	function markerAt(panel: (typeof seats)[number]): number | null {
		if (panel.threshold === null) return null;
		const size = barSize(panel);
		if (size <= 0) return null;
		return Math.min(1, Math.max(0, panel.threshold / size));
	}
</script>

{#if visible}
	<aside class="story-rail" aria-label="Story details">
		{#each seats as panel, panelIndex (panel.title + String(panelIndex))}
			{@const marker = markerAt(panel)}
			<section class="card" aria-labelledby="rail-seats-{panelIndex}">
				<details class="fold" open={!folded}>
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-seats-{panelIndex}">{panel.title}</span></summary>
				<div class="seat-bar" role="img" aria-label={seatLabel(panel)}>
					<div class="seat-fill">
						{#each panel.segments as segment, index (segment.name + String(index))}
							{#if segment.value > 0}
								<span
									class="seg"
									style:flex={String(segment.value)}
									style:background={COLORS[index % COLORS.length]}
								></span>
							{/if}
						{/each}
						{#if restOf(panel) > 0}
							<span class="seg rest" style:flex={String(restOf(panel))} data-rest="true"></span>
						{/if}
					</div>
					{#if marker !== null}
						<span class="threshold" style:left="{marker * 100}%" data-threshold="true"></span>
					{/if}
				</div>
				<ul class="legend">
					{#each panel.segments as segment, index (segment.name + String(index))}
						<li>
							<span class="swatch" style:background={COLORS[index % COLORS.length]}></span>
							{segment.name} {segment.value}
						</li>
					{/each}
				</ul>
				{#if panel.note !== null}
					<p class="note">{panel.note}</p>
				{/if}
				</details>
			</section>
		{/each}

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
					<summary onclick={keepOpenWhenWide}><span class="h3" role="heading" aria-level="3" id="rail-related">RELATED STORIES</span></summary>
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

	.seat-bar {
		position: relative;
		height: 0.7rem;
	}

	.seat-fill {
		display: flex;
		height: 100%;
		border-radius: 999px;
		overflow: hidden;
		background: var(--tl-line);
	}

	.seg {
		min-width: 0;
		height: 100%;
	}

	/* Seats in the sent total that no bloc holds (NEWS-330). */
	.seg.rest {
		background: #232328;
	}

	.threshold {
		position: absolute;
		top: -2px;
		bottom: -2px;
		width: 2px;
		background: var(--tl-text);
	}

	.legend,
	.dates,
	.related {
		list-style: none;
		margin: 0.55rem 0 0;
		padding: 0;
	}

	.legend li,
	.dates li {
		display: flex;
		gap: 0.45rem;
		align-items: baseline;
		margin-top: 0.28rem;
		color: var(--tl-body);
		font-size: 0.82rem;
		overflow-wrap: anywhere;
	}

	.swatch {
		width: 0.55rem;
		height: 0.55rem;
		border-radius: 2px;
		flex: none;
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
