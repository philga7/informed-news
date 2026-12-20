<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { ADMIN_CHECKS_HREF, ADMIN_HREF } from '$lib/shell/shellNav';
	import { readViewerAdmin } from '$lib/shell/viewerAdmin';

	/**
	 * The admin area's frame (NEWS-463, the AdminAccounts and PhoneAdmin drawings): the shell
	 * header, the tabs (a left column on a wide screen, a pill strip on a phone) and the page.
	 * Only the operator gets it. Anyone else, and anyone signed out, gets the shell's not-found
	 * answer, the same as the server's 404 for the admin routes; nothing of the frame is drawn
	 * while the answer is out, so it never flashes.
	 *
	 * Only Accounts and Checks (NEWS-401) have a page so far. The other tabs are drawn, and are not links until their
	 * own tickets give them a page. Integrations is the drawing's slot: wide screens only.
	 */
	let { current, children }: { current: 'accounts' | 'checks'; children: Snippet } = $props();

	let access = $state<'reading' | 'admin' | 'denied'>('reading');

	onMount(() => {
		void readViewerAdmin().then((admin) => {
			access = admin ? 'admin' : 'denied';
		});
	});

	type Tab = { id: string; label: string; phoneLabel?: string; href?: string; slot?: boolean };
	const TABS: readonly Tab[] = [
		{ id: 'accounts', label: 'Accounts', href: ADMIN_HREF },
		{ id: 'stories', label: 'Stories' },
		{ id: 'checks', label: 'Checks', href: ADMIN_CHECKS_HREF },
		{ id: 'agents', label: 'Agents' },
		{ id: 'categories', label: 'Categories & topics', phoneLabel: 'Categories' },
		{ id: 'integrations', label: 'Integrations', slot: true },
	];
</script>

<svelte:head>
	{#if access === 'denied'}
		<title>404</title>
	{:else}
		<title>Admin · Informed News</title>
	{/if}
</svelte:head>

{#if access === 'admin'}
	<ShellFrame current="admin">
		<div class="admin">
			<nav class="tabs" aria-label="Admin">
				<span class="tabs-label">ADMIN</span>
				{#each TABS as tab (tab.id)}
					{#if tab.href}
						<a
							class="tab"
							href={tab.href}
							aria-current={tab.id === current ? 'page' : undefined}
							data-admin-tab={tab.id}>{tab.label}</a
						>
					{:else}
						<!-- No page yet: not a link, and not in the tab order. -->
						<span class="tab off" class:slot={tab.slot} aria-disabled="true" data-admin-tab={tab.id}
							>{#if tab.phoneLabel}<span class="wide-only">{tab.label}</span><span class="phone-only">{tab.phoneLabel}</span
								>{:else}<span>{tab.label}{#if tab.slot}{' '}<span class="dim">(slot)</span>{/if}</span>{/if}</span
						>
					{/if}
				{/each}
			</nav>
			<div class="body">
				{@render children()}
			</div>
		</div>
	</ShellFrame>
{:else if access === 'denied'}
	<!-- The shell has no error page of its own: this is the default one's words. -->
	<div class="not-found" data-admin-denied>
		<h1>404</h1>
		<p>Not Found</p>
	</div>
{/if}

<style>
	.admin {
		display: flex;
		flex-wrap: wrap;
		gap: 1.5rem;
		align-items: flex-start;
		margin-top: 1rem;
	}

	.tabs {
		flex: 1 1 180px;
		max-width: 200px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.tabs-label {
		padding: 0 10px 6px;
		font-size: 0.6875rem;
		letter-spacing: 0.09em;
		color: #8b8b93;
	}

	.tab {
		display: flex;
		align-items: center;
		min-height: 36px;
		padding: 0 10px;
		box-sizing: border-box;
		border-radius: 6px;
		border: 1px solid transparent;
		color: #a6a6ad;
		text-decoration: none;
	}

	a.tab:hover {
		color: #8fb3ff;
	}

	.tab[aria-current='page'] {
		background: #16161a;
		color: #ededed;
		border-color: #2e2e33;
	}

	.tab.off {
		color: #71717a;
		cursor: default;
	}

	.dim {
		color: #8b8b93;
	}

	.phone-only {
		display: none;
	}

	.body {
		flex: 999 1 640px;
		min-width: 0;
	}

	.not-found {
		min-height: 100vh;
		box-sizing: border-box;
		padding: 1.25rem 1.5rem;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
	}

	.not-found h1 {
		margin: 0;
		font-size: 1.5rem;
	}

	.not-found p {
		margin: 0.25rem 0 0;
		color: #a1a1aa;
	}

	/* PhoneAdmin: the tabs are a pill strip that scrolls inside itself, 44px targets. */
	@media (max-width: 39.99rem) {
		.admin {
			display: block;
			margin-top: 0.75rem;
		}

		.tabs {
			max-width: none;
			flex-direction: row;
			gap: 6px;
			overflow-x: auto;
			padding-bottom: 2px;
		}

		.tabs-label,
		.wide-only {
			display: none;
		}

		.phone-only {
			display: inline;
		}

		.tab.slot {
			display: none;
		}

		.tab {
			flex: none;
			min-height: 44px;
			border-color: #3f3f46;
		}

		.tab[aria-current='page'] {
			background: transparent;
			color: #8fb3ff;
			border-color: #8fb3ff;
		}

		.body {
			margin-top: 0.75rem;
		}
	}
</style>
