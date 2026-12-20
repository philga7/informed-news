<script lang="ts">
	import AdminCategoriesBody from './AdminCategoriesBody.svelte';
	import AdminFrame from './AdminFrame.svelte';

	/** The admin Categories & topics page (NEWS-465): the frame gates; the body loads only for the admin. */
</script>

<AdminFrame current="categories">
	<AdminCategoriesBody />
</AdminFrame>
