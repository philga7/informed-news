<script lang="ts">
	import { ADMIN_AGENTS_HREF } from '$lib/shell/shellNav';
	import AdminNotice from './AdminNotice.svelte';
	import { feedsProblem, type Feed } from './feeds';

	/** NEWS-551: Home's one line, for the admin alone, when a feed is failing or has stopped. */
	let { feeds }: { feeds: Feed[] } = $props();
	const problem = $derived(feedsProblem(feeds));
</script>

{#if problem !== null}
	<AdminNotice href={`${ADMIN_AGENTS_HREF}#feeds`} action="See feeds" data-feeds-line>
		<strong>{problem}.</strong>
	</AdminNotice>
{/if}
