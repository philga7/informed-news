<script lang="ts">
	import AdminFrame from './AdminFrame.svelte';
	import AdminStoriesBody from './AdminStoriesBody.svelte';

	/** The admin Stories page (NEWS-464): the frame gates; the body reads the list only for the admin. */
</script>

<AdminFrame current="stories">
	<AdminStoriesBody />
</AdminFrame>
