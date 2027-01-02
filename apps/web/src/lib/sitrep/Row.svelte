<script lang="ts">
	import type { Snippet } from 'svelte';

	type Props = { id?: string; title: string; tease?: string; count?: number; open?: boolean; children: Snippet };
	let { id, title, tease = '', count, open = $bindable(false), children }: Props = $props();
</script>

<details {id} bind:open>
	<summary>
		<span class="words">
			<h2>{title}</h2>
			<span class="tease">{tease}</span>
		</span>
		{#if count !== undefined}<span class="count">{count}</span>{/if}
		<span class="sign" aria-hidden="true"></span>
	</summary>
	<div class="body">{@render children()}</div>
</details>

<style>
	details {
		border-top: 1px solid var(--line);
		scroll-margin-top: 12px;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 16px;
		min-height: 64px;
		padding: 12px 0;
		box-sizing: border-box;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.words {
		flex: 1 1 0;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 24px;
	}
	h2 {
		flex: 0 0 180px;
		margin: 0;
		font-size: 19px;
		line-height: 25px;
		font-weight: 600;
	}
	.tease {
		flex: 1 1 220px;
		min-width: 0;
		font-size: 13px;
		line-height: 19px;
		color: var(--text-soft);
		overflow: hidden;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	details[open] > summary .tease {
		visibility: hidden;
	}
	.count {
		flex: none;
		font: 12px/18px var(--mono);
		color: var(--text-quiet);
	}
	.sign {
		flex: none;
		width: 20px;
		text-align: center;
		font: 19px/25px var(--mono);
		color: var(--accent);
	}
	.sign::before {
		content: '+';
	}
	details[open] > summary .sign::before {
		content: '−';
	}
	.body {
		padding: 4px 0 24px;
	}
</style>
