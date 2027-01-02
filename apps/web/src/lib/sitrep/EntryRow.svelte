<script lang="ts">
	import Chip from './Chip.svelte';
	import { daySpan, labelTone } from './format';
	import type { Entry } from './types';

	type Props = { entry: Entry; year: string; places: string; open?: boolean };
	let { entry, year, places, open = $bindable(false) }: Props = $props();
</script>

<details id="entry-{entry.id}" bind:open>
	<summary>
		<span class="words">
			<span class="meta">
				<span class="day">{daySpan(entry.day, entry.until, year)}</span>
				<Chip text={entry.label} color={labelTone(entry.label)} />
			</span>
			<span class="headline">{entry.headline}</span>
		</span>
		<span class="sign" aria-hidden="true"></span>
	</summary>
	<div class="body">
		{#if entry.body && entry.body !== entry.headline}<p>{entry.body}</p>{/if}
		<div class="sources">
			{#if places}<span>{places}</span>{/if}
			{#each entry.sources as source, i (i)}
				{#if source.url}<a href={source.url} target="_blank" rel="noreferrer">{source.name}</a>{:else}<span>{source.name}</span>{/if}
			{/each}
			{#if !entry.sources.some((source) => source.url)}<span>No source link for this entry</span>{/if}
		</div>
	</div>
</details>

<style>
	details + :global(details) {
		border-top: 1px solid var(--line);
	}
	details[open] {
		background: var(--panel-open);
	}
	summary {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		min-height: 52px;
		box-sizing: border-box;
		padding: 14px 16px;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:focus-visible {
		outline-offset: -2px;
	}
	.words {
		flex: 1 1 0;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
	}
	.meta {
		flex: 0 0 200px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		align-content: flex-start;
		gap: 2px 10px;
		font: 12px/22px var(--mono);
		color: var(--text-quiet);
	}
	.day {
		min-width: 46px;
	}
	.headline {
		flex: 1 1 260px;
		min-width: 0;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.sign {
		flex: none;
		width: 20px;
		text-align: center;
		font-family: var(--mono);
		color: var(--accent);
	}
	.sign::before {
		content: '+';
	}
	details[open] .sign::before {
		content: '−';
	}
	.body {
		padding: 0 16px 10px;
	}
	p {
		margin: 0;
		max-width: 70ch;
		color: var(--text-soft);
		overflow-wrap: anywhere;
	}
	.sources {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 20px;
		font: 12px/18px var(--mono);
		color: var(--text-quiet);
	}
	.sources > * {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
