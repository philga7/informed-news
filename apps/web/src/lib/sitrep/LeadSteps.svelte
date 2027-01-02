<script lang="ts">
	import type { StepsLead } from './types';

	type Props = { lead: StepsLead; picked: string | null; pick: (key: string) => void };
	let { lead, picked, pick }: Props = $props();

	const START = 13;
	const END = 88;
	const ROAD = 46;
	const BESIDE = 80;

	const first = $derived(lead.starts.length ? 40 : START);
	const xs = $derived(lead.steps.map((_, i) => first + ((END - first) * i) / (lead.steps.length - 1)));
	const startYs = $derived(lead.starts.length === 2 ? [18, 68] : [ROAD]);
	const besideX = $derived(xs.at(-2) ?? first);
</script>

<div class="lead">
	<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
		{#each lead.starts as start, i (start.key)}
			<polyline class={{ done: start.state === 'done' }} points="{START},{startYs[i]} {first},{startYs[i]} {first},{ROAD}" />
		{/each}
		{#each lead.steps.slice(1) as step, i (step.key)}
			<polyline class={{ done: step.state === 'done' }} points="{xs[i]},{ROAD} {xs[i + 1]},{ROAD}" />
		{/each}
		{#if lead.beside}<polyline class="beside" points="{besideX},{BESIDE} 98,{BESIDE}" />{/if}
	</svg>
	{#each lead.starts as start, i (start.key)}{@render stop(start, START, startYs[i] ?? ROAD, start.state)}{/each}
	{#each lead.steps as step, i (step.key)}
		{@render stop(step, xs[i] ?? first, ROAD, step.state, i === 0 && lead.starts.length === 2)}
	{/each}
	{#if lead.beside}{@render stop(lead.beside, besideX, BESIDE, 'beside')}{/if}
</div>

{#snippet stop(part: { key: string; name: string; note: string }, x: number, y: number, state: string, joins = false)}
	<button
		class={[state, { joins }]}
		style:left="{x}%"
		style:top="{y}%"
		style:--x="{x}%"
		aria-pressed={picked === part.key}
		onclick={() => pick(part.key)}
	>
		<span class="mark"></span>
		<span class="name">{part.name}</span>
		<span class="note">{part.note}</span>
	</button>
{/snippet}

<style>
	polyline {
		fill: none;
		stroke: var(--text-quiet);
		stroke-width: 3;
		stroke-dasharray: 5 5;
		vector-effect: non-scaling-stroke;
	}
	polyline.done {
		stroke: var(--green);
		stroke-width: 4;
		stroke-dasharray: none;
	}
	polyline.beside {
		stroke: var(--line-strong);
		stroke-width: 2;
	}
	button {
		position: absolute;
		transform: translate(-50%, -22px);
		width: 24%;
		max-width: 190px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text);
		font-family: var(--sans);
		text-align: center;
		cursor: pointer;
	}
	/* Nothing stands next to it, so its words get more room and stay inside the visual. */
	button.beside {
		width: min(46%, 2 * var(--x));
	}
	.mark {
		height: 44px;
		display: grid;
		place-items: center;
	}
	.mark::before {
		content: '';
		width: 22px;
		height: 22px;
		box-sizing: border-box;
		border-radius: 50%;
		border: 3px solid var(--bg);
		background: var(--green);
		outline: 1px solid var(--green);
	}
	.beside .mark::before {
		background: var(--amber);
		outline-color: var(--amber);
	}
	.open .mark::before {
		width: 40px;
		height: 40px;
		border: 2px dashed var(--text);
		background: var(--bg);
		outline: 0;
	}
	.name {
		display: block;
		font-size: clamp(13px, 1.5vw, 19px);
		line-height: 1.3;
		font-weight: 600;
	}
	.note {
		display: block;
		font: 11px/15px var(--mono);
		color: var(--text-soft);
	}
	/* Two starts meet here, so the words move off the line that comes up from below. */
	.joins {
		text-align: left;
	}
	.joins .name,
	.joins .note {
		margin-left: calc(50% + 14px);
		white-space: nowrap;
	}
	button[aria-pressed='true'] .name {
		color: var(--accent);
	}
</style>
