<script lang="ts">
	/**
	 * A story's NOW summary (NEWS-508), folded to 3 lines in What's moving and the story lists and
	 * to 4 on the story page. More shows only when the text really runs past the fold at this width;
	 * it unfolds the summary in place, with Less and, in a list, a link to the story. Draws phrasing
	 * content only: the parent's own element sets the size and color.
	 */
	import type { SvelteSet } from 'svelte/reactivity';

	interface Props {
		id: string;
		title: string;
		summary: string;
		/** The word before the summary; null draws none (Quiet rows). */
		word: 'NOW' | 'FINAL' | null;
		/** Ids of the unfolded stories. The list owns it, so a row keeps its state when it is redrawn. */
		unfolded: SvelteSet<string>;
		/** Lines shown while folded. */
		lines?: number;
		/** False on the story page itself, where Open story would link to the same page. */
		storyLink?: boolean;
	}

	let { id, title, summary, word, unfolded, lines = 3, storyLink = true }: Props = $props();

	const uid = $props.id();
	const open = $derived(unfolded.has(id));
	let textEl = $state<HTMLElement | null>(null);
	let overflows = $state(false);

	// Unfolded text never overflows, so it is measured only while folded.
	$effect(() => {
		void summary;
		void word;
		void lines;
		const el = textEl;
		if (el === null || open) return;
		let watching = true;
		const measure = (): void => {
			if (watching) overflows = el.scrollHeight > el.clientHeight;
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		// A late web font can rewrap the text without changing the size of the folded box.
		void document.fonts?.ready.then(measure);
		return () => {
			watching = false;
			observer.disconnect();
		};
	});

	function toggle(): void {
		if (!unfolded.delete(id)) unfolded.add(id);
	}
</script>

<span id="{uid}-text" class="text" class:clamped={!open} style:--fold-lines={lines} data-now-text bind:this={textEl}
	>{#if word !== null}<span class="now-word">{word}</span>{' '}{/if}{summary}</span
>
{#if open || overflows}
	<span class="controls">
		<button
			type="button"
			class="toggle"
			aria-expanded={open}
			aria-controls="{uid}-text"
			aria-label="{open ? 'Less' : 'More'} on {title}"
			onclick={toggle}>{open ? 'Less' : 'More'}</button
		>
		{#if open && storyLink}
			<a class="open" href="/shell/story/{encodeURIComponent(id)}" aria-label="Open story: {title}">Open story ›</a>
		{/if}
	</span>
{/if}

<style>
	.text {
		display: block;
		overflow-wrap: anywhere;
	}

	.clamped {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: var(--fold-lines);
		line-clamp: var(--fold-lines);
		overflow: hidden;
	}

	.now-word {
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: #8b8b93;
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		margin-top: 0.15rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.toggle {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: #a1a1aa;
		cursor: pointer;
	}

	.toggle:hover {
		color: #ededed;
	}

	.open {
		color: #8fb3ff;
		text-decoration: none;
	}

	.open:hover {
		text-decoration: underline;
	}

	.toggle:focus-visible,
	.open:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	/* 44px targets on a phone, as the title link (NEWS-369). */
	@media (max-width: 39.99rem) {
		.controls {
			margin-top: 0;
		}

		.toggle {
			min-width: 44px;
			min-height: 44px;
			text-align: left;
		}

		.open {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}
	}
</style>
