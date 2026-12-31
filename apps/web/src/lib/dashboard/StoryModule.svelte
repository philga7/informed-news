<script lang="ts">
	/**
	 * One story module's body (NEWS-456, drawings SDPHub, SDPElection and PhoneSDP): fronts,
	 * claims, figures, actors, watch or earthquakes. At most five rows, then "All N ›". The card and its
	 * heading belong to the caller: the rail folds it on a phone, the lead sits above the timeline.
	 */
	import EntryLabelChip from './EntryLabelChip.svelte';
	import StoryQuakes from './StoryQuakes.svelte';
	import type { ChipKey } from './storyFilters';
	import {
		MODULE_ROWS_SHOWN,
		figureStale,
		formatModuleDate,
		type RailBranch,
		type RailModule,
	} from './storyRail';

	interface Props {
		module: RailModule;
		storyId: string;
		branches?: RailBranch[];
		now?: Date;
		/** The timeline chip a front picks, or null when it matches no tag. */
		chipFor?: (front: string) => ChipKey | null;
		/** A front was tapped: filter the timeline to its chip. */
		onPick?: (key: ChipKey) => void;
	}

	let { module, storyId, branches = [], now = new Date(), chipFor = () => null, onPick }: Props = $props();

	let showAll = $state(false);

	const total = $derived(module.kind === 'watch' ? module.items.length : module.kind === 'quakes' ? 0 : module.rows.length);
	const shown = $derived(showAll ? total : Math.min(total, MODULE_ROWS_SHOWN));

	function branchOf(id: string | undefined): RailBranch | null {
		if (id === undefined) return null;
		return branches.find((branch) => branch.id === id) ?? null;
	}

	function entryHref(entryId: string): string {
		return `/shell/story/${encodeURIComponent(storyId)}?entry=${encodeURIComponent(entryId)}`;
	}
</script>

