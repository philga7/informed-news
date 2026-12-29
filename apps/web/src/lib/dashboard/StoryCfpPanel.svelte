<script lang="ts">
	/**
	 * "CFP about this story" rail panel (NEWS-489). Rows read like the Home CFP
	 * block: time, headline, then a source link with an arrow. Five rows first;
	 * more open in place. The rail leaves the panel out when the list is empty.
	 */
	import { cfpTimeLabel, isHttpUrl } from './cfpFormat';
	import MatchedNote from './MatchedNote.svelte';
	import type { RailCfpItem, RailCfpStub } from './storyRail';

	const FIRST_VIEW = 5;

	let {
		items,
		now = new Date(),
		folded = false,
		onSummaryClick = () => {},
		admin = false,
		onUnlinked = () => {},
	}: {
		/** Newest first, as the rail sends them. */
		items: (RailCfpItem | RailCfpStub)[];
		now?: Date;
		folded?: boolean;
		onSummaryClick?: (event: MouseEvent) => void;
		/** NEWS-534: the operator may unlink an item the site matched. */
		admin?: boolean;
		onUnlinked?: (id: string) => void;
	} = $props();

	let expanded = $state(false);

	const overflow = $derived(items.length > FIRST_VIEW);
	const shown = $derived(overflow && !expanded ? items.slice(0, FIRST_VIEW) : items);

	function stubText(entry: RailCfpItem | RailCfpStub): string | null {
		return 'removed' in entry ? entry.removed.text : null;
	}
</script>

{#if items.length > 0}
	<section class="card" aria-labelledby="rail-cfp">
		<details class="fold" open={!folded}>
			<summary class="head" onclick={onSummaryClick}>
				<span class="h3" role="heading" aria-level="3" id="rail-cfp">CFP ABOUT THIS STORY</span>
				{#if overflow && !expanded}<span class="count">{FIRST_VIEW} of {items.length}</span>{/if}
			</summary>
			<ul class="cfp-rows" id="rail-cfp-rows">
				{#each shown as entry (entry.id)}
					{#if 'removed' in entry}
						<li class="removal">{stubText(entry)}</li>
					{:else}
						<li>
							<span class="time">{cfpTimeLabel(entry.roundupAt, now)}</span>
							<span class="body">
								<span class="title">{entry.title}</span>
								{#if isHttpUrl(entry.url)}
									{#if entry.sourceName}
										<a class="source" href={entry.url} target="_blank" rel="noopener noreferrer">{entry.sourceName}<span aria-hidden="true">↗</span></a>
									{:else}
										<a class="source" href={entry.url} target="_blank" rel="noopener noreferrer" aria-label="Open source">↗</a>
									{/if}
								{:else if entry.sourceName}
									<span class="source">{entry.sourceName}</span>
								{/if}
								{#if entry.matched}
									<MatchedNote kind="cfp_item" id={entry.id} title={entry.title} {admin} onUnlinked={() => onUnlinked(entry.id)} />
								{/if}
							</span>
						</li>
					{/if}
				{/each}
			</ul>
			{#if overflow}
				<button
					type="button"
					class="toggle"
					aria-expanded={expanded}
					aria-controls="rail-cfp-rows"
					onclick={() => (expanded = !expanded)}>
					{expanded ? 'Show fewer' : `Show all ${items.length}`}
				</button>
			{/if}
		</details>
	</section>
{/if}

<style>
	/* The rail's card look; custom properties come from .story-rail. */
	.card {
		background: var(--tl-card);
		border: 1px solid var(--tl-line);
		border-radius: 8px;
		padding: 0.75rem 0.8rem 0.85rem;
		min-width: 0;
	}

	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		list-style: none;
	}

	.head::-webkit-details-marker {
		display: none;
	}

	.h3,
	.count {
		font-family: var(--font-mono);
		font-variant-caps: all-small-caps;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--tl-muted);
	}

	.h3 {
		display: block;
		margin: 0 0 0.55rem;
		overflow-wrap: anywhere;
	}

	.count {
		letter-spacing: 0;
		white-space: nowrap;
	}

	/* Closed on any width (a phone turned to landscape), as the rail's other panels. */
	.fold:not([open]) > .head {
		align-items: center;
		cursor: pointer;
	}

	.fold:not([open]) > .head .h3 {
		margin: 0;
	}

	.fold:not([open]) > .head::after {
		content: '▾';
		color: var(--tl-muted);
		font-size: 0.75rem;
	}

	.cfp-rows {
		list-style: none;
		margin: 0.3rem 0 0;
		padding: 0;
	}

	.cfp-rows li {
		display: grid;
		grid-template-columns: 4rem minmax(0, 1fr);
		gap: 0.6rem;
		padding: 0.5rem 0;
		border-top: 1px solid #1d1d21;
		font-size: 0.82rem;
		color: var(--tl-text);
		overflow-wrap: anywhere;
	}

	.cfp-rows li:first-child {
		border-top: none;
	}

	.time {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--tl-muted);
		padding-top: 0.12rem;
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.source {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--tl-body);
		text-decoration: none;
		align-self: flex-start;
	}

	a.source:hover {
		color: var(--tl-blue);
	}

	.cfp-rows li.removal {
		display: block;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-style: italic;
		color: var(--tl-muted);
	}

	.toggle {
		margin-top: 0.4rem;
		min-height: 36px;
		padding: 0 0.75rem;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		background: transparent;
		color: var(--tl-text);
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	/* A phone: the section is a 44px row that folds, rows narrow, the button spans the card. */
	@media (max-width: 39.99rem) {
		.head {
			align-items: center;
			min-height: 44px;
			cursor: pointer;
		}

		.head .h3 {
			margin: 0;
		}

		.head::after {
			content: '▾';
			color: var(--tl-muted);
			font-size: 0.75rem;
		}

		details[open] > .head::after {
			content: '▴';
		}

		.cfp-rows li {
			grid-template-columns: 3.4rem minmax(0, 1fr);
		}

		a.source {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		.toggle {
			width: 100%;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
