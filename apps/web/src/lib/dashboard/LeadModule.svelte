<script lang="ts">
	/**
	 * The story's lead panel, above the timeline (NEWS-456): the one panel the agent marked
	 * lead, seats or a module. It never folds. A story with no lead draws nothing here.
	 */
	import { onMount } from 'svelte';
	import SeatsChart from './SeatsChart.svelte';
	import StoryModule from './StoryModule.svelte';
	import { CHAMBER_MIN_WIDTH_PX } from './seatsChamber';
	import type { ChipKey } from './storyFilters';
	import type { LeadPanel, RailBranch } from './storyRail';

	interface Props {
		lead: LeadPanel;
		storyId: string;
		branches?: RailBranch[];
		now?: Date;
		chipFor?: (front: string) => ChipKey | null;
		onPick?: (key: ChipKey) => void;
	}

	let { lead, storyId, branches = [], now = new Date(), chipFor, onPick }: Props = $props();

	/** As in the rail: decided once, when the page opens. */
	// Starts true, so only a phone under 360px swaps (chamber to bar) after the page opens.
	let wide = $state(true);
	onMount(() => {
		wide =
			typeof window.matchMedia === 'function' && window.matchMedia(`(min-width: ${CHAMBER_MIN_WIDTH_PX}px)`).matches;
	});

	const title = $derived(lead.kind === 'seats' ? lead.panel.title : lead.module.title);
</script>

<section class="lead" aria-labelledby="lead-module-heading" data-lead={lead.kind === 'seats' ? 'seats' : lead.module.kind}>
	<h3 class="heading" id="lead-module-heading">{title}</h3>
	{#if lead.kind === 'seats'}
		<SeatsChart panel={lead.panel} {wide} />
	{:else}
		<StoryModule module={lead.module} {storyId} {branches} {now} {chipFor} {onPick} />
	{/if}
</section>

<style>
	.lead {
		--tl-card: #111114;
		--tl-line: #232328;
		--tl-text: #ececee;
		--tl-body: #9a9aa2;
		--tl-muted: #62626a;
		--tl-blue: #8fb0ff;
		margin: 0 0 1rem;
		background: var(--tl-card);
		border: 1px solid var(--tl-line);
		border-radius: 8px;
		padding: 0.75rem 0.8rem 0.85rem;
		min-width: 0;
	}

	.heading {
		margin: 0 0 0.55rem;
		color: var(--tl-muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		font-variant-caps: all-small-caps;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		overflow-wrap: anywhere;
	}
</style>