<div class="module" data-module={module.kind}>
	{#if module.kind === 'fronts'}
		<ul class="rows fronts">
			{#each module.rows.slice(0, shown) as row, index (index)}
				{@const branch = branchOf(row.branchId)}
				{@const key = branch === null ? chipFor(row.front) : null}
				<li class="front" data-front={row.front}>
					{#if key !== null && onPick !== undefined}
						<button
							type="button"
							class="front-pick"
							data-tl-control
							aria-label="{row.front}: {row.summary}. Show its entries"
							onclick={() => onPick?.(key)}
						>
							<span class="front-name">{row.front}</span>
							<span class="front-body"><span class="summary">{row.summary}</span></span>
						</button>
					{:else}
						<span class="front-name">{row.front}</span>
						<span class="front-body">
							<span class="summary">{branch?.nowSummary ?? row.summary}</span>
							{#if branch !== null}
								<span class="sub">from branch: {row.label ?? branch.title}</span>
							{/if}
						</span>
						{#if branch !== null}
							<a class="branch-link" href="/shell/story/{encodeURIComponent(branch.id)}">Branch ›</a>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{:else if module.kind === 'claims'}
		<ul class="rows">
			{#each module.rows.slice(0, shown) as row, index (index)}
				<li class="claim">
					<EntryLabelChip label={row.label} />
					<span class="claim-text">{row.claim}</span>
					<span class="sub">
						{row.who} · {formatModuleDate(row.date, now)}{#if row.entryId !== undefined}{' · '}<a href={entryHref(row.entryId)}>entry ›</a>{/if}
					</span>
				</li>
			{/each}
		</ul>
	{:else if module.kind === 'figures'}
		<table class="figures">
			<tbody>
				{#each module.rows.slice(0, shown) as row, index (index)}
					{@const stale = figureStale(row.asOf, now, row.staleAfterDays)}
					<tr>
						<th scope="row">{row.row}</th>
						<td class="value">{row.value}</td>
						<td class="source">
							{#if row.url !== undefined}<a href={row.url} target="_blank" rel="noopener noreferrer"><span>{row.source} <span aria-hidden="true">↗</span></span></a>{:else}{row.source}{/if} · {formatModuleDate(row.asOf, now)}{#if stale}{' '}<span class="stale" data-stale="true">stale</span>{/if}
						</td>
					</tr>
					{#if row.note !== undefined}
						<tr class="note"><td colspan="3">{row.note}</td></tr>
					{/if}
				{/each}
			</tbody>
		</table>
	{:else if module.kind === 'actors'}
		<ul class="rows actors">
			{#each module.rows.slice(0, shown) as row, index (index)}
				<li><b>{row.group}</b> <span class="names">{row.names.join(', ')}</span></li>
			{/each}
		</ul>
	{:else if module.kind === 'watch'}
		<ol class="watch">
			{#each module.items.slice(0, shown) as item, index (index)}
				<li>{item}</li>
			{/each}
		</ol>
	{:else if module.kind === 'quakes'}
		<StoryQuakes {module} {now} />
	{/if}
	{#if total > MODULE_ROWS_SHOWN}
		<button type="button" class="all" data-tl-control aria-expanded={showAll ? 'true' : 'false'} onclick={() => (showAll = !showAll)}>
			{showAll ? 'Fewer' : `All ${total} ›`}
		</button>
	{/if}
</div>

<style>
	.module {
		min-width: 0;
		color: var(--tl-body, #9a9aa2);
		font-size: 0.85rem;
	}

	.rows,
	.watch {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.watch {
		list-style: decimal;
		padding-left: 1.2rem;
	}

	.watch li {
		margin-top: 0.2rem;
		overflow-wrap: anywhere;
	}

	.rows > li {
		border-top: 1px solid #1d1d21;
		padding: 0.5rem 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.rows > li:first-child {
		border-top: 0;
		padding-top: 0;
	}

	.front {
		display: grid;
		grid-template-columns: minmax(4.5rem, 7rem) minmax(0, 1fr) auto;
		gap: 0.6rem;
		align-items: start;
	}

	.front-pick {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: minmax(4.5rem, 7rem) minmax(0, 1fr);
		gap: 0.6rem;
		align-items: start;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.front-pick:hover .summary,
	.front-pick:focus-visible .summary {
		color: var(--tl-blue, #8fb0ff);
	}

	.front-name {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: var(--tl-body, #9a9aa2);
		overflow-wrap: anywhere;
	}

	.front-body {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.summary,
	.claim-text {
		color: var(--tl-text, #ececee);
		overflow-wrap: anywhere;
	}

	.sub {
		color: var(--tl-muted, #62626a);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		overflow-wrap: anywhere;
	}

	.sub a,
	.figures .source a,
	.branch-link,
	.all {
		color: var(--tl-blue, #8fb0ff);
	}

	.branch-link {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		white-space: nowrap;
	}

	.claim {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		align-items: flex-start;
	}

	.figures {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		table-layout: fixed;
	}

	.figures tr + tr:not(.note) {
		border-top: 1px solid #1d1d21;
	}

	.figures th,
	.figures td {
		padding: 0.25rem 0;
		vertical-align: top;
		overflow-wrap: anywhere;
	}

	.figures th {
		text-align: left;
		font-weight: 400;
		color: var(--tl-text, #ececee);
	}

	.figures .value {
		text-align: right;
		color: var(--tl-text, #ececee);
		padding: 0.25rem 0.5rem;
	}

	.figures .note td {
		padding-top: 0;
		color: var(--tl-body, #9a9aa2);
	}

	.figures .source {
		text-align: right;
		color: var(--tl-muted, #62626a);
	}

	.stale {
		color: #e5a53d;
		border: 1px dashed #6b5228;
		border-radius: 4px;
		padding: 0 0.25rem;
	}

	.actors b {
		color: var(--tl-text, #ececee);
		font-weight: 600;
	}

	.all {
		margin-top: 0.4rem;
		padding: 0;
		border: 0;
		background: transparent;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		cursor: pointer;
	}

	/* NEWS-344: 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		.front {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.front > .front-name {
			grid-column: 1 / -1;
		}

		.front-pick {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.15rem;
			min-height: 44px;
		}

		.branch-link,
		.all,
		.sub a,
		.figures .source a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
