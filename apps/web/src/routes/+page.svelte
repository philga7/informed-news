<script lang="ts">
	import StoryList from '$lib/sitrep/StoryList.svelte';

	let { data } = $props();
</script>

<svelte:head><title>Informed News</title></svelte:head>

<h1>Informed News</h1>
{#if data.stories.length}
	<StoryList stories={data.stories} />
{:else}
	<p>No stories are here yet.</p>
{/if}

<style>
	h1 {
		margin: 0;
		font-size: 38px;
		line-height: 42px;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	p {
		margin: 12px 0 0;
		color: var(--text-soft);
	}
</style>
