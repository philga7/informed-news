<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { BriefStatus } from '$lib/brief/briefClient';
	import FetchStatus from '$lib/dashboard/FetchStatus.svelte';
	import { dateLine, headerParts, type HeaderUpdates } from './headerTimes';
	import { SHELL_NAV, type ShellPage } from './shellNav';

	/**
	 * The header on every shell page (NEWS-340): name, main links, a status dot with the
	 * update times, Refresh, and the date line, as the Round 2 mockup draws it. The page
	 * that owns the refresh passes `status`, `running` and `onRefresh`; without a status
	 * the dot, times and Refresh are left out. `children` holds the refresh messages.
	 */
	interface Props {
		current?: ShellPage | null;
		status?: BriefStatus | null;
		updates?: HeaderUpdates | null;
		running?: boolean;
		onRefresh?: () => void;
		children?: Snippet;
	}

	let {
		current = null,
		status = null,
		updates = null,
		running = false,
		onRefresh = () => {},
		children,
	}: Props = $props();

	/** Ticks each minute so the date line and the "today" check stay right on a page left open. */
	let now = $state(new Date());
	onMount(() => {
		const timer = window.setInterval(() => {
			now = new Date();
		}, 60_000);
		return () => window.clearInterval(timer);
	});
	const parts = $derived(
		headerParts(
			{
				storiesAt: updates?.storiesAt ?? null,
				cfpAt: updates?.cfpAt ?? null,
				alertsAt: updates?.alertsAt ?? null,
				nextAt: status?.nextAt ?? null,
			},
			now,
		),
	);
	const dot = $derived(
		running || status?.running
			? 'running'
			: status?.lastFetchOk === true
				? 'ok'
				: status?.lastFetchOk === false
					? 'failed'
					: 'none',
	);
	const dotLabel = $derived(
		{ running: 'Refreshing', ok: 'Last run succeeded', failed: 'Last run failed', none: 'No run yet' }[dot],
	);
</script>

<header class="shell-header">
	<div class="top">
		<!-- Bare on purpose: CI's container check looks for exactly <h1>Informed News</h1>. -->
		<h1>Informed News</h1>
		<p class="brand">informed-news</p>
		<nav aria-label="Main">
			{#each SHELL_NAV as link (link.page)}
				<a href={link.href} aria-current={current === link.page ? 'page' : undefined}>{link.label}</a>
			{/each}
		</nav>
		{#if status}
			<div class="status">
				<span class="dot" data-state={dot} title={dotLabel} aria-hidden="true"></span>
				{#if parts.length > 0}
					<p class="times">
						{#each parts as part, index (part.label)}
							{#if index > 0}<span class="sep" aria-hidden="true">{' · '}</span>{/if}
							<span>{part.label}{' '}<time datetime={part.iso}>{part.text}</time></span>
						{/each}
					</p>
				{/if}
				<span class="fetch">
					<FetchStatus
						running={running || status.running}
						runningSince={status.runningSince}
						lastFetchAt={status.lastFetchAt}
						lastFetchOk={status.lastFetchOk}
						keysOn={status.keysOn}
						{onRefresh}
					/>
				</span>
			</div>
		{/if}
	</div>
	<p class="date">{dateLine(now)}</p>
	{@render children?.()}
</header>

<style>
	.shell-header {
		padding-bottom: 0.9rem;
		border-bottom: 1px solid #242428;
	}

	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1.4rem;
	}

	.top > :global(h1),
	.fetch :global(p) {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	.brand {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.85rem;
		font-weight: 600;
		color: #ededed;
	}

	nav {
		display: flex;
		gap: 1rem;
		margin-right: auto;
	}

	nav a {
		color: #8b8b93;
		text-decoration: none;
		font-size: 0.85rem;
	}

	nav a[aria-current='page'],
	nav a:hover {
		color: #ededed;
	}

	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a1a1aa;
	}

	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: #52525b;
		flex: none;
	}

	.dot[data-state='ok'] {
		background: #3fcf8e;
	}

	.dot[data-state='failed'] {
		background: #f87171;
	}

	.dot[data-state='running'] {
		background: #e5a53d;
	}

	.times {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.sep {
		white-space: pre;
	}

	.times time {
		color: #a1a1aa;
	}

	.fetch :global(button) {
		font: inherit;
		font-family: var(--font-mono);
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		padding: 0.25rem 0.75rem;
		cursor: pointer;
	}

	.fetch :global(button:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	.date {
		margin: 0.4rem 0 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #71717a;
	}

	.shell-header :global([role='alert']) {
		margin: 0.4rem 0 0;
		font-size: 0.85rem;
		color: #f87171;
	}

	.shell-header :global([role='alert'] a) {
		color: #ededed;
	}
</style>
