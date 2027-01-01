<script lang="ts">
	import AdminNotice from '$lib/admin/AdminNotice.svelte';
	import { ADMIN_SUGGESTIONS_HREF } from '$lib/shell/shellNav';

	/** NEWS-522: Home's one line, for the admin alone. Drawn only while a suggestion waits. */
	let { waiting }: { waiting: number } = $props();
</script>

{#if waiting > 0}
	<AdminNotice href={ADMIN_SUGGESTIONS_HREF} action={waiting === 1 ? 'See it' : 'See them'} data-suggestions>
		{waiting === 1 ? '1 story suggestion is waiting.' : `${waiting} story suggestions are waiting.`}
	</AdminNotice>
{/if}
