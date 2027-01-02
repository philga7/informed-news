<script lang="ts">
	import type { DrawnMap, MapLead } from './types';

	type Props = { lead: MapLead; map: DrawnMap; picked: string | null; pick: (key: string) => void };
	let { lead, map, picked, pick }: Props = $props();

	const at = $derived(new Map(map.places.map((place) => [place.key, place])));
</script>

<div class="map">
	<svg viewBox="0 0 760 430" role="img" aria-label="Map of {lead.places.map((place) => place.name).join(', ')}">
		<path class="land" d={map.land} />
		<path class="focus" d={map.focus} />
	</svg>
	{#each lead.places as place (place.key)}
		{const point = $derived(at.get(place.key))}
		{#if point}
			<button
				class="tone-{place.tone} {place.side}"
				style:left={place.side === 'right' ? `${point.x}%` : null}
				style:right={place.side === 'left' ? `${100 - point.x}%` : null}
				style:top="{point.y}%"
				aria-pressed={picked === place.key}
				onclick={() => pick(place.key)}
			>
				<span class="pin"></span>
				<span class="name">{place.name}{#if place.note}<span class="note">, {place.note}</span>{/if}</span>
			</button>
		{/if}
	{/each}
</div>

<style>
	.map {
		position: relative;
		isolation: isolate;
		width: 100%;
		aspect-ratio: 760 / 430;
		overflow: hidden;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	path {
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
	}
	.land {
		fill: var(--panel-open);
		stroke: var(--line-strong);
		stroke-width: 1;
	}
	.focus {
		fill: var(--line);
		stroke: var(--text-soft);
		stroke-width: 1.4;
	}
	button {
		position: absolute;
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: 11px/16px var(--mono);
		white-space: nowrap;
		cursor: pointer;
		margin: -22px;
	}
	.left {
		flex-direction: row-reverse;
	}
	/* Above every label, so a neighbour's label never takes the tap meant for a pin. */
	.pin {
		position: relative;
		z-index: 1;
		flex: none;
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
	}
	.pin::before {
		content: '';
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--tone);
		border: 3px solid var(--bg);
		outline: 1px solid var(--tone);
	}
	.name {
		margin: 0 -8px;
		background: var(--bg);
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		padding: 2px 6px;
	}
	button[aria-pressed='true'] .name {
		border-color: var(--accent);
	}
	@media (max-width: 640px) {
		.note {
			display: none;
		}
	}
</style>
