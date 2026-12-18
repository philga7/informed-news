<script lang="ts" module>
	/** The explainer that is open, so opening one (even by keyboard) closes the last. */
	let openUid = $state<string | null>(null);
</script>

<script lang="ts">
	/**
	 * A label chip that opens its explainer in place (NEWS-461; StoryReview, PhoneStory):
	 * the label's "rests on" line, this update's source count and a link to the label's row
	 * on the how-it-works page. Esc or a press outside closes it. The panel sits in the page
	 * flow under the chip, so there is no floating layer to fall off a 320px screen.
	 */
	import { entryLabelChip, entryLabelRestsOn, type EntryLabel } from './entryLabels';

	let { label, sourceCount }: { label: EntryLabel; sourceCount: number } = $props();

	const uid = $props.id();
	const chip = $derived(entryLabelChip(label));
	const open = $derived(openUid === uid);
	let wrap: HTMLSpanElement | undefined = $state();
	let button: HTMLButtonElement | undefined = $state();

	function onKeydown(event: KeyboardEvent): void {
		if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
		const inside = wrap?.contains(document.activeElement) ?? false;
		openUid = null;
		if (inside || document.activeElement === document.body) button?.focus();
	}

	function onOutside(event: Event): void {
		if (open && wrap && event.target instanceof Node && !wrap.contains(event.target)) openUid = null;
	}
</script>

<svelte:window onkeydown={onKeydown} onclick={onOutside} />

<span class="explainer" bind:this={wrap}>
	<button
		type="button"
		class="label-chip"
		data-tone={chip.tone}
		aria-expanded={open ? 'true' : 'false'}
		aria-controls={open ? `${uid}-panel` : undefined}
		bind:this={button}
		onclick={() => (openUid = open ? null : uid)}>{chip.text}<span class="caret" aria-hidden="true">{open ? ' \u25B4' : ' \u25BE'}</span></button
	>
	{#if open}
		<span class="panel" id="{uid}-panel" role="group" aria-label="About the {chip.text} label">
			<span class="panel-title" data-tone={chip.tone}>{chip.text}</span>
			<span class="rests"><b>Rests on:</b> {entryLabelRestsOn(label)}</span>
			{#if sourceCount > 0}
				<span class="count">This update: {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}.</span>
			{/if}
			<a class="how" href="/how-it-works#label-{label}">How labels are set ›</a>
		</span>
	{/if}
</span>

<style>
	.explainer {
		display: inline-flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.35rem;
		max-width: 100%;
		min-width: 0;
	}

	.label-chip {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 4px;
		padding: 0.08rem 0.45rem;
		color: #c4c4ca;
		cursor: pointer;
		text-align: left;
		overflow-wrap: anywhere;
	}

	.label-chip[data-tone='green'] {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.label-chip[data-tone='amber'] {
		color: #e5a53d;
		border-color: #6b5226;
	}

	.label-chip[aria-expanded='true'] {
		background: #1d1d22;
	}

	.label-chip:focus-visible,
	.how:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	.panel {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		box-sizing: border-box;
		max-width: 26rem;
		padding: 0.6rem 0.75rem;
		background: #16161a;
		border: 1px solid #3f3f46;
		border-radius: 8px;
		font-family: var(--font-sans, inherit);
		font-size: 0.82rem;
		line-height: 1.4;
		text-transform: none;
		text-align: left;
		letter-spacing: 0;
		color: #ededed;
	}

	.panel-title {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		text-transform: uppercase;
		color: #c4c4ca;
	}

	.panel-title[data-tone='amber'] {
		color: #e5a53d;
	}

	.panel-title[data-tone='green'] {
		color: #3fcf8e;
	}

	.count {
		color: #a6a6ad;
	}

	.how {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8fb3ff;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		min-height: 2rem;
	}

	@media (max-width: 639px) {
		.label-chip {
			min-height: 44px;
			padding: 0 0.65rem;
		}

		.how {
			min-height: 44px;
		}
	}
</style>
