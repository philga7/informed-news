<script lang="ts">
	import { storyEntryPath } from '$lib/dashboard/storyEntryLink';
	import { whenText } from './adminChecksClient';
	import { agentMessage, entriesWord, missingLinksText, type MissingLinkGroup } from './missingLinks';

	/**
	 * NEWS-547: the Checks page's box. Each story's entries with no source link, and the message
	 * that asks the agent that posted them to add the links.
	 */
	let { groups, now }: { groups: MissingLinkGroup[]; now: Date } = $props();

	const keyOf = (group: MissingLinkGroup): string => JSON.stringify([group.storyId, group.agentName]);
	let copied = $state<string | null>(null);
	/** No clipboard: the message is shown, to select by hand. */
	let shown = $state<string | null>(null);

	async function copy(group: MissingLinkGroup): Promise<void> {
		copied = null;
		shown = null;
		try {
			await navigator.clipboard.writeText(agentMessage(group));
			copied = keyOf(group);
		} catch {
			shown = keyOf(group);
		}
	}

	/** Entries come newest first, so the last one is the first that arrived. */
	function firstOne(group: MissingLinkGroup): string {
		const at = group.entries[group.entries.length - 1].receivedAt;
		const today = new Date(at).toDateString() === now.toDateString();
		return `${today ? 'today, ' : ''}${whenText(at, now)}`;
	}
</script>

{#if groups.length > 0}
	<section class="missing" aria-labelledby="missing-links-title" data-missing-links>
		<h2 id="missing-links-title">{missingLinksText(groups)}</h2>
		<p class="about">
			{groups.length === 1 && groups[0].entries.length === 1 ? 'It is' : 'They are'} still on the site. This notice goes away once the
			links are added, or after 14 days.
		</p>
		{#each groups as group (keyOf(group))}
			<div class="story">
				<h3>{group.storyTitle}</h3>
				<p class="meta">
					{entriesWord(group.entries.length)} · {group.entries.length === 1 ? 'arrived' : 'first one'}
					{firstOne(group)} · posted by {group.agentName}
				</p>
				<div class="ask">
					<button type="button" onclick={() => void copy(group)}>Copy message for {group.agentName}</button>
					<span role="status">
						{#if copied === keyOf(group)}Copied. Paste it to {group.agentName}.{:else if shown === keyOf(group)}It could not be copied. Select it below.{:else}Paste
							it to {group.agentName}, which finds the links and adds them.{/if}
					</span>
				</div>
				{#if shown === keyOf(group)}
					<textarea readonly rows="8" aria-label="Message for {group.agentName}" value={agentMessage(group)}></textarea>
				{/if}
				<ul>
					{#each group.entries as entry (entry.id)}
						{@const href = storyEntryPath(group.storyId, entry.id)}
						<li>{#if href}<a {href}>{entry.headline}</a>{:else}<span>{entry.headline}</span>{/if}</li>
					{/each}
				</ul>
			</div>
		{/each}
	</section>
{/if}

<style>
	/* The shell frame draws a top rule on every section; this is a box. */
	section.missing {
		box-sizing: border-box;
		margin: 0 0 1.125rem;
		padding: 0.875rem 0.875rem 0.25rem;
		border: 1px solid #6b5228;
		border-radius: 10px;
		background: #17130b;
		overflow-wrap: anywhere;
	}

	.missing h2 {
		margin: 0 0 0.25rem;
		font-family: var(--font-sans);
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: normal;
		text-transform: none;
		color: #e5a53d;
	}

	.about {
		margin: 0 0 0.875rem;
		font-size: 0.875rem;
		color: #c4c4ca;
	}

	.story + .story {
		margin-top: 1rem;
	}

	h3 {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 500;
	}

	.meta {
		margin: 0.125rem 0 0.625rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #a6a6ad;
	}

	.ask {
		display: flex;
		align-items: center;
		gap: 0.625rem 0.875rem;
		margin: 0 0 0.875rem;
		font-size: 0.875rem;
		color: #c4c4ca;
	}

	button {
		flex: none;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 0.875rem;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		background: transparent;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		cursor: pointer;
	}

	button:hover {
		border-color: #8b8b93;
	}

	textarea {
		box-sizing: border-box;
		width: 100%;
		margin: 0 0 0.875rem;
		padding: 0.625rem;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		border-top: 1px solid #2a2418;
	}

	li > * {
		display: flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0.25rem 0;
		font-size: 0.875rem;
	}

	li a {
		color: #8fb3ff;
		text-decoration: none;
	}

	li a:hover {
		text-decoration: underline;
	}

	@media (max-width: 39.99rem) {
		.ask {
			flex-direction: column;
			align-items: stretch;
		}

		button {
			flex: auto;
			white-space: normal;
		}
	}
</style>
