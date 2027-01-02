<script lang="ts">
	import '../app.css';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();
</script>

<header>
	<nav aria-label="Main"><a href="/">Informed News</a></nav>
</header>
<main>{@render children()}</main>

<style>
	header {
		border-bottom: 1px solid var(--line);
	}
	nav,
	main {
		max-width: 1232px;
		margin: 0 auto;
		padding: 0 24px;
	}
	main {
		padding: 20px 24px 40px;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--text);
		font-weight: 600;
		text-decoration: none;
	}
</style>
