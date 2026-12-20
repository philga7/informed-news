<script lang="ts">
	import { onMount } from 'svelte';
	import { ADMIN_CATEGORIES_HREF } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import AdminTopicsSection from './AdminTopicsSection.svelte';
	import { UNAVAILABLE, addCategory, readCategories, type AdminCategory } from './adminAgentsClient';

	/**
	 * The admin Categories & topics page (NEWS-465, the AdminCategories and PhoneAdmin drawings):
	 * the story categories with an Add form (the CLI's rules; no rename or delete), and today's
	 * Edit topics form, moved here unchanged.
	 */

	let categories = $state<AdminCategory[] | null>(null);
	let failed = $state(false);
	/** A 401 from any call: the session has ended. */
	let signedOut = $state(false);
	const signIn = signInHref(ADMIN_CATEGORIES_HREF);

	let id = $state('');
	let name = $state('');
	let adding = $state(false);
	let formError = $state<string | null>(null);
	/** A change went through but the list could not be read again: it may be stale. */
	let listError = $state<string | null>(null);

	async function load(): Promise<void> {
		const read = await readCategories();
		listError = null;
		if (read.kind === 'signed-out') signedOut = true;
		else if (read.kind === 'ready') {
			categories = read.categories;
			failed = false;
		} else if (categories === null) failed = true;
		else listError = UNAVAILABLE;
	}

	onMount(() => {
		void load();
	});

	async function add(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (adding) return;
		adding = true;
		formError = null;
		const result = await addCategory(id.trim(), name.trim());
		adding = false;
		if (result.kind === 'signed-out') {
			signedOut = true;
		} else if (result.kind === 'refused') {
			formError = result.message;
		} else {
			id = '';
			name = '';
			await load();
		}
	}
</script>

<div class="head">
	<h1 class="page">Categories &amp; topics</h1>
</div>

<div class="cols">
	<section class="box" aria-labelledby="categories-h">
		<h2 class="h2" id="categories-h">Story categories{categories !== null ? ` · ${categories.length}` : ''}</h2>
		{#if signedOut}
			<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
		{:else if failed}
			<p class="note">{UNAVAILABLE}</p>
		{:else if categories === null}
			<LoadingStatus />
		{:else}
			{#if listError !== null}<p class="error" role="alert" data-list-error>{listError}</p>{/if}
			<ul class="list" aria-label="Story categories">
				{#each categories as category (category.id)}
					<li class="row" data-category={category.id}>
						<span class="dim">{category.sort}</span>
						<span>{category.name} <span class="dim">{category.id}</span></span>
					</li>
				{/each}
			</ul>
			<form class="add" onsubmit={(event) => void add(event)}>
				<label class="lbl">Id<input type="text" required autocomplete="off" bind:value={id} /></label>
				<label class="lbl">Name<input type="text" required autocomplete="off" bind:value={name} /></label>
				<button type="submit" class="btn primary" aria-disabled={adding ? 'true' : undefined}>Add</button>
			</form>
			{#if formError !== null}<p class="error" role="alert">{formError}</p>{/if}
			<p class="dim small">
				Same rules as <span class="cmd">categories add</span>: lowercase-hyphen id; a name or id already in use is
				refused; it goes last. No rename or delete, as today.
			</p>
		{/if}
	</section>

	<section class="box topics-box" aria-labelledby="topics-h">
		<h2 class="h2" id="topics-h">Topics · what the Brief looks for</h2>
		<AdminTopicsSection />
	</section>
</div>

<style>
	.head {
		margin: 0 0 0.9rem;
	}

	.head :global(h1.page) {
		margin: 0;
		font-size: 1.375rem;
	}

	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
		gap: 0.875rem;
		align-items: start;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.875rem;
		min-width: 0;
	}

	.box:not(.topics-box) {
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	/* The shell frame draws a top rule on every section; these are boxes. */
	section.box {
		padding: 0.75rem 0.875rem;
		border-top: 1px solid #242428;
	}

	.h2 {
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: #8b8b93;
		margin: 0 0 0.5rem;
		font-weight: 500;
	}

	.dim {
		color: #8b8b93;
	}

	.small {
		font-size: 0.6875rem;
		margin: 0.5rem 0 0;
	}

	.cmd {
		color: #ededed;
	}

	.list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		display: grid;
		grid-template-columns: 2.5rem minmax(0, 1fr);
		gap: 0.5rem;
		padding: 0.625rem 0;
		border-top: 1px solid #1d1d21;
		overflow-wrap: anywhere;
	}

	.row:first-child {
		border-top: 0;
	}

	.add {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: flex-end;
		border-top: 1px solid #1d1d21;
		padding-top: 0.625rem;
	}

	.lbl {
		flex: 1 1 110px;
		color: #8b8b93;
	}

	.lbl input {
		display: block;
		width: 100%;
		box-sizing: border-box;
		min-height: 40px;
		margin-top: 4px;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		color: #ededed;
		padding: 0 10px;
		font: inherit;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 36px;
		padding: 0 12px;
		box-sizing: border-box;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #ededed;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		cursor: pointer;
	}

	.btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: default;
	}

	.btn.primary {
		min-height: 40px;
		background: #8fb3ff;
		border-color: #8fb3ff;
		color: #0a0a0b;
		font-weight: 600;
	}

	.error {
		margin: 0.5rem 0 0;
		color: #f87171;
		font-size: 0.875rem;
	}

	.note {
		margin: 0.5rem 0;
		color: #a1a1aa;
	}

	@media (max-width: 39.99rem) {
		.lbl input,
		.btn,
		.btn.primary {
			min-height: 44px;
		}

		.add {
			flex-direction: column;
			align-items: stretch;
		}

		.lbl {
			flex: none;
		}
	}
</style>
