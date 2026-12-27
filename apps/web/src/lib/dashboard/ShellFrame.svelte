<script lang="ts">
	import type { Snippet } from 'svelte';
	import RefreshHeader from '$lib/shell/RefreshHeader.svelte';
	import type { ShellPage } from '$lib/shell/shellNav';

	/**
	 * The shell page frame: dark page and the shared header (NEWS-340). The header's status,
	 * times and Refresh come from the shared refresh watch (NEWS-345). Signed out, the header
	 * has only the name, links and date line; a page that knows it is signed out says so (NEWS-512).
	 */
	let {
		current = null,
		signedOut = false,
		children,
	}: { current?: ShellPage | null; signedOut?: boolean; children: Snippet } = $props();
</script>

<div class="dash shell-frame">
	<RefreshHeader {current} {signedOut} />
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

	/* Content links only: the header nav keeps its own dim color (NEWS-366). Zero specificity
	   (NEWS-369), so any class rule on a content link wins. Rooted at `.shell-frame`, which only
	   this root carries: Home, the story page and Sign in have their own `.dash` roots, and a
	   global `.dash` rule would reach them after a client-side visit. */
	:global(:where(.shell-frame a:not(.shell-header a))) {
		color: #d4d4d8;
	}

	@media (max-width: 39.99rem) {
		.dash {
			padding: 1rem 0.9rem 2.5rem;
		}
	}

	/* NEWS-344: on a phone, standalone links and fold rows are 44px targets too. Links inside
	   running text keep their size. */
	@media (max-width: 39.99rem) {
		.dash :global(:is(nav, .crumbs, .note, .notice, .back) a),
		.dash :global(li > a:first-child) {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
			box-sizing: border-box;
		}

		/* A list item still, so its disclosure triangle stays. */
		.dash :global(summary) {
			min-height: 44px;
			box-sizing: border-box;
			padding-block: 0.7rem;
		}
	}
</style>
