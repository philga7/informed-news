<script lang="ts">
	import { entryLabelChip } from '$lib/dashboard/entryLabels';
	import { STATUS_WORD } from '$lib/firstRun/firstRun';
	import { entryWhen } from '$lib/dashboard/StoryTimeline.svelte';
	import { liveUpdatedText, updatedFrom, type FeaturedStory } from './featuredStory';

	/**
	 * The landing page's example story (NEWS-487; Main and PhoneLanding drawings, with the grill's
	 * header: "Example story" and "live · updated 2h ago"). Drawn only once the featured story has
	 * arrived, so it reads the browser's clock and zone freely.
	 */
	let { story }: { story: FeaturedStory } = $props();

	const DOT = '\u00B7';
	const ARROW = '\u2197';

	// Read once when the card draws: a landing page left open keeps its first "updated …" line.
	// From the story's newest entry, not only the two shown (NEWS-495).
	const updated = $derived(liveUpdatedText(updatedFrom(story), Date.now()));

	function sinceDate(iso: string, precision: 'time' | 'day'): string {
		const date = new Date(iso);
		const timeZone = precision === 'day' ? 'UTC' : undefined;
		const year = (d: Date) => d.toLocaleDateString('en-US', { year: 'numeric', timeZone });
		const showYear = year(date) !== year(new Date());
		return date.toLocaleDateString('en-US', {
			month: 'short',
			day: 'numeric',
			timeZone,
			...(showYear ? { year: 'numeric' } : {}),
		});
	}

	const facts = $derived.by(() => {
		const parts: string[] = [];
		if (story.cadence !== null && story.cadence.trim() !== '') parts.push(story.cadence.trim());
		const count = `${story.entryCount} ${story.entryCount === 1 ? 'entry' : 'entries'}`;
		parts.push(
			story.firstEntryAt !== null && story.firstEntryPrecision !== null
				? `${count} since ${sinceDate(story.firstEntryAt, story.firstEntryPrecision)}`
				: count,
		);
		return parts.join(` ${DOT} `);
	});

	function hasLink(url: string | null): url is string {
		return url !== null && /^https?:\/\//i.test(url.trim());
	}
</script>

<section class="card" aria-labelledby="example-story-heading">
	<div class="h2">
		<h2 class="bare" id="example-story-heading">Example story</h2>
		<span class="live">{updated}</span>
	</div>
	<p class="facts">
		<span class="status" data-status={story.status}>{STATUS_WORD[story.status]}</span>
		<span class="dim">{facts}</span>
	</p>
	<p class="title">{story.title}</p>
	{#if story.nowSummary !== null && story.nowSummary.trim() !== ''}
		<p class="now"><span class="now-tag">NOW</span> <span class="now-text">{story.nowSummary}</span></p>
	{/if}
	{#each story.entries as entry, index (index)}
		{@const chip = entryLabelChip(entry.label)}
		{@const when = entryWhen(entry)}
		<article class="row">
			<p class="when">
				<time datetime={entry.precision === 'day' ? entry.occurredAt.slice(0, 10) : entry.occurredAt}>
					<span>{when.date}</span>
					{#if when.clock !== null}
						<span>{when.clock}</span>
					{/if}
				</time>
			</p>
			<div class="entry">
				<p class="chips">
					<a class="chip" data-tone={chip.tone} href="/how-it-works#label-{entry.label}"
						>{chip.text}<span class="info" aria-hidden="true">&#9432;</span></a
					>
				</p>
				<p class="headline">{entry.headline}</p>
				{#if entry.sources.length > 0}
					<p class="sources">
						{#each entry.sources as source, sourceIndex (sourceIndex)}
							{#if hasLink(source.url)}
								<a class="source" href={source.url} rel="noopener noreferrer"
									>{source.outlet}<span aria-hidden="true">{ARROW}</span></a
								>
							{:else}
								<span class="source plain">{source.outlet}</span>
							{/if}
						{/each}
					</p>
				{/if}
			</div>
		</article>
	{/each}
</section>

<style>
	.card {
		flex: 1 1 520px;
		min-width: 0;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 12px 14px;
		box-sizing: border-box;
	}

	p {
		margin: 0;
	}

	.h2 {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 8px;
		margin: 0 0 8px;
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
		font-weight: 500;
	}

	.bare {
		margin: 0;
		font: inherit;
		letter-spacing: inherit;
		color: inherit;
	}

	.live {
		letter-spacing: 0;
		text-transform: none;
	}

	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 8px;
		align-items: center;
		font-family: var(--font-mono);
		font-size: 11px;
		padding-bottom: 6px;
	}

	.dim {
		color: #8b8b93;
		overflow-wrap: anywhere;
	}

	.status {
		font-size: 10px;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: nowrap;
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.status[data-status='developing'] {
		color: #e5a53d;
		border-color: #6b5228;
	}

	.status[data-status='active'] {
		color: #f87171;
		border-color: #6b2e2e;
	}

	.title {
		font-size: 19px;
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}

	.now {
		border: 1px solid #2e2e33;
		border-radius: 8px;
		padding: 10px 12px;
		margin: 10px 0 4px;
		background: #0d0d0f;
		overflow-wrap: anywhere;
	}

	.now-tag {
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8fb3ff;
		letter-spacing: 0.06em;
	}

	.now-text {
		font-size: 14px;
		color: #a6a6ad;
	}

	.row {
		border-top: 1px solid #1d1d21;
		padding: 10px 0;
		display: grid;
		grid-template-columns: 88px minmax(0, 1fr);
		gap: 12px;
	}

	.row:last-child {
		padding-bottom: 0;
	}

	.when {
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8b8b93;
	}

	.when time {
		display: flex;
		flex-direction: column;
	}

	.entry {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.chip {
		font-family: var(--font-mono);
		font-size: 10px;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		box-sizing: border-box;
		max-width: 100%;
		overflow-wrap: anywhere;
		text-decoration: none;
	}

	.chip[data-tone='green'] {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.chip[data-tone='neutral'] {
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.chip[data-tone='amber'] {
		color: #e5a53d;
		border-color: #6b5228;
	}

	.headline {
		font-size: 14px;
		font-weight: 500;
		color: #ededed;
		overflow-wrap: anywhere;
	}

	.sources {
		display: flex;
		flex-wrap: wrap;
		gap: 0 12px;
		font-family: var(--font-mono);
		font-size: 11px;
	}

	.source {
		color: #8fb3ff;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		min-height: 28px;
		overflow-wrap: anywhere;
	}

	.source.plain {
		color: #8b8b93;
	}

	@media (max-width: 39.99rem) {
		.title {
			font-size: 17px;
		}

		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}

		.chip,
		.source {
			min-height: 44px;
		}

		.when time {
			flex-direction: row;
			flex-wrap: wrap;
			gap: 0 6px;
		}
	}
</style>
