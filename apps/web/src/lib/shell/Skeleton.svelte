<script lang="ts">
	/**
	 * One grey placeholder shape for a loading page (NEWS-362, reused by NEWS-363). Static, with no
	 * shimmer, so there is no motion to switch off. Hidden from assistive tech: the page says
	 * "Loading…" once through LoadingStatus.
	 *
	 * - `bar`: a line of text (10px).
	 * - `title`: a heading or headline line (14px, or `height`).
	 * - `tile`: a neutral block, such as a topic tile with no name.
	 * - `box`: a boxed panel in the shell's box style; put shapes inside it.
	 */
	import type { Snippet } from 'svelte';

	let {
		kind = 'bar',
		width,
		height,
		children,
	}: {
		kind?: 'bar' | 'title' | 'tile' | 'box';
		width?: string;
		height?: string;
		children?: Snippet;
	} = $props();
</script>

{#if kind === 'box'}
	<div class="sk box" data-skeleton="box" aria-hidden="true" style:width style:height>
		{@render children?.()}
	</div>
{:else}
	<span class="sk {kind}" data-skeleton={kind} aria-hidden="true" style:width style:height></span>
{/if}

<style>
	.sk {
		display: block;
		box-sizing: border-box;
		max-width: 100%;
	}

	.bar {
		height: 10px;
		border-radius: 4px;
		background: #1c1c20;
	}

	.title {
		height: 14px;
		border-radius: 4px;
		background: #1c1c20;
	}

	.tile {
		height: 58px;
		border-radius: 8px;
		background: #18181c;
	}

	.box {
		display: flex;
		flex-direction: column;
		gap: 9px;
		min-width: 0;
		padding: 12px 14px;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}
</style>
