<script lang="ts">
	import AdminChecksBody from './AdminChecksBody.svelte';
	import AdminFrame from './AdminFrame.svelte';

	/** The admin Checks page (NEWS-401): the frame gates; the body reads the checks only for the admin. */
</script>

<AdminFrame current="checks">
	<AdminChecksBody />
</AdminFrame>
