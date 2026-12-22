<script lang="ts">
	import { onMount } from 'svelte';
	import {
		activeMaintenance,
		checkMaintenance,
		dismissMaintenance,
		maintenance,
		restoreMaintenance,
	} from './maintenance.svelte';

	/**
	 * NEWS-462: the planned-maintenance banner (the Unreachable and PhoneUnreachable drawings), above
	 * every page. It reads /healthz when the shell opens, every 5 minutes while the tab is visible and
	 * when the tab is shown again. It goes away by itself at the notice's end time.
	 */
	const CHECK_MS = 5 * 60_000;
	const CLOCK_MS = 30_000;

	let nowMs = $state(Date.now());
	const active = $derived(activeMaintenance(maintenance.record, nowMs));

	onMount(() => {
		restoreMaintenance();
		void checkMaintenance();
		const check = setInterval(() => {
			if (!document.hidden) void checkMaintenance();
		}, CHECK_MS);
		const clock = setInterval(() => (nowMs = Date.now()), CLOCK_MS);
		const onVisible = (): void => {
			if (document.hidden) return;
			nowMs = Date.now();
			void checkMaintenance();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearInterval(check);
			clearInterval(clock);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});
</script>

{#if active !== null && !active.dismissed}
	<div class="wrap">
		<div class="planned" role="status" data-maintenance>
			<p><span class="tag">PLANNED</span> {active.notice}</p>
			<button type="button" onclick={dismissMaintenance}>Dismiss</button>
		</div>
	</div>
{/if}

<style>
	/* The page frame's own side padding, so the box lines up with the header under it. */
	.wrap {
		box-sizing: border-box;
		background: #0a0a0b;
		padding: 1rem 1.5rem 0;
	}

	.planned {
		box-sizing: border-box;
		border: 1px solid #3a4a6b;
		background: #0f1320;
		border-radius: 8px;
		padding: 8px 12px;
		display: flex;
		align-items: center;
		gap: 8px;
		color: #ededed;
		font-family: var(--font-sans);
		font-size: 13px;
		line-height: 1.45;
	}

	p {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.tag {
		font-family: var(--font-mono);
		font-size: 11px;
		color: #8fb3ff;
		margin-right: 4px;
	}

	button {
		flex: none;
		margin-left: auto;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		background: transparent;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 12px;
		cursor: pointer;
	}

	/* Below 640px the button takes the full width under the text (PhoneUnreachable). */
	@media (max-width: 39.99rem) {
		.wrap {
			padding: 0.75rem 0.9rem 0;
		}

		.planned {
			flex-direction: column;
			align-items: stretch;
			gap: 6px;
			padding: 10px 12px;
		}

		button {
			width: 100%;
			margin-left: 0;
		}
	}
</style>
