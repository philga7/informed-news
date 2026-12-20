<script lang="ts">
	import AdminAgentsBody from './AdminAgentsBody.svelte';
	import AdminFrame from './AdminFrame.svelte';

	/** The admin Agents page (NEWS-465): the frame gates; the body reads the list only for the admin. */
</script>

<AdminFrame current="agents">
	<AdminAgentsBody />
</AdminFrame>
