<script lang="ts">
	import {
		BRIEF_ADDED_BY_YOU_LABEL,
		articleLinks,
		isManualSeedStory,
		isTopicBriefStory,
		outletBadge,
	} from './assemble';
	import type { BriefStory } from './briefClient';
	import { blurredStoryAccessibleName } from './keyboard';
	import LessLikeThis from './LessLikeThis.svelte';
	import SeedRemove from './SeedRemove.svelte';

	interface Props {
		story: BriefStory;
		storyIndex: number;
		expanded: boolean;
		blurred: boolean;
		blurKeywords: string[];
		selected: boolean;
		linked: boolean;
		shared: boolean;
		read: boolean;
		/** False when signed out: no Mark as read (NEWS-221). */
		canMarkRead?: boolean;
		onToggle: () => void;
		onReveal: () => void;
		onReadToggle: () => void;
		onRemoved: () => void;
		/** The reader followed the link to the original. */
		onFollowed?: () => void;
		/** NEWS-445: Less like this and Remove change the shared Brief, so only the admin gets them. */
		admin?: boolean;
	}

	let {
		story,
		storyIndex,
		expanded,
		blurred,
		blurKeywords,
		selected,
		linked,
		shared,
		read,
		canMarkRead = true,
		onToggle,
		onReveal,
		onReadToggle,
		onRemoved,
		onFollowed,
		admin = false,
	}: Props = $props();

	const label = $derived(story.informed_topic_name?.trim() || story.category || '');
	const badge = $derived(outletBadge(story.informed_outlet_count));
	const articleId = $derived(
		isTopicBriefStory(story) ? (story.informed_article_id ?? null) : null,
	);
	const sources = $derived(articleLinks(story));
	const manual = $derived(isManualSeedStory(story));
	/** Opening a card shows the admin's actions; a card with none has nothing to open. */
	const hasActions = $derived(articleId !== null && admin);
	const showContent = $derived(expanded || shared);
	const domId = $derived(
		typeof story.cluster_number === 'number' ? `story-${story.cluster_number}` : undefined,
	);

	function onBlurredKey(event: KeyboardEvent): void {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		onReveal();
	}
</script>

{#snippet body()}
	<div class="category-label">
		{label}
		{#if read && !shared && !blurred}<span class="read-badge">Read</span>{/if}
	</div>
	<div class="title-row">
		{#if shared || blurred || !hasActions}
			<div class="title-text">{story.title}</div>
		{:else}
			<button type="button" class="title-button" aria-expanded={expanded ? 'true' : 'false'} onclick={onToggle}>
				{story.title}
			</button>
		{/if}
		{#if !shared && !blurred && canMarkRead}
			<button
				type="button"
				class="read-button"
				aria-label={read ? 'Mark as unread' : 'Mark as read'}
				onclick={onReadToggle}
			>
				{read ? 'Mark as unread' : 'Mark as read'}
			</button>
		{/if}
	</div>
	{#if badge || manual}
		<p class="meta">
			{#if manual}<span>{BRIEF_ADDED_BY_YOU_LABEL}</span>{/if}
			{#if badge}<span>{badge}</span>{/if}
		</p>
	{/if}
	{#if sources.length > 0}
		<ul class="article-links">
			{#each sources as source (source.href)}
				<li><a href={source.href} onclick={onFollowed}>{source.label}</a></li>
			{/each}
		</ul>
	{/if}
	<!-- NEWS-445: these are the admin's. -->
	{#if showContent && !blurred && articleId && admin}
		<div role="region" aria-label="Story actions">
			{#if manual}
				<SeedRemove {articleId} {onRemoved} />
			{/if}
			<LessLikeThis
				story={{ title: story.title, informed_publisher_domain: story.informed_publisher_domain }}
				{articleId}
			/>
		</div>
	{/if}
{/snippet}

{#if blurred}
	<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
	<article
		id={domId}
		class="story-card story-card-blurred"
		role="button"
		tabindex="0"
		aria-label={blurredStoryAccessibleName(blurKeywords)}
		aria-current={selected ? 'true' : undefined}
		data-story-index={storyIndex}
		data-linked-story={linked ? 'true' : undefined}
		onclick={onReveal}
		onkeydown={onBlurredKey}
	>
		<div class="story-card-body" aria-hidden="true">
			{@render body()}
		</div>
		<p class="reveal">Click to show</p>
	</article>
{:else}
	<article
		id={domId}
		class="story-card"
		class:story-card-read={read}
		aria-label={`News story: ${story.title}`}
		aria-current={selected ? 'true' : undefined}
		data-story-index={storyIndex}
		data-linked-story={linked ? 'true' : undefined}
		data-read={read ? 'true' : undefined}
	>
		{@render body()}
	</article>
{/if}

<style>
	.story-card {
		position: relative;
		padding: 0.75rem 0;
		border-bottom: 1px solid #e5e7eb;
	}

	/* Text badge plus a left rule and muted title, so read state is not colour alone. */
	.story-card-read {
		border-inline-start: 3px solid #6b7280;
		padding-inline-start: 0.5rem;
	}

	.story-card-read .title-button,
	.story-card-read .title-text {
		font-weight: 400;
		color: #4b5563;
	}

	.read-badge {
		font-family: var(--font-mono);
		margin-inline-start: 0.5rem;
		padding: 0 0.375rem;
		border: 1px solid #6b7280;
		border-radius: 0.25rem;
		color: #374151;
		text-transform: none;
	}

	.story-card-blurred {
		cursor: pointer;
	}

	.story-card-blurred .story-card-body {
		filter: blur(6px);
		pointer-events: none;
		user-select: none;
	}

	.category-label {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.title-row {
		display: flex;
		gap: 0.75rem;
		align-items: flex-start;
		justify-content: space-between;
	}

	.title-button,
	.title-text {
		font-size: 1rem;
		font-weight: 600;
		text-align: start;
	}

	.title-button {
		font-family: var(--font-sans);
		background: none;
		border: 0;
		padding: 0;
		color: inherit;
		cursor: pointer;
	}

	.read-button {
		font-family: var(--font-mono);
		flex: none;
		font-size: 0.75rem;
	}

	.meta {
		font-family: var(--font-mono);
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		font-size: 0.75rem;
		color: #4b5563;
	}

	.reveal {
		margin: 0.25rem 0 0;
		font-size: 0.875rem;
	}
</style>
