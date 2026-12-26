<script lang="ts">
	/**
	 * "ARTIFACTS" rail panel (NEWS-515): the primary records behind the story, each with its
	 * type, date, title linked to the record, and issuing body. Five rows first; more open in
	 * place. The rail leaves the panel out when the list is empty.
	 */
	import { artifactTitle, formatChartDay, type Artifact, type ArtifactStub } from './storyRail';

	const FIRST_VIEW = 5;

	let {
		items,
		folded = false,
		onSummaryClick = () => {},
	}: {
		/** Newest record first, as the rail sends them. */
		items: (Artifact | ArtifactStub)[];
		folded?: boolean;
		onSummaryClick?: (event: MouseEvent) => void;
	} = $props();

	let expanded = $state(false);

	const overflow = $derived(items.length > FIRST_VIEW);
	const shown = $derived(overflow && !expanded ? items.slice(0, FIRST_VIEW) : items);
</script>

{#if items.length > 0}
	<section class="card" aria-labelledby="rail-artifacts">
		<details class="fold" open={!folded}>
			<summary class="head" onclick={onSummaryClick}>
				<span class="h3" role="heading" aria-level="3" id="rail-artifacts">ARTIFACTS</span>
				{#if overflow && !expanded}<span class="count">{FIRST_VIEW} of {items.length}</span>{/if}
			</summary>
			<ul class="rows" id="rail-artifacts-rows">
				{#each shown as item (item.id)}
					{#if 'removed' in item}
						<li class="removal">{item.removed.text}</li>
					{:else}
						<li>
							<span class="kind">
								<span>{item.type}</span>
								{#if item.date !== null}<time datetime={item.date}>{formatChartDay(item.date, true)}</time>{/if}
							</span>
							<a class="title" href={item.url} target="_blank" rel="noopener noreferrer"><span>{artifactTitle(item)} <span aria-hidden="true">↗</span></span></a>
							<span class="issuer">{item.issuer}</span>
						</li>
					{/if}
				{/each}
			</ul>
			{#if overflow}
				<button
					type="button"
					class="toggle"
					aria-expanded={expanded}
					aria-controls="rail-artifacts-rows"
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

	.rows {
		list-style: none;
		margin: 0.3rem 0 0;
		padding: 0;
	}

	.rows li {
		padding: 0.5rem 0;
		border-top: 1px solid #1d1d21;
		font-size: 0.82rem;
		color: var(--tl-text);
		overflow-wrap: anywhere;
	}

	.rows li:first-child {
		border-top: none;
	}

	.kind {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0 0.6rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--tl-muted);
	}

	.title {
		color: var(--tl-text);
	}

	a.title:hover {
		color: var(--tl-blue);
	}

	.issuer {
		display: block;
		font-size: 0.76rem;
		color: var(--tl-body);
	}

	.rows li.removal {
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

	/* A phone: the section is a 44px row that folds, the button spans the card. */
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

		a.title {
			display: flex;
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
