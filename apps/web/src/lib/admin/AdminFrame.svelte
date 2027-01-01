<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import AdminNotFound from './AdminNotFound.svelte';
	import {
		ADMIN_AGENTS_HREF,
		ADMIN_CATEGORIES_HREF,
		ADMIN_CHECKS_HREF,
		ADMIN_HREF,
		ADMIN_INTEGRATIONS_HREF,
		ADMIN_STORIES_HREF,
		ADMIN_SUGGESTIONS_HREF,
	} from '$lib/shell/shellNav';
	import { readViewerAdmin } from '$lib/shell/viewerAdmin';
	import { queueCount, refreshQueueCount } from '$lib/suggest/queueCount.svelte';

	/**
	 * The admin area's frame (NEWS-463, the AdminAccounts and PhoneAdmin drawings): the shell
	 * header, the tabs (a left column on a wide screen, a pill strip on a phone) and the page.
	 * Only the operator gets it. Anyone else, and anyone signed out, gets the shell's not-found
	 * answer, the same as the server's 404 for the admin routes; nothing of the frame is drawn
	 * while the answer is out, so it never flashes.
	 *
	 * Accounts, Stories (NEWS-464), Suggestions with how many wait (NEWS-522), Checks (NEWS-401), Agents and Categories & topics have pages. A
	 * tab with no href is drawn but not a link (none is left today). Integrations is the drawing's slot, a
	 * box on the Agents page: wide screens only.
	 */
	let {
		current,
		tabs = true,
		children,
	}: {
		current: 'accounts' | 'stories' | 'suggestions' | 'checks' | 'agents' | 'categories';
		/** False for a page about one story (NEWS-522): the same gate, with the full width and no tabs. */
		tabs?: boolean;
		children: Snippet;
	} = $props();

	let access = $state<'reading' | 'admin' | 'denied'>('reading');

	onMount(() => {
		void readViewerAdmin().then((admin) => {
			access = admin ? 'admin' : 'denied';
			// The Suggestions page reads the queue itself, and sets the count.
			if (admin && tabs && current !== 'suggestions') void refreshQueueCount();
		});
	});

	type Tab = { id: string; label: string; phoneLabel?: string; href?: string; slot?: boolean };
	const TABS: readonly Tab[] = [
		{ id: 'accounts', label: 'Accounts', href: ADMIN_HREF },
		{ id: 'stories', label: 'Stories', href: ADMIN_STORIES_HREF },
		{ id: 'suggestions', label: 'Suggestions', href: ADMIN_SUGGESTIONS_HREF },
		{ id: 'checks', label: 'Checks', href: ADMIN_CHECKS_HREF },
		{ id: 'agents', label: 'Agents', href: ADMIN_AGENTS_HREF },
		{ id: 'categories', label: 'Categories & topics', phoneLabel: 'Categories', href: ADMIN_CATEGORIES_HREF },
		{ id: 'integrations', label: 'Integrations', slot: true, href: ADMIN_INTEGRATIONS_HREF },
	];
</script>

<svelte:head>
	{#if access === 'denied'}
		<title>404</title>
	{:else}
		<title>Admin · Informed News</title>
	{/if}
</svelte:head>

{#snippet tabLabel(tab: Tab)}
	{#if tab.phoneLabel}<span class="wide-only">{tab.label}</span><span class="phone-only">{tab.phoneLabel}</span
		>{:else}<span>{tab.label}{#if tab.slot}{' '}<span class="dim">(slot)</span>{/if}</span>{/if}{#if tab.id === 'suggestions' && queueCount.waiting > 0}<span class="count"
			><span class="sr-only">, waiting: </span>{queueCount.waiting}</span
		>{/if}
{/snippet}

{#if access === 'admin' && !tabs}
	<ShellFrame current="stories">{@render children()}</ShellFrame>
{:else if access === 'admin'}
	<ShellFrame current="admin">
		<div class="admin">
			<nav class="tabs" aria-label="Admin">
				<span class="tabs-label">ADMIN</span>
				{#each TABS as tab (tab.id)}
					{#if tab.href}
						<a
							class="tab"
							class:slot={tab.slot}
							href={tab.href}
							aria-current={tab.id === current ? 'page' : undefined}
							data-admin-tab={tab.id}>{@render tabLabel(tab)}</a
						>
					{:else}
						<!-- No page yet: not a link, and not in the tab order. -->
						<span class="tab off" aria-disabled="true" data-admin-tab={tab.id}>{@render tabLabel(tab)}</span>
					{/if}
				{/each}
			</nav>
			<div class="body">
				{@render children()}
			</div>
		</div>
	</ShellFrame>
{:else if access === 'denied'}
	<AdminNotFound />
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

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.count {
		margin-left: auto;
		padding-left: 0.5rem;
		color: #e5a53d;
	}

	.phone-only {
		display: none;
	}

	.body {
		flex: 999 1 640px;
		min-width: 0;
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

		/* The shell frame's phone rule makes a nav link inline-flex at a higher specificity. */
		.tabs .tab.slot {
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
