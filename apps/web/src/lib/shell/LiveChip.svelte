<script lang="ts" module>
	import type { LiveState } from './liveStream';

	export type LiveStatus = {
		state: LiveState;
		/** When the stream went live (ms), for the open line. */
		since: number | null;
		/** The last good read of the page's data (ms), for OFF · AS OF. */
		asOf: number | null;
	};

	function clock(ms: number): string {
		return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	}

	/** The chip's words, as the LiveStates artboard draws them. */
	export function liveLabel(status: LiveStatus): string {
		switch (status.state) {
			case 'live':
				return 'LIVE';
			case 'connecting':
			case 'reconnecting':
				return 'RECONNECTING…';
			case 'off':
				return status.asOf === null ? 'OFF' : `OFF · AS OF ${clock(status.asOf)}`;
			case 'paused':
				return 'PAUSED';
			default: {
				const unexpected: never = status.state;
				return unexpected;
			}
		}
	}

	export function liveLine(status: LiveStatus): string {
		const fallback = 'Falls back to a check every 5 minutes.';
		switch (status.state) {
			case 'live':
				return status.since === null
					? `Live updates: connected. ${fallback}`
					: `Live updates: connected since ${clock(status.since)}. ${fallback}`;
			case 'connecting':
				return 'Live updates: connecting. Nothing on the page is cleared meanwhile.';
			case 'reconnecting':
				return 'Live updates: the connection dropped. Retrying; nothing on the page is cleared.';
			case 'off':
				return 'Live updates are off. The page still checks every 5 minutes and when you come back to the tab.';
			case 'paused':
				return 'Live updates pause while this tab is hidden and reconnect when you come back.';
			default: {
				const unexpected: never = status.state;
				return unexpected;
			}
		}
	}
</script>

<script lang="ts">
	/**
	 * The header's live-push chip (NEWS-384, LiveStates and PhoneStates): LIVE, RECONNECTING…,
	 * OFF · AS OF <time> or PAUSED. It is a button that opens one line about the stream. Below
	 * 360px it is a dot, labelled for screen readers. Drawn only in the browser, so its times are
	 * in the reader's zone (NEWS-372).
	 */
	let { status }: { status: LiveStatus } = $props();
	let open = $state(false);
	const uid = $props.id();
	/** The first connect draws nothing new: the chip keeps LIVE's room, hidden, so the header
	 * does not move when it goes live. A connect after that reads RECONNECTING…. */
	let settled = $state(false);
	$effect.pre(() => {
		if (status.state !== 'connecting') settled = true;
	});
	const pending = $derived(status.state === 'connecting' && !settled);
	const label = $derived(pending ? 'LIVE' : liveLabel(status));
	let chip: HTMLButtonElement | undefined = $state();

	/** Escape closes the open line and hands focus back to the chip. */
	function onKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !open) return;
		open = false;
		chip?.focus();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<span class="live" data-live-state={status.state} class:pending aria-hidden={pending ? 'true' : undefined}>
	<button
		type="button"
		bind:this={chip}
		class="chip"
		aria-expanded={open ? 'true' : 'false'}
		aria-controls="{uid}-line"
		aria-label="Live updates: {label}"
		tabindex={pending ? -1 : undefined}
		onclick={() => (open = !open)}
	>
		<span class="ldot" aria-hidden="true"></span>
		<span class="word" aria-hidden="true">{label}</span>
	</button>
	<!-- A change of state is announced once, politely; the first connect says nothing. -->
	<span class="sr-only" aria-live="polite">{settled ? `Live updates: ${label}` : ''}</span>
	{#if open}
		<span class="line" id="{uid}-line" role="status">{liveLine(status)}</span>
	{/if}
</span>

<style>
	.live {
		position: relative;
		display: inline-flex;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	.pending {
		visibility: hidden;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
		padding: 0.1rem 0.45rem;
		font: inherit;
		font-family: var(--font-mono);
		font-size: 0.66rem;
		letter-spacing: 0.06em;
		white-space: nowrap;
		color: #8b8b93;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 999px;
		cursor: pointer;
		font-variant-numeric: tabular-nums;
	}

	.chip:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	.ldot {
		width: 0.4rem;
		height: 0.4rem;
		border-radius: 50%;
		background: #52525b;
		flex: none;
	}

	[data-live-state='live'] .chip {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	[data-live-state='live'] .ldot {
		background: #3fcf8e;
	}

	[data-live-state='reconnecting'] .chip,
	[data-live-state='connecting'] .chip {
		color: #e5a53d;
		border-color: #6b5226;
	}

	[data-live-state='reconnecting'] .ldot,
	[data-live-state='connecting'] .ldot {
		background: #e5a53d;
	}

	/* One line under the chip, over the page rather than pushing it down. */
	.line {
		position: absolute;
		top: calc(100% + 0.35rem);
		right: 0;
		z-index: 5;
		width: max-content;
		max-width: min(22rem, calc(100vw - 2rem));
		padding: 0.45rem 0.6rem;
		font-family: var(--font-sans);
		font-size: 0.78rem;
		line-height: 1.4;
		white-space: normal;
		color: #ededed;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 8px;
	}

	@media (max-width: 39.99rem) {
		.chip {
			min-height: 44px;
			padding: 0 0.55rem;
			border-color: transparent;
		}
	}

	/* PhoneStates: below 360px the chip is the dot alone, so the times line keeps one row. */
	@media (max-width: 22.49rem) {
		.word {
			display: none;
		}

		.chip {
			min-width: 44px;
			justify-content: center;
		}

		.ldot {
			width: 0.5rem;
			height: 0.5rem;
		}
	}
</style>
