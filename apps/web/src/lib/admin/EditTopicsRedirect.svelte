<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { ADMIN_CATEGORIES_HREF } from '$lib/shell/shellNav';
	import { readViewerAdmin } from '$lib/shell/viewerAdmin';
	import AdminNotFound from './AdminNotFound.svelte';

	/**
	 * The old Edit topics address (NEWS-465). Editing topics moved into the admin Categories &
	 * topics tab. The operator is sent there, replacing the old address in history. Anyone else,
	 * and anyone signed out, gets the not-found words the admin area gives (nothing is drawn
	 * while the answer is out).
	 */
	let denied = $state(false);

	onMount(() => {
		void readViewerAdmin().then((admin) => {
			if (admin) void goto(ADMIN_CATEGORIES_HREF, { replaceState: true });
			else denied = true;
		});
	});
</script>

<svelte:head>
	{#if denied}<title>404</title>{/if}
</svelte:head>

{#if denied}
	<AdminNotFound />
{/if}
