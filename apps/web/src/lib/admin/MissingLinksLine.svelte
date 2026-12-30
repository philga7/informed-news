<script lang="ts">
	import { ADMIN_CHECKS_HREF } from '$lib/shell/shellNav';
	import AdminNotice from './AdminNotice.svelte';
	import { missingLinksText, type MissingLinkGroup } from './missingLinks';

	/** NEWS-547: Home's one line, for the admin alone. Drawn only when an entry lacks a link. */
	let { groups }: { groups: MissingLinkGroup[] } = $props();
	const oneStory = $derived(groups.every((group) => group.storyId === groups[0]?.storyId));
</script>

{#if groups.length > 0}
	<AdminNotice href={ADMIN_CHECKS_HREF} action="See which" data-missing-links>
		<strong>{missingLinksText(groups)}.</strong>{#if oneStory}{' '}{groups[0].storyTitle}{/if}
	</AdminNotice>
{/if}
