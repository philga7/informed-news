<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · Informed News</title></svelte:head>

<h1>{page.error?.message}</h1>
<p><a href="/">All stories</a></p>

<style>
	h1 {
		margin: 0;
		font-size: 24px;
		line-height: 30px;
		font-weight: 600;
	}
</style>
