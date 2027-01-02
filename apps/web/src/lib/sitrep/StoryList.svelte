<script lang="ts">
	import Chip from './Chip.svelte';
	import { labelTone, shortDay } from './format';
	import type { StoryCard } from './types';

	let { stories }: { stories: StoryCard[] } = $props();

	const year = $derived(stories[0]?.latest.day.slice(0, 4) ?? '');
</script>

<ul>
	{#each stories as story (story.slug)}
		<li>
			<a href="/stories/{story.slug}">
				<span class="title">{story.title}</span>
				<span class="headline">{story.latest.headline}</span>
				<span class="meta">{shortDay(story.latest.day, year)} <Chip text={story.latest.label} color={labelTone(story.latest.label)} /></span>
			</a>
		</li>
	{/each}
</ul>

<style>
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
		gap: 16px;
		margin: 20px 0 0;
		padding: 0;
		list-style: none;
	}
	a {
		display: flex;
		flex-direction: column;
		gap: 6px;
		height: 100%;
		box-sizing: border-box;
		padding: 14px 16px 16px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--panel);
		color: var(--text);
		text-decoration: none;
	}
	a:hover {
		border-color: var(--line-strong);
	}
	.title,
	.meta {
		font: 12px/18px var(--mono);
		color: var(--text-quiet);
	}
	.headline {
		flex: 1;
		font-size: 19px;
		line-height: 25px;
		font-weight: 600;
	}
</style>
