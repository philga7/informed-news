<script lang="ts">
	import { onMount } from 'svelte';
	import { autoRetry } from '$lib/api/reachability';
	import type { FailureKind } from '$lib/api/reachability';

	/**
	 * NEWS-462: Home was loaded, then the news service was lost. The last good view stays under
	 * this line. It retries by itself (30s, 60s, then every 2 minutes while the tab is visible).
	 */
	interface Props {
		kind: FailureKind;
		/** When the last good read landed (ms). */
		at: number | null;
		tries: number;
		onRetry: () => Promise<void> | void;
	}
	let { kind, at, tries, onRetry }: Props = $props();

	function clock(ms: number): string {
		return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	}

	const text = $derived(
		kind === 'offline'
			? "You're offline."
			: kind === 'server'
				? 'Something went wrong on our side.'
				: "Can't reach the news service.",
	);
	let busy = false;
	async function retry(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await onRetry();
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		const stop = autoRetry(
			() => tries,
			() => void retry(),
		);
		const online = (): void => void retry();
		window.addEventListener('online', online);
		return () => {
			stop();
			window.removeEventListener('online', online);
		};
	});
</script>

<div class="lost" role="status" data-lost={kind}>
	<span>{text}{#if at !== null}{' '}Showing what you had at {clock(at)}.{/if}</span>
	<button type="button" onclick={() => void retry()}>Try again</button>
</div>

<style>
	.lost {
		box-sizing: border-box;
		border: 1px solid #6b5228;
		background: #17130b;
		border-radius: 8px;
		padding: 0.5rem 0.75rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
		font-size: 13px;
		margin: 0 0 1rem;
		color: #ededed;
	}
	button {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: 12px;
		min-height: 44px;
		padding: 0 12px;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		cursor: pointer;
	}
	@media (max-width: 639px) {
		.lost {
			flex-direction: column;
			align-items: stretch;
		}
		button {
			margin-left: 0;
			width: 100%;
		}
	}
</style>
