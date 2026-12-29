<script lang="ts">
	/**
	 * "matched automatically" on a rail row the site linked to the story itself (NEWS-534). The
	 * operator can unlink a wrong one here. It asks first, because the item is then never linked
	 * to any story again.
	 */
	import { apiUrl } from '$lib/api/apiUrl';

	let {
		kind,
		id,
		title,
		admin = false,
		onUnlinked = () => {},
	}: {
		/** The item's kind as the server names it (itemKinds.ts). */
		kind: string;
		id: string;
		/** The row's headline, to name it in the buttons. */
		title: string;
		admin?: boolean;
		onUnlinked?: () => void;
	} = $props();

	let asking = $state(false);
	let busy = $state(false);
	let failure = $state('');

	async function unlink(): Promise<void> {
		if (busy) return;
		busy = true;
		failure = '';
		try {
			const response = await fetch(
				apiUrl(`/api/admin/matches/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/remove`),
				{ method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' },
			);
			if (response.ok) {
				onUnlinked();
				return;
			}
			failure = response.status === 403 ? 'Sign in with your email to unlink.' : "Couldn't unlink. Try again.";
		} catch {
			failure = "Couldn't unlink. Try again.";
		} finally {
			busy = false;
		}
	}
</script>

<span class="matched">
	<span>matched automatically</span>
	{#if admin}
		{#if asking}
			<button type="button" disabled={busy} onclick={unlink} aria-label="Unlink for good: {title}">Unlink for good</button>
			<button type="button" disabled={busy} onclick={() => (asking = false)} aria-label="Keep the link: {title}">Keep</button>
		{:else}
			<button type="button" onclick={() => (asking = true)} aria-label="Unlink: {title}">Unlink</button>
		{/if}
	{/if}
	{#if failure !== ''}<span role="alert">{failure}</span>{/if}
</span>

<style>
	.matched {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 0.6rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--tl-muted);
	}

	button {
		padding: 0;
		border: 0;
		background: none;
		color: var(--tl-body);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}

	button:hover {
		color: var(--tl-blue);
	}

	button:disabled {
		cursor: default;
		opacity: 0.6;
	}

	@media (max-width: 39.99rem) {
		.matched {
			align-items: center;
		}

		button {
			min-width: 44px;
			min-height: 44px;
			text-align: left;
		}
	}
</style>
