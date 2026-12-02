<script lang="ts">
	import type { Snippet } from 'svelte';

	/** The shell page frame: dark page, brand header and the Home and Topics links. */
	let { current = null, children }: { current?: 'topics' | null; children: Snippet } = $props();
</script>

<div class="dash">
	<header>
		<div class="brand">
			<h1>Informed News</h1>
			<p>informed-news</p>
		</div>
		<nav>
			<a href="/shell">Home</a>
			<a href="/shell/topics" aria-current={current === 'topics' ? 'page' : undefined}>Topics</a>
		</nav>
	</header>
	{@render children()}
</div>

<style>
	.dash {
		min-height: 100vh;
		box-sizing: border-box;
		background: #14161a;
		color: #e6e2d8;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem 1.25rem;
		padding-bottom: 0.85rem;
		border-bottom: 1px solid #2c3038;
	}

	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin-right: auto;
	}

	.brand :global(h1),
	.brand p {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.brand p {
		color: #9c978c;
		font-weight: 500;
	}

	nav {
		display: flex;
		gap: 0.9rem;
	}

	nav a {
		color: #c8c3b8;
		text-decoration: none;
	}

	nav a[aria-current='page'] {
		color: #f3efe6;
	}

	.dash :global(section) {
		padding: 1.1rem 0 0.2rem;
		border-top: 1px solid #2c3038;
	}

	.dash :global(h1.page) {
		margin: 1rem 0 0;
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.dash :global(.intro) {
		margin: 0.4rem 0 0.8rem;
		color: #b7b2a6;
		max-width: 44rem;
	}

	.dash :global(.page-h2) {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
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
		color: #e6e2d8;
		background: transparent;
		border: 1px solid #3c414b;
		padding: 0.3rem 0.5rem;
	}

	.dash :global(.field input.mono) {
		font-family: var(--font-mono);
	}

	.dash :global(.field select option) {
		color: #14161a;
	}

	.dash :global(.pill) {
		font: inherit;
		font-family: var(--font-mono);
		color: #f3efe6;
		background: transparent;
		border: 1px solid #3c414b;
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
		color: #b7b2a6;
	}

	.dash :global(.back) {
		margin: 1.5rem 0 0;
	}

	.dash :global(a) {
		color: #c8c3b8;
	}
</style>
