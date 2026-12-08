<script lang="ts">
	import {
		capMyTopics,
		FILTERED_HREF,
		hiddenLabel,
		orderMyTopics,
		topicHref,
		TOPICS_EDIT_HREF,
		TOPICS_HREF,
		whyShown,
		type MyTopicsData,
		type TopicState,
	} from './myTopics';

	/**
	 * The My topics box (NEWS-312): the Round 2 mockup's box on the dashboard, and
	 * the side column on All topics and topic pages. Each topic links to its page,
	 * with shown and filtered-out counts and a "why shown" disclosure, closed by
	 * default. Followed topics come first. Hidden topics sit behind one line with
	 * Show, each with Unhide.
	 */
	let {
		data,
		variant = 'box',
		currentTopicId = null,
		signInHref = null,
		now = new Date(),
		onState,
	}: {
		data: MyTopicsData;
		variant?: 'box' | 'side';
		currentTopicId?: string | null;
		/** Signed out: a sign-in link that returns to this page. */
		signInHref?: string | null;
		now?: Date;
		onState?: (topicId: string, state: TopicState | null) => void;
	} = $props();

	let showHidden = $state(false);
	const ordered = $derived(orderMyTopics(data.summaries, data.states));
	// The dashboard box shows four rows (followed first); the side column lists them all.
	const capped = $derived(
		variant === 'box' ? capMyTopics(ordered.visible) : { shown: ordered.visible, omitted: 0 },
	);
</script>

{#snippet counts(topic: { shown: number; filteredOut: number })}
	<p class="counts"><span class="shown-n" class:strong={topic.shown > 0}>{topic.shown}</span> shown · {topic.filteredOut} filtered out</p>
{/snippet}

<section class="my-topics" class:side={variant === 'side'} class:panel={variant === 'box'} aria-labelledby="my-topics-heading" data-testid="my-topics">
	<div class="head">
		<h2 id="my-topics-heading">
			{#if variant === 'box'}<a href={TOPICS_HREF}>My topics</a>{:else}My topics{/if}
		</h2>
		{#if data.signedIn}
			<a class="small" href={TOPICS_EDIT_HREF}>Edit topics</a>
		{/if}
	</div>

	{#if ordered.visible.length === 0 && ordered.hidden.length === 0}
		<p class="empty">No topics yet.</p>
	{:else if ordered.visible.length > 0}
		<ul class="list">
			{#each capped.shown as topic (topic.topicId)}
				<li class="row" class:current={topic.topicId === currentTopicId} class:quiet={topic.shown === 0}>
					<div class="line">
						<a
							class="name"
							href={topicHref(topic.topicId)}
							aria-current={topic.topicId === currentTopicId ? 'page' : undefined}>{topic.name}</a
						>
						{#if data.states.get(topic.topicId) === 'follow'}<span class="tag">Following</span>{/if}
						{#if variant === 'box'}{@render counts(topic)}{/if}
					</div>
					{#if variant === 'side'}{@render counts(topic)}{/if}
					<details>
						<summary aria-label={`why ${topic.name} is shown`}>why shown</summary>
						<p>{whyShown(topic, now)}</p>
					</details>
				</li>
			{/each}
		</ul>
	{/if}

	{#if capped.omitted > 0}
		<p class="foot"><a href={TOPICS_HREF}>All topics ({capped.omitted} more)</a></p>
	{/if}

	{#if data.canFollow && ordered.hidden.length > 0}
		<p class="hidden-line">
			{hiddenLabel(ordered.hidden.length)} ·
			<button type="button" class="link" aria-expanded={showHidden} onclick={() => (showHidden = !showHidden)}
				>{showHidden ? 'Close' : 'Show'}</button
			>
		</p>
		{#if showHidden}
			<ul class="list hidden-list" aria-label="Hidden topics">
				{#each ordered.hidden as topic (topic.topicId)}
					<li class="row">
						<div class="line">
							<a class="name" href={topicHref(topic.topicId)}>{topic.name}</a>
							<button
								type="button"
								class="link"
								aria-label={`Unhide ${topic.name}`}
								onclick={() => onState?.(topic.topicId, null)}>Unhide</button
							>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}

	{#if variant === 'side' && data.signedIn}
		<p class="foot"><a href={FILTERED_HREF}>Filtered-out stories</a></p>
	{/if}
	{#if !data.signedIn && signInHref}
		<p class="foot"><a href={signInHref}>Sign in</a> to follow or hide topics.</p>
	{/if}
</section>

<style>
	.my-topics {
		color: #ededed;
		font-family: var(--font-sans);
	}

	/* Raised above the shell frame's own section rule. */
	section.my-topics.side {
		box-sizing: border-box;
		padding: 1rem 1.1rem 1.1rem;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}

	/* The dashboard box (NEWS-350): a rounded tinted card, no row dividers. */
	section.my-topics.panel {
		box-sizing: border-box;
		padding: 1rem 1.1rem 1.1rem;
		background: #17171b;
		border: 1px solid #232328;
		border-radius: 12px;
	}

	.panel .row,
	.panel .row:first-child {
		border-top: 0;
		padding: 0.5rem 0;
	}

	.panel .line {
		flex-wrap: nowrap;
		align-items: baseline;
	}

	.panel .name {
		flex: 1 1 auto;
		min-width: 0;
	}

	.panel .counts {
		margin: 0 0 0 auto;
		text-align: right;
		white-space: nowrap;
		font-size: 0.75rem;
		color: #9a9aa2;
	}

	.shown-n.strong {
		color: #f5f5f7;
		font-weight: 600;
	}

	.row.quiet .name,
	.row.quiet .counts {
		opacity: 0.55;
	}

	.panel details {
		margin-top: 0.2rem;
	}

	.panel details[open] p {
		background: #111114;
		border-radius: 8px;
		padding: 0.5rem 0.65rem;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1rem;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	h2 a {
		color: inherit;
		text-decoration: none;
	}

	h2 a:hover {
		color: #ededed;
	}

	.small,
	.foot a {
		font-size: 0.8rem;
		color: #8fb3ff;
		text-decoration: none;
	}

	.list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		padding: 0.55rem 0;
		border-top: 1px solid #242428;
	}

	.row:first-child {
		border-top: 0;
		padding-top: 0;
	}

	.row.current .name {
		color: #8fb3ff;
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.2rem 0.6rem;
	}

	.name {
		color: #ededed;
		font-weight: 600;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	.name:hover {
		text-decoration: underline;
	}

	.tag {
		font-family: var(--font-mono);
		font-size: 0.66rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #3fcf8e;
	}

	.counts {
		margin: 0.15rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	details {
		margin-top: 0.25rem;
		font-size: 0.8rem;
		color: #8b8b93;
	}

	summary {
		cursor: pointer;
		color: #8fb3ff;
		font-size: 0.75rem;
		width: fit-content;
	}

	details p {
		margin: 0.25rem 0 0;
		overflow-wrap: anywhere;
	}

	.hidden-line,
	.foot,
	.empty {
		margin: 0.7rem 0 0;
		font-size: 0.8rem;
		color: #8b8b93;
	}

	.link {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		font-size: 0.8rem;
		color: #8fb3ff;
		cursor: pointer;
	}

	.hidden-list {
		margin-top: 0.5rem;
	}

	/* NEWS-344: standalone links are 44px targets on a phone. */
	@media (max-width: 39.99rem) {
		a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
