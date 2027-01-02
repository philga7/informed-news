<script lang="ts">
	import StoryPage from '$lib/sitrep/StoryPage.svelte';

	let { data } = $props();
</script>

<svelte:head><title>{data.story.title} · Informed News</title></svelte:head>

<!-- A new story starts with every row closed. -->
{#key data.story.slug}
	<StoryPage story={data.story} map={data.map} others={data.others} now={data.now} />
{/key}
