<script lang="ts">
	import { goto } from '$app/navigation';
	import { adminEditHref, ADMIN_STORIES_HREF } from '$lib/shell/shellNav';
	import '$lib/write/write.css';
	import { discardDraft, publishDraft } from './storyEditClient';

	/**
	 * The bar on an unpublished story (NEWS-522, the DraftReview drawing): only the admin gets it.
	 * Publish shows the story to everyone and starts its checks. Discard asks first.
	 */
	let {
		storyId,
		editing = false,
		beforePublish = () => true,
		onPublished,
		onDiscard = () => {},
	}: {
		storyId: string;
		/** True on the Edit page, which needs no Edit link. */
		editing?: boolean;
		/** False stops Publish, such as when something typed is not saved. */
		beforePublish?: () => boolean;
		onPublished: () => void;
		/** Called before leaving a discarded draft. */
		onDiscard?: () => void;
	} = $props();

	let asking = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function run(what: 'publish' | 'discard'): Promise<void> {
		if (busy || (what === 'publish' && !beforePublish())) return;
		busy = true;
		error = null;
		const answer = await (what === 'publish' ? publishDraft(storyId) : discardDraft(storyId));
		// Stays busy once done, until the bar goes.
		busy = answer.kind === 'done';
		if (answer.kind === 'signed-out') error = 'You are signed out. Sign in and try again.';
		else if (answer.kind === 'refused') error = answer.message;
		else if (what === 'publish') onPublished();
		else {
			onDiscard();
			await goto(ADMIN_STORIES_HREF);
		}
	}
</script>

<section class="write-page" aria-label="Draft" data-draft-bar>
	<div class="bar">
		<p><strong>Draft. Only you can see this.</strong> <span>Checks start when you publish.</span></p>
		<div class="buttons">
			{#if asking}
				<button type="button" class="btn danger" disabled={busy} onclick={() => void run('discard')}>Discard draft</button>
				<button type="button" class="btn" disabled={busy} onclick={() => (asking = false)}>Keep it</button>
			{:else}
				<button type="button" class="btn primary" disabled={busy} onclick={() => void run('publish')}>Publish</button>
				{#if !editing}<a class="btn" href={adminEditHref(storyId)}>Edit</a>{/if}
				<button type="button" class="btn" disabled={busy} onclick={() => (asking = true)}>Discard…</button>
			{/if}
		</div>
		{#if asking}<p class="ask" role="status">Discard this draft and its entries? It can’t be brought back from the site.</p>{/if}
		{#if error !== null}<p class="write-error" role="alert">{error}</p>{/if}
	</div>
</section>

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem 1rem;
		margin: 0.9rem 0;
		padding: 0.75rem 1rem;
		border: 1px solid #2b3d66;
		border-radius: 10px;
		background: #0f1420;
	}

	p {
		margin: 0;
		font-size: 0.875rem;
		color: #a6a6ad;
	}

	strong {
		font-weight: 500;
		color: #ededed;
	}

	.ask,
	.write-error {
		flex-basis: 100%;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	a.btn {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		text-decoration: none;
	}

	.btn.danger {
		color: #f87171;
		border-color: #7f1d1d;
	}
</style>
