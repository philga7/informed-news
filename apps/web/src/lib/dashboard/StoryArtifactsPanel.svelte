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
	}: {
		/** Newest record first, as the rail sends them. */
		items: (Artifact | ArtifactStub)[];
	} = $props();

	let expanded = $state(false);

	const overflow = $derived(items.length > FIRST_VIEW);
	const shown = $derived(overflow && !expanded ? items.slice(0, FIRST_VIEW) : items);
</script>

{#if items.length > 0}
	<section aria-labelledby="rail-artifacts">
		<div class="head">
			<h4 id="rail-artifacts">ARTIFACTS</h4>
			{#if overflow && !expanded}<span class="count">{FIRST_VIEW} of {items.length}</span>{/if}
		</div>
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
	</section>
{/if}

<style>
	/* Custom properties come from .story-rail. */
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}

	h4,
	.count {
		font-family: var(--font-mono);
		font-variant-caps: all-small-caps;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--tl-muted);
	}

	h4 {
		margin: 0 0 0.55rem;
		overflow-wrap: anywhere;
	}

	.count {
		letter-spacing: 0;
		white-space: nowrap;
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

	/* A phone: the button spans the card. */
	@media (max-width: 39.99rem) {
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
