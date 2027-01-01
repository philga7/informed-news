<script lang="ts">
	/**
	 * A hub's branches (NEWS-550): a box under the NOW box, on every width, so it does not
	 * depend on the rail having anything else to show. Closed until opened (NEWS-571), then five
	 * rows first; the rest open in place.
	 */
	import { listedBranches, type BranchStatus, type RailBranch } from './storyRail';

	const FIRST_VIEW = 5;

	interface Props {
		branches: RailBranch[];
		/** The page's own status word and date, so a branch reads as its own page does. */
		statusWord: (status: BranchStatus) => string;
		monthDay: (iso: string) => string;
	}

	let { branches, statusWord, monthDay }: Props = $props();

	let expanded = $state(false);

	const listed = $derived(listedBranches(branches));
	const overflow = $derived(listed.length > FIRST_VIEW);
	const shown = $derived(expanded ? listed : listed.slice(0, FIRST_VIEW));
</script>

{#if listed.length > 0}
	<section class="branches" aria-labelledby="story-branches">
		<details>
			<summary data-tl-control>
				<h3><span id="story-branches">Branches</span> <span class="count">· {listed.length}</span></h3>
			</summary>
			<ul id="story-branches-rows">
				{#each shown as branch (branch.id)}
					<li>
						<span class="status-cell">
							{#if branch.status !== undefined}<span class="status" data-status={branch.status}>{statusWord(branch.status)}</span>{/if}
						</span>
						<a href="/shell/story/{encodeURIComponent(branch.id)}">{branch.title}</a>
						{#if branch.updatedAt !== undefined}
							<time datetime={branch.updatedAt}>updated {monthDay(branch.updatedAt)}</time>
						{/if}
					</li>
				{/each}
			</ul>
			{#if overflow}
				<button type="button" data-tl-control aria-expanded={expanded} aria-controls="story-branches-rows" onclick={() => (expanded = !expanded)}>
					{expanded ? 'Show fewer' : `Show all ${listed.length}`}
				</button>
			{/if}
		</details>
	</section>
{/if}

<style>
	.branches {
		margin: 0.7rem 0 0;
		padding: 0 0.95rem;
		background: #111114;
		border: 1px solid #232328;
		border-radius: 8px;
	}

	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: 44px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		color: #ececee;
		list-style: none;
		cursor: pointer;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary::after {
		content: '▾';
		color: #8b8b93;
	}

	details[open] > summary::after {
		content: '▴';
	}

	summary:hover h3 {
		color: #8fb0ff;
	}

	summary:focus-visible {
		outline: 2px solid #8fb0ff;
		outline-offset: 2px;
	}

	.count {
		color: #8b8b93;
	}

	h3 {
		margin: 0;
		font: inherit;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 0.35rem;
	}

	li {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) auto;
		column-gap: 0.75rem;
		align-items: baseline;
		padding: 0.55rem 0;
		border-top: 1px solid #1d1d21;
	}

	li:first-child {
		border-top: 0;
	}

	a {
		grid-column: 2;
		font-family: var(--font-sans);
		font-weight: 500;
		color: #ececee;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	a:hover,
	a:focus-visible {
		color: #8fb0ff;
		text-decoration: underline;
	}

	/* The page header's status box and colours. */
	.status {
		display: inline-block;
		padding: 0.1rem 0.45rem;
		border: 1px solid #3f3f46;
		border-radius: 4px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.status[data-status='developing'] {
		border-color: #8a6524;
		color: #e5a53d;
	}

	.status[data-status='active'] {
		border-color: #8f3a3a;
		color: #f87171;
	}

	time {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		white-space: nowrap;
		color: #8b8b93;
	}

	button {
		min-height: 36px;
		margin: 0.25rem 0 0.6rem;
		padding: 0 0.75rem;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		background: transparent;
		color: #ececee;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	/* A phone: status and date on one line, the title under them as a 44px target. */
	@media (max-width: 39.99rem) {
		li {
			grid-template-columns: minmax(0, 1fr) auto;
			padding: 0.6rem 0 0.2rem;
		}

		.status-cell {
			grid-area: 1 / 1;
		}

		time {
			grid-area: 1 / 2;
		}

		a {
			grid-area: 2 / 1 / auto / span 2;
			display: flex;
			align-items: center;
			min-height: 44px;
			padding: 0.4rem 0;
			box-sizing: border-box;
		}

		button {
			width: 100%;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
