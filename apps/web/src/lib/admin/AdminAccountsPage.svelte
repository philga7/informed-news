<script lang="ts">
	import AdminAccountsBody from './AdminAccountsBody.svelte';
	import AdminFrame from './AdminFrame.svelte';

	/** The admin Accounts page (NEWS-463): the frame gates; the body reads the list only for the admin. */
</script>

<AdminFrame current="accounts">
	<AdminAccountsBody />
</AdminFrame>
