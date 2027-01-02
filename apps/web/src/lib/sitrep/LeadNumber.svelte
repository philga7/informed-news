<script lang="ts">
	import type { NumberLead } from './types';

	type Props = { lead: NumberLead; picked: string | null; pick: (key: string) => void };
	let { lead, picked, pick }: Props = $props();

	const LEFT = 4;
	const ahead = $derived(lead.projected?.value);
	const values = $derived([...lead.levels.flatMap((level) => [level.low, level.high]), ...(ahead === undefined ? [] : [ahead])]);
	const low = $derived(Math.min(...values));
	const span = $derived(Math.max(...values) - low || 1);
	/** From the top, in percent. Room is left above for the number and below for the dates. */
	const y = (value: number) => 22 + (1 - (value - low) / span) * 56;
	const right = $derived(ahead === undefined ? 98 : 80);
	const width = $derived((right - LEFT) / lead.levels.length);
	const last = $derived(lead.levels.at(-1));
	const lines = $derived([...new Set([lead.levels[0]?.low, last?.low])].filter((value) => value !== undefined));
	const shown = (value: number) => `${value}${lead.unit}`;
	const spoken = $derived(
		lead.levels.map((level) => `${level.date ? `${level.date}: ` : 'Before: '}${level.low === level.high ? shown(level.low) : `${shown(level.low)} to ${shown(level.high)}`}`).join('. '),
	);
</script>

<div class="lead">
	<svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="{lead.name}. {spoken}.">
		{#each lines as line (line)}<line class="grid" x1="0" x2="100" y1={y(line)} y2={y(line)} />{/each}
		{#each lead.levels as level, i (i)}
			<rect
				class={{ now: level === last }}
				x={LEFT + i * width}
				y={y(level.high)}
				{width}
				height={Math.max(y(level.low) - y(level.high), 1)}
			/>
		{/each}
		{#if ahead !== undefined && last}<line class="ahead" x1={right} y1={y((last.low + last.high) / 2)} x2="95" y2={y(ahead)} />{/if}
	</svg>
	<div class="value">
		<div class="figure">{lead.value}</div>
		<div class="name">{lead.name}</div>
	</div>
	{#each lines as line (line)}<span class="tick" style:top="{y(line)}%">{shown(line)}</span>{/each}
	{#each lead.levels as level, i (i)}
		{#if level.key}
			{const key = $derived(level.key)}
			<button
				style:left="{LEFT + i * width}%"
				style:top="{y(level.low) + 1}%"
				style:width="{width}%"
				aria-pressed={picked === key}
				onclick={() => pick(key)}
			>
				{level.date}<span>{level.note}</span>
			</button>
		{/if}
	{/each}
	{#if lead.projected}
		<div class="projected" style:top="{y(lead.projected.value) - 2}%"><b>{shown(lead.projected.value)}</b>{lead.projected.note}</div>
	{/if}
</div>

<style>
	rect {
		fill: var(--accent);
		fill-opacity: 0.45;
	}
	rect.now {
		fill-opacity: 1;
	}
	line {
		vector-effect: non-scaling-stroke;
	}
	.grid {
		stroke: var(--line);
	}
	.ahead {
		stroke: var(--accent);
		stroke-width: 2;
		stroke-dasharray: 5 5;
	}
	.value {
		position: absolute;
		left: 0;
		top: 0;
	}
	.figure {
		font-size: clamp(34px, 6vw, 72px);
		line-height: 1.05;
		font-weight: 600;
		letter-spacing: -0.02em;
	}
	.name {
		font-size: 13px;
		line-height: 19px;
		color: var(--text-soft);
	}
	.tick {
		position: absolute;
		right: 0;
		transform: translateY(-100%);
		font: 11px/18px var(--mono);
		color: var(--text-quiet);
	}
	button {
		position: absolute;
		min-height: 44px;
		padding: 6px 0 6px 8px;
		border: 0;
		border-left: 2px solid var(--line-strong);
		background: none;
		color: var(--text);
		font: 11px/15px var(--mono);
		text-align: left;
		cursor: pointer;
	}
	button span {
		display: block;
		color: var(--text-soft);
	}
	button[aria-pressed='true'] {
		border-left-color: var(--accent);
	}
	.projected {
		position: absolute;
		right: 0;
		max-width: 46%;
		transform: translateY(-100%);
		text-align: right;
		font: 11px/15px var(--mono);
		color: var(--text-soft);
	}
	b {
		display: block;
		font: 600 19px/25px var(--sans);
		color: var(--text);
	}
</style>
