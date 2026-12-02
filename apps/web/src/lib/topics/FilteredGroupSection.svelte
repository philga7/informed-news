<script lang="ts">
	import {
		FILTERED_DUPLICATE_PREFIX,
		FILTERED_GROUP_PREVIEW,
		FILTERED_NON_FINAL_NOTE,
		FILTERED_SHOW_FEWER,
		blocklistReasonLine,
		duplicateOfTitle,
		groupHeading,
		itemTitle,
		mutedByLine,
		showAllLabel,
		type FilteredGroup,
	} from './filteredOut';
	import { formatTimeAgoShort } from '$lib/brief/assemble';

	interface Props {
		group: FilteredGroup;
		now: Date;
	}

	let { group, now }: Props = $props();

	let expanded = $state(false);

	const headingId = $derived(`filtered-${group.group}`);
	const hasMore = $derived(group.items.length > FILTERED_GROUP_PREVIEW);
	const visible = $derived(
		expanded || !hasMore ? group.items : group.items.slice(0, FILTERED_GROUP_PREVIEW),
	);

</script>

<section aria-labelledby={headingId} data-testid="filtered-group">
	<h2 id={headingId}>{groupHeading(group.label, group.items.length)}</h2>
	<ul>
		{#each visible as item (item.articleId)}
			{@const published = item.publishedAt ? formatTimeAgoShort(item.publishedAt, now) : null}
			{@const muted = mutedByLine(item)}
			{@const blocklistReason = blocklistReasonLine(item)}
			<li data-testid="filtered-item">
				<p class="title">
					{#if item.url}
						<a href={item.url} target="_blank" rel="noopener noreferrer">{itemTitle(item)}</a>
					{:else}
						{itemTitle(item)}
					{/if}
				</p>
				<p class="meta">
					{#if item.publisherDomain}<span>{item.publisherDomain}</span>{/if}
					{#if published}<span>{published}</span>{/if}
					{#if item.topics.length > 0}
						<span>{item.topics.map((t) => t.name).join(', ')}</span>
					{/if}
				</p>
				{#if muted}
					<p class="line">{muted}</p>
				{/if}
				{#if blocklistReason}
					<p class="line" data-testid="filtered-blocklist-reason">{blocklistReason}</p>
				{/if}
				{#if item.duplicateOf}
					<p class="line">
						{FILTERED_DUPLICATE_PREFIX}
						{#if item.duplicateOf.url}
							<a href={item.duplicateOf.url} target="_blank" rel="noopener noreferrer">
								{duplicateOfTitle(item.duplicateOf)}
							</a>
						{:else}
							{duplicateOfTitle(item.duplicateOf)}
						{/if}
					</p>
				{/if}
				{#if !item.final}
					<p class="line">{FILTERED_NON_FINAL_NOTE}</p>
				{/if}
			</li>
		{/each}
	</ul>
	{#if hasMore}
		<button type="button" class="pill" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
			{expanded ? FILTERED_SHOW_FEWER : showAllLabel(group.items.length)}
		</button>
	{/if}
</section>

<style>
	section {
		padding: 1.1rem 0 0.2rem;
		border-top: 1px solid #2c3038;
		margin-top: 1.25rem;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}

	ul {
		list-style: none;
		margin: 0 0 0.75rem;
		padding: 0;
	}

	li {
		border-top: 1px solid #2c3038;
		padding: 0.5rem 0;
		font-size: 0.875rem;
	}

	li:first-child {
		border-top: 0;
	}

	p {
		margin: 0.2rem 0 0;
		overflow-wrap: anywhere;
	}

	.title {
		margin-top: 0;
		font-weight: 500;
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.6rem;
		color: #9c978c;
		font-size: 0.8rem;
	}

	.line {
		color: #b7b2a6;
	}

	a {
		color: #c8c3b8;
	}
</style>
