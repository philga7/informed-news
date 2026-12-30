<script lang="ts">
	import { onMount } from 'svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { UNAVAILABLE } from './adminAgentsClient';
	import { AUDIENCE, dayText, readFeeds, readingText, rowsText, stateText, type Feed } from './feeds';

	/**
	 * NEWS-551: every feed on the admin Agents page, problems first. A row opens to its sources'
	 * records: credit, limits, who may see it, the terms and when they were checked.
	 * Below 640px a row is a card with its own labels.
	 */
	/** `settled`: the agents above are drawn, so nothing moves this box down any more. */
	let { settled }: { settled: boolean } = $props();

	let feeds = $state<Feed[] | null>(null);
	let failed = $state(false);
	let box: HTMLElement;

	onMount(() => {
		void readFeeds().then((read) => {
			feeds = read;
			failed = read === null;
		});
	});

	// Home's "See feeds" lands here, once the rows of both tables have their height.
	$effect(() => {
		if (settled && (feeds !== null || failed) && window.location.hash === '#feeds') box?.scrollIntoView?.();
	});
</script>

<section class="feeds" id="feeds" aria-labelledby="feeds-h" bind:this={box}>
	<h2 id="feeds-h">Feeds</h2>
	{#if failed}
		<p class="note">{UNAVAILABLE}</p>
	{:else if feeds === null}
		<LoadingStatus />
	{:else}
		<div class="row head" aria-hidden="true">
			<span>Feed</span><span>State</span><span>Last good reading</span><span>Rows read</span><span>Covers to</span>
		</div>
		{#each feeds as feed (feed.id)}
			<details data-feed={feed.id}>
				<summary class="row">
					<span class="name">{feed.name}</span>
					<span class="state" data-state={feed.state}>{stateText(feed)}</span>
					<span><span class="lbl">Last good reading </span>{readingText(feed.lastGoodAt)}</span>
					<span><span class="lbl">Rows read </span>{rowsText(feed)}</span>
					<span><span class="lbl">Covers to </span>{dayText(feed.coversTo)}</span>
				</summary>
				{#each feed.sources as source (source.name)}
					<dl>
						<dt>Source</dt>
						<dd>{source.name}{#if source.publisher !== source.name}, {source.publisher}{/if}</dd>
						<dt>Credit</dt>
						<dd>{source.credit ?? 'Not known'}</dd>
						{#if source.limits !== null}
							<dt>Limits</dt>
							<dd>{source.limits}</dd>
						{/if}
						<dt>Who may see it</dt>
						<dd class:open={source.audience === 'unsettled'}>{AUDIENCE[source.audience]}</dd>
						<dt>Terms</dt>
						<dd>
							{#if source.termsUrl !== null}<a href={source.termsUrl} target="_blank" rel="noopener noreferrer">Read the terms</a
								>{:else}None found{/if}, checked {dayText(source.checkedOn)}
						</dd>
					</dl>
				{/each}
			</details>
		{/each}
	{/if}
</section>

<style>
	section.feeds {
		min-width: 0;
		margin: 0 0 0.875rem;
		padding: 0.75rem 0 0;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		scroll-margin-top: 1rem;
	}

	h2 {
		margin: 0 0 0.25rem;
		padding: 0 0.875rem;
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.note,
	.feeds > :global([role='status']) {
		margin: 0;
		padding: 0.5rem 0.875rem 0.75rem;
		color: #a1a1aa;
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1.4fr) minmax(0, 1.3fr) minmax(0, 0.9fr);
		gap: 0 0.75rem;
		align-items: baseline;
		padding: 0.625rem 0.875rem;
	}

	.head {
		color: #8b8b93;
	}

	details {
		border-top: 1px solid #1d1d21;
	}

	summary {
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary:hover {
		background: #17171a;
	}

	summary:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: -2px;
	}

	summary > span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.name::before {
		content: '›';
		display: inline-block;
		width: 1em;
		color: #8b8b93;
	}

	details[open] .name::before {
		transform: rotate(90deg) translate(-0.1em, 0.2em);
	}

	.state[data-state='ok'] {
		color: #3fcf8e;
	}

	.state[data-state='failing'],
	.state[data-state='stopped'],
	.state[data-state='unread'],
	.open {
		color: #e5a53d;
	}

	.state[data-state='waiting'] {
		color: #8b8b93;
	}

	/* The headings are drawn once above; each value still says its own to a screen reader. */
	.lbl {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	dl {
		display: grid;
		grid-template-columns: 8rem minmax(0, 1fr);
		gap: 0.25rem 0.75rem;
		margin: 0;
		padding: 0.5rem 0.875rem 0.875rem 1.875rem;
		color: #c4c4ca;
	}

	dt {
		color: #8b8b93;
	}

	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	dd a {
		color: #8fb0ff;
	}

	@media (max-width: 39.99rem) {
		.head {
			display: none;
		}

		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.3rem;
			padding: 0.75rem 0.875rem;
		}

		.lbl {
			position: static;
			width: auto;
			height: auto;
			clip-path: none;
			margin-right: 0.5em;
			color: #8b8b93;
		}

		dl {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.1rem;
			padding-left: 0.875rem;
		}

		dd {
			margin-bottom: 0.4rem;
		}

		dd a {
			display: inline-block;
			padding: 0.5rem 0;
		}
	}
</style>
