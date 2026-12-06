<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import {
		parseBriefStatus,
		postRefresh,
		REFRESH_ERROR,
		REFRESH_LOGIN,
		REFRESH_POLL_MAX_MS,
		REFRESH_POLL_MS,
		settleRefresh,
		type BriefStatus,
	} from '$lib/brief/briefClient';
	import ShellHeader from '$lib/shell/ShellHeader.svelte';
	import { fetchHeaderUpdates } from '$lib/shell/headerClient';
	import type { HeaderUpdates } from '$lib/shell/headerTimes';
	import type { ShellPage } from '$lib/shell/shellNav';

	/**
	 * The shell page frame: dark page and the shared header (NEWS-340). Pages other than
	 * Home and the story page read the header's status and times here. Signed out, the
	 * header has only the name, links and date line.
	 */
	let { current = null, children }: { current?: ShellPage | null; children: Snippet } = $props();

	let status = $state<BriefStatus | null>(null);
	let updates = $state<HeaderUpdates | null>(null);
	let refreshing = $state(false);
	let message = $state<string | null>(null);
	/** False after unmount, so a poll in flight stops. */
	let alive = true;
	let watching = false;

	/** While a run is going, read the overview until it ends, then refresh the times. */
	async function watchRunning(): Promise<void> {
		if (watching) return;
		watching = true;
		try {
			for (let waited = 0; alive && status?.running && waited < REFRESH_POLL_MAX_MS; waited += REFRESH_POLL_MS) {
				await new Promise((resolve) => setTimeout(resolve, REFRESH_POLL_MS));
				if (!alive) return;
				status = (await loadStatus()) ?? status;
			}
			if (alive && status !== null && !status.running) updates = (await fetchHeaderUpdates()) ?? updates;
		} finally {
			watching = false;
		}
	}

	async function loadStatus(): Promise<BriefStatus | null> {
		try {
			const response = await fetch('/api/brief/overview', { credentials: 'include', cache: 'no-store' });
			if (!response.ok) return null;
			const parsed = parseBriefStatus(await response.json());
			return parsed?.signedIn ? parsed : null;
		} catch {
			return null;
		}
	}

	async function refresh(): Promise<void> {
		if (refreshing || status === null || !status.keysOn || status.running) return;
		refreshing = true;
		message = null;
		const clickedAt = Date.now();
		try {
			const result = await postRefresh();
			if (!result.ok && result.unauthenticated) message = REFRESH_LOGIN;
			else if (!result.ok && (await settleRefresh(clickedAt)) === 'failed') message = REFRESH_ERROR;
			status = (await loadStatus()) ?? status;
			updates = (await fetchHeaderUpdates()) ?? updates;
		} finally {
			refreshing = false;
		}
		void watchRunning();
	}

	onMount(() => {
		void (async () => {
			status = await loadStatus();
			if (status !== null) updates = await fetchHeaderUpdates();
			void watchRunning();
		})();
		return () => {
			alive = false;
		};
	});
</script>

<div class="dash">
	<ShellHeader {current} {status} {updates} running={refreshing} onRefresh={refresh}>
		{#if message === REFRESH_LOGIN}
			<p role="alert"><a href="/shell/topics/edit">{REFRESH_LOGIN}</a></p>
		{:else if message}
			<p role="alert">{message}</p>
		{/if}
	</ShellHeader>
	{@render children()}
</div>

<style>
	.dash {
		min-height: 100vh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	.dash :global(section) {
		padding: 1.1rem 0 0.2rem;
		border-top: 1px solid #242428;
	}

	.dash :global(h1.page) {
		margin: 1rem 0 0;
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.dash :global(.intro) {
		margin: 0.4rem 0 0.8rem;
		color: #a1a1aa;
		max-width: 44rem;
	}

	.dash :global(.page-h2) {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #8b8b93;
	}

	.dash :global(.field) {
		display: block;
		margin: 0.75rem 0;
		font-size: 0.875rem;
	}

	.dash :global(.field input),
	.dash :global(.field select),
	.dash :global(.field textarea) {
		display: block;
		box-sizing: border-box;
		width: 100%;
		margin-top: 0.25rem;
		font: inherit;
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		padding: 0.3rem 0.5rem;
	}

	.dash :global(.field input.mono) {
		font-family: var(--font-mono);
	}

	.dash :global(.field select option) {
		color: #0a0a0b;
	}

	.dash :global(.pill) {
		font: inherit;
		font-family: var(--font-mono);
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 999px;
		padding: 0.2rem 0.7rem;
		cursor: pointer;
	}

	.dash :global(.pill:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	.dash :global(.note) {
		margin: 0.75rem 0 0;
		color: #a1a1aa;
	}

	.dash :global(.back) {
		margin: 1.5rem 0 0;
	}

	.dash :global(a) {
		color: #d4d4d8;
	}

	@media (max-width: 39.99rem) {
		.dash {
			padding: 1rem 0.9rem 2.5rem;
		}
	}
</style>
