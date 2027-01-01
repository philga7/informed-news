<script lang="ts">
	/**
	 * One card of the story rail (NEWS-571): a title and a line saying what is inside, closed
	 * until opened, at every width. It holds one or more panels, each a `section`, with a rule
	 * between them.
	 */
	import type { Snippet } from 'svelte';

	interface Props {
		id: string;
		title: string;
		/** What is inside, in one line. Shown only while the card is closed. */
		hint: string;
		children: Snippet;
	}

	let { id, title, hint, children }: Props = $props();
</script>

<section class="card" aria-labelledby="rail-card-{id}" data-rail-card={id}>
	<details>
		<summary data-tl-control>
			<span class="head">
				<span class="title" role="heading" aria-level="3" id="rail-card-{id}">{title}</span>
				<span class="hint">{hint}</span>
			</span>
		</summary>
		<div class="panels">{@render children()}</div>
	</details>
</section>

<style>
	/* Custom properties come from .story-rail. */
	.card {
		background: var(--tl-card);
		border: 1px solid var(--tl-line);
		border-radius: 8px;
		min-width: 0;
	}

	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: 44px;
		box-sizing: border-box;
		padding: 0.6rem 0.8rem;
		border-radius: 8px;
		list-style: none;
		cursor: pointer;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary::after {
		content: '▾';
		color: var(--tl-body);
		font-size: 0.75rem;
	}

	details[open] > summary::after {
		content: '▴';
	}

	summary:hover .title {
		color: var(--tl-blue);
	}

	summary:focus-visible {
		outline: 2px solid var(--tl-blue);
		outline-offset: 2px;
	}

	.head {
		flex: 1;
		min-width: 0;
	}

	.title,
	.hint {
		display: block;
	}

	.title {
		color: var(--tl-text);
		font-family: var(--font-sans);
		font-size: 0.9rem;
		font-weight: 500;
	}

	.hint {
		margin-top: 0.1rem;
		overflow: hidden;
		color: var(--tl-body);
		font-size: 0.78rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	details[open] .hint {
		display: none;
	}

	.panels {
		padding: 0.2rem 0.8rem 0.85rem;
	}

	.panels > :global(section + section) {
		margin-top: 0.9rem;
		padding-top: 0.8rem;
		border-top: 1px solid var(--tl-line);
	}
</style>
