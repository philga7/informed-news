<script lang="ts" module>
	import type { FailureKind } from '$lib/api/reachability';

	/**
	 * The words on the Unreachable and PhoneUnreachable drawings. "Offline" and "server" have a title only.
	 * `plannedUntil`: a planned-maintenance notice was read before the service went away.
	 */
	export function noticeCopy(
		kind: FailureKind,
		place: 'home' | 'story',
		plannedUntil: string | null = null,
	): { title: string; body: string | null } {
		if (kind === 'offline') return { title: "You're offline", body: null };
		if (kind === 'server') return { title: 'Something went wrong on our side', body: null };
		if (plannedUntil !== null) {
			const planned = `Planned maintenance until ${plannedUntil}.`;
			return place === 'home'
				? {
						title: "The news service can't be reached right now.",
						body: `${planned} Your stories and read places are safe.`,
					}
				: {
						title: "This story can't be loaded right now.",
						body: `${planned} The link is fine: try again after that.`,
					};
		}
		return place === 'home'
			? {
					title: "The news service can't be reached right now.",
					body: 'Your stories and read places are safe. Try again in a minute or two.',
				}
			: {
					title: "This story can't be loaded right now.",
					body: "The news service isn't answering. The link is fine: try again shortly.",
				};
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { autoRetry, clockCountdown, retryDelayMs, triedLabel } from '$lib/api/reachability';
	import { activeMaintenance, maintenance, restoreMaintenance, untilLabel } from './maintenance.svelte';

	/**
	 * NEWS-462: one clear message in place of broken panels, with a retry. Tries again by itself
	 * after 30s, 60s, then every 2 minutes while the tab is visible; the button tries at once.
	 * `tries` is how many reads have failed so far; the parent bumps it when a retry fails.
	 */
	interface Props {
		kind: FailureKind;
		place: 'home' | 'story';
		tries: number;
		onRetry: () => Promise<void> | void;
	}
	let { kind, place, tries, onRetry }: Props = $props();

	let busy = false;
	let remaining = $state(0);
	const plannedUntil = $derived.by(() => {
		// The countdown ticks each second, so the planned line drops once its end time passes.
		void remaining;
		const now = new Date();
		const planned = activeMaintenance(maintenance.record, now.getTime());
		return planned === null ? null : untilLabel(planned.until, now);
	});
	const copy = $derived(noticeCopy(kind, place, plannedUntil));

	async function retry(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await onRetry();
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		void tries;
		remaining = retryDelayMs(tries);
	});

	onMount(() => {
		restoreMaintenance();
		const stop = autoRetry(
			() => tries,
			() => void retry(),
			{ onTick: (ms) => (remaining = ms) },
		);
		// A device that comes back online tries at once.
		const online = (): void => void retry();
		window.addEventListener('online', online);
		return () => {
			stop();
			window.removeEventListener('online', online);
		};
	});
</script>

<div role="status" class="unreachable" data-unreachable={kind} data-place={place}>
	<p class="title">{copy.title}</p>
	{#if copy.body}
		<p class="body">{copy.body}</p>
	{/if}
	{#if place === 'home'}
		<p class="count">Trying again in {clockCountdown(remaining)} · {triedLabel(Math.max(1, tries))}</p>
	{/if}
	<div class="buttons">
		<button type="button" onclick={() => void retry()}>Try again now</button>
		{#if place === 'story'}
			<a class="button" href="/shell">← Home</a>
		{/if}
	</div>
</div>

<style>
	.unreachable {
		box-sizing: border-box;
		border: 1px solid #6b5228;
		background: #17130b;
		border-radius: 10px;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 1rem 0;
		color: #ededed;
	}
	p {
		margin: 0;
	}
	.title {
		font-size: 17px;
		font-weight: 600;
	}
	.body {
		font-size: 14px;
		color: #c4c4ca;
	}
	.count {
		font-family: var(--font-mono);
		font-size: 12px;
		color: #8b8b93;
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	button,
	.button {
		font-family: var(--font-mono);
		font-size: 12px;
		min-height: 44px;
		padding: 0 12px;
		border-radius: 6px;
		border: 1px solid #3f3f46;
		background: transparent;
		color: #ededed;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		text-decoration: none;
		cursor: pointer;
	}
	/* Below 640px the buttons take the full width (PhoneUnreachable). */
	@media (max-width: 639px) {
		.buttons {
			flex-direction: column;
		}
		button,
		.button {
			width: 100%;
		}
	}
</style>
