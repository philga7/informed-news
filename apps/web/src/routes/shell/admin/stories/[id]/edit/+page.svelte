<script lang="ts">
	import AdminFrame from '$lib/admin/AdminFrame.svelte';
	import AdminEditStoryBody from '$lib/admin/AdminEditStoryBody.svelte';
</script>

<AdminFrame current="stories" tabs={false}>
	<AdminEditStoryBody />
</AdminFrame>
