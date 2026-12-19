<script lang="ts">
	/**
	 * A seats panel's chart (NEWS-330, NEWS-456). With 650 seats or fewer on a screen
	 * 360px wide or more it draws a chamber: seats coloured in segment order, unheld
	 * seats in the middle, the threshold in the open centre. Otherwise it draws the bar.
	 */
	import { chamberLayout, drawAsChamber, seatOrder } from './seatsChamber';
	import type { RailSeat } from './storyRail';

	let { panel, wide }: { panel: RailSeat; wide: boolean } = $props();

	const COLORS = ['#8fb0ff', '#3ecf8e', '#f2a93b', '#e07a5f', '#c4b5fd', '#7fd1c7', '#f0d27a', '#f4a4c0'];
	const UNHELD = '#3f3f46';

	const sum = $derived(panel.segments.reduce((total, segment) => total + segment.value, 0));
	/** What the whole chart stands for: the sent total when it holds the segments, else their sum. */
	const size = $derived(typeof panel.total === 'number' && panel.total >= sum ? panel.total : sum);
	/** Seats in the total that no segment holds. */
	const rest = $derived(size - sum);
	/** One dot per seat needs whole seat counts: a fractional or negative value keeps the bar. */
	const whole = $derived(
		Number.isInteger(size) && panel.segments.every((segment) => Number.isInteger(segment.value) && segment.value >= 0),
	);
	const chamber = $derived(whole && drawAsChamber(size, wide));
	const layout = $derived(chamber ? chamberLayout(size) : null);
	const order = $derived(
		chamber
			? seatOrder(
					panel.segments.map((segment) => segment.value),
					size,
				)
			: [],
	);
	const marker = $derived.by(() => {
		if (panel.threshold === null || size <= 0) return null;
		return Math.min(1, Math.max(0, panel.threshold / size));
	});

	const label = $derived.by(() => {
		const parts = panel.segments.map((segment) => `${segment.name} ${segment.value}`);
		if (panel.threshold !== null && size > 0) parts.push(`threshold ${panel.threshold}`);
		if (typeof panel.total === 'number') parts.push(`total ${panel.total}`);
		return parts.join(', ');
	});

	function seatColor(index: number): string {
		const segment = order[index];
		return segment === null || segment === undefined ? UNHELD : (COLORS[segment % COLORS.length] ?? UNHELD);
	}
</script>

{#if layout !== null}
	<div class="chamber" data-seats="chamber">
		<svg
			viewBox="0 0 {layout.width.toFixed(1)} {layout.height.toFixed(1)}"
			width="100%"
			role="img"
			aria-label={label}
		>
			{#each layout.seats as seat, index (index)}
				<circle
					cx={seat.x.toFixed(1)}
					cy={seat.y.toFixed(1)}
					r={layout.seatRadius.toFixed(2)}
					fill={seatColor(index)}
					data-seat={order[index] === null ? 'unheld' : String(order[index])}
				></circle>
			{/each}
			{#if panel.threshold !== null}
				<text class="threshold-value" x={layout.centerX} y={layout.centerY - 13} text-anchor="middle" data-threshold-label="true"
					>{panel.threshold}</text
				>
				<text class="threshold-word" x={layout.centerX} y={layout.centerY - 2} text-anchor="middle">to govern</text>
			{/if}
		</svg>
	</div>
	<ul class="legend chamber-legend">
		{#each panel.segments as segment, index (segment.name + String(index))}
			<li>
				<span class="swatch round" style:background={COLORS[index % COLORS.length]}></span>
				<span class="name">{segment.name}</span>
				<b class="count">{segment.value}</b>
			</li>
		{/each}
		{#if rest > 0}
			<li data-unheld="true">
				<span class="swatch round" style:background={UNHELD}></span>
				<span class="name">Unheld</span>
				<b class="count">{rest}</b>
			</li>
		{/if}
	</ul>
{:else}
	<div class="seat-bar" role="img" aria-label={label} data-seats="bar">
		<div class="seat-fill">
			{#each panel.segments as segment, index (segment.name + String(index))}
				{#if segment.value > 0}
					<span class="seg" style:flex={String(segment.value)} style:background={COLORS[index % COLORS.length]}
					></span>
				{/if}
			{/each}
			{#if rest > 0}
				<span class="seg rest" style:flex={String(rest)} data-rest="true"></span>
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
{/if}
{#if panel.note !== null}
	<p class="note">{panel.note}</p>
{/if}

<style>
	.chamber {
		max-width: 560px;
		min-width: 0;
	}

	.chamber svg {
		display: block;
		height: auto;
	}

	.threshold-value {
		fill: var(--tl-text, #ececee);
		font-family: var(--font-mono);
		font-size: 20px;
		font-weight: 600;
	}

	.threshold-word {
		fill: var(--tl-body, #9a9aa2);
		font-family: var(--font-mono);
		font-size: 8.5px;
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
		background: var(--tl-line, #232328);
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
		background: var(--tl-text, #ececee);
	}

	.legend {
		list-style: none;
		margin: 0.55rem 0 0;
		padding: 0;
	}

	.legend li {
		display: flex;
		gap: 0.45rem;
		align-items: baseline;
		margin-top: 0.28rem;
		color: var(--tl-body, #9a9aa2);
		font-size: 0.82rem;
		overflow-wrap: anywhere;
	}

	.chamber-legend li {
		align-items: center;
	}

	.name {
		min-width: 0;
	}

	.count {
		flex: none;
		margin-left: auto;
		white-space: nowrap;
		color: var(--tl-text, #ececee);
		font-family: var(--font-mono);
		font-weight: 600;
	}

	.swatch {
		width: 0.55rem;
		height: 0.55rem;
		border-radius: 2px;
		flex: none;
	}

	.swatch.round {
		border-radius: 50%;
	}

	.note {
		margin: 0.45rem 0 0;
		color: var(--tl-muted, #62626a);
		font-size: 0.78rem;
		overflow-wrap: anywhere;
	}
</style>
