<script lang="ts">
	import { ADMIN_CHECKS_HREF } from '$lib/shell/shellNav';
	import { missingLinksText, type MissingLinkGroup } from './missingLinks';

	/** NEWS-547: Home's one line, for the admin alone. Drawn only when an entry lacks a link. */
	let { groups }: { groups: MissingLinkGroup[] } = $props();
	const oneStory = $derived(groups.every((group) => group.storyId === groups[0]?.storyId));
</script>

{#if groups.length > 0}
	<div class="missing" role="status" data-missing-links>
		<span><strong>{missingLinksText(groups)}.</strong>{#if oneStory}{' '}{groups[0].storyTitle}{/if}</span>
		<a href={ADMIN_CHECKS_HREF}>See which</a>
	</div>
{/if}

<style>
	.missing {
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

	strong {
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
		.missing {
			flex-direction: column;
			align-items: stretch;
			gap: 0.625rem;
			margin-bottom: 0.5rem;
			padding: 0.75rem;
		}
	}
</style>
