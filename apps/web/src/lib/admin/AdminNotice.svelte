<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	/** One amber line on Home for the admin alone (NEWS-547, NEWS-551): what is wrong, and where to see it. */
	let {
		href,
		action,
		children,
		...rest
	}: { href: string; action: string; children: Snippet } & HTMLAttributes<HTMLDivElement> = $props();
</script>

<div class="notice" role="status" {...rest}>
	<span>{@render children()}</span>
	<a {href}>{action}</a>
</div>

<style>
	.notice {
		box-sizing: border-box;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin: 1rem 0 0;
		padding: 0.5rem 0.75rem;
		border: 1px solid #6b5228;
		border-radius: 8px;
		background: #17130b;
		color: #ededed;
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	span :global(strong) {
		font-weight: 600;
		color: #e5a53d;
	}

	a {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 0.875rem;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		text-decoration: none;
	}

	a:hover {
		border-color: #8b8b93;
	}

	a:focus-visible {
		outline: 2px solid #8fb3ff;
		outline-offset: 2px;
	}

	@media (max-width: 39.99rem) {
		.notice {
			flex-direction: column;
			align-items: stretch;
			gap: 0.625rem;
			margin-bottom: 0.5rem;
			padding: 0.75rem;
		}
	}
</style>
