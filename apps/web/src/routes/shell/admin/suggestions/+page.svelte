<script lang="ts">
	import AdminFrame from '$lib/admin/AdminFrame.svelte';
	import AdminSuggestionsBody from '$lib/suggest/AdminSuggestionsBody.svelte';
</script>

<AdminFrame current="suggestions">
	<AdminSuggestionsBody />
</AdminFrame>
