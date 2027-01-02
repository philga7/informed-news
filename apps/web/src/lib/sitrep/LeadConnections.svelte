<script lang="ts">
	import type { ConnectionsLead } from './types';

	type Props = { lead: ConnectionsLead; picked: string | null; pick: (key: string) => void };
	let { lead, picked, pick }: Props = $props();

	/** Where each connection sits, in percent, by how many there are. */
	const SLOTS: Record<number, [number, number][]> = {
		2: [[17, 50], [83, 50]],
		3: [[17, 24], [83, 24], [50, 88]],
		4: [[17, 22], [83, 22], [83, 78], [17, 78]],
		5: [[17, 24], [50, 11], [83, 24], [80, 80], [20, 80]],
		6: [[17, 24], [50, 11], [83, 24], [83, 71], [50, 89], [17, 78]],
	};
	const at = $derived(new Map(lead.nodes.map((node, i) => [node.key, SLOTS[lead.nodes.length]?.[i] ?? [50, 50]] as const)));
	const place = (key?: string) => (key ? at.get(key) : undefined) ?? [50, 50];
</script>

<div class="lead">
	<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
		{#each lead.links as link, i (i)}
			{const [x1, y1] = $derived(place(link.from))}
			{const [x2, y2] = $derived(place(link.to))}
			<line class={['tone-' + link.tone, { ended: link.ended }]} {x1} {y1} {x2} {y2} />
		{/each}
	</svg>
	<div class="node center">
		<span class="name">{lead.center.name}</span>
		<span class="note">{lead.center.note}</span>
	</div>
	{#each lead.nodes as node (node.key)}
		{const [x, y] = $derived(place(node.key))}
		<button
			class="node tone-{node.tone}"
			style:left="{x}%"
			style:top="{y}%"
			aria-pressed={picked === node.key}
			onclick={() => pick(node.key)}
		>
			<span class="name"><span class="dot"></span>{node.name}</span>
			<span class="note">{node.note}</span>
		</button>
	{/each}
</div>

<style>
	line {
		stroke: var(--tone);
		stroke-width: 2;
		vector-effect: non-scaling-stroke;
	}
	.ended {
		stroke-dasharray: 5 5;
	}
	.node {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: 31%;
		max-width: 210px;
		min-height: 44px;
		box-sizing: border-box;
		padding: 8px 10px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: var(--panel);
		color: var(--text);
		font-family: var(--sans);
		text-align: left;
		overflow-wrap: break-word;
	}
	button {
		cursor: pointer;
	}
	button[aria-pressed='true'] {
		border-color: var(--accent);
	}
	.center {
		border-color: var(--text-soft);
	}
	.name {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		line-height: 18px;
		font-weight: 600;
	}
	.center .name {
		font-size: 19px;
		line-height: 25px;
	}
	.dot {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--tone);
	}
	.note {
		display: block;
		margin-top: 2px;
		font: 11px/15px var(--mono);
		color: var(--text-soft);
	}
	@media (max-width: 640px) {
		.node {
			padding: 6px 7px;
		}
	}
</style>
