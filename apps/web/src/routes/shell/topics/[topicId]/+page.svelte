<script lang="ts">
	import { page } from '$app/state';
	import TopicsPage from '$lib/topics/TopicsPage.svelte';

	const topicId = $derived(typeof page.params.topicId === 'string' ? page.params.topicId : '');
</script>

<TopicsPage {topicId} />
