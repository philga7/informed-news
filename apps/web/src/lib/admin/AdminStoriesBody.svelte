<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { ADMIN_NEW_STORY_HREF, ADMIN_STORIES_HREF, adminEditHref } from '$lib/shell/shellNav';
	import { signInHref } from '$lib/shell/signInReturn';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { readAgents } from './adminAgentsClient';
	import { readUsers } from './adminAccountsClient';
	import { whenText } from './adminChecksClient';
	import { storyHref } from '$lib/write/writeLoad';
	import {
		UNAVAILABLE,
		featureAction,
		filterStories,
		isViewOnly,
		readStories,
		reassignPreviewText,
		reassignStory,
		removeStory,
		setVisibility,
		storyAction,
		whoSees,
		type AdminStory,
		type SimpleAction,
		type StoryChange,
		type StoryCounts,
		type StoryFilter,
	} from './adminStoriesClient';

	/**
	 * The admin Stories page (NEWS-464, the AdminStories and PhoneAdmin drawings): filters Public,
	 * Private, Closed and Removed; a table of story, who sees it, agent, next check and followers;
	 * row actions Edit (NEWS-522), Close and More (NEWS-488's Feature on landing, Reassign with a dry
	 * run first, Make private or public, Check now, Skip, Remove with a reason). New story makes a
	 * draft; drafts sit in their own boxes above Public, and have their own filter. A reader's own private story
	 * and a removed story are view-only. No hard delete and no restore: both stay in SQL. A row is
	 * a table row on a wide screen and a card below 640px.
	 */

	let stories = $state<AdminStory[] | null>(null);
	let counts = $state<StoryCounts>({ public: 0, draft: 0, private: 0, closed: 0, removed: 0 });
	let failed = $state(false);
	let signedOut = $state(false);
	const signIn = signInHref(ADMIN_STORIES_HREF);
	let filter = $state<StoryFilter>('public');
	/** The page's error line (a refused row action, or a re-read that failed). */
	let tableError = $state<string | null>(null);
	/** Stories with a change out: their buttons ignore taps until the answer is back. */
	let busy = $state<string[]>([]);
	/** The row whose More list is open. */
	let moreOpen = $state<string | null>(null);
	let loadSeq = 0;

	type PanelKind = 'close' | 'discard' | 'reassign' | 'private' | 'remove';
	let panel = $state<{ kind: PanelKind; story: AdminStory } | null>(null);
	let panelError = $state<string | null>(null);
	let panelTrigger: HTMLElement | null = null;
	let panelBox: HTMLElement | null = $state(null);
	let summary = $state('');
	let reason = $state('');
	let target = $state('');
	let preview = $state<string | null>(null);
	let agentChoices = $state<string[] | null>(null);
	let accountChoices = $state<{ id: string; label: string }[] | null>(null);

	const FILTERS: readonly { id: StoryFilter; label: string }[] = [
		{ id: 'public', label: 'Public' },
		{ id: 'draft', label: 'Drafts' },
		{ id: 'private', label: 'Private' },
		{ id: 'closed', label: 'Closed' },
		{ id: 'removed', label: 'Removed' },
	];

	const shown = $derived(stories === null ? [] : filterStories(stories, filter));
	/** NEWS-522: drafts wait above the Public list too, each in its own box. */
	const drafts = $derived(stories === null || (filter !== 'public' && filter !== 'draft') ? [] : filterStories(stories, 'draft'));

	async function load(): Promise<void> {
		const mine = ++loadSeq;
		const read = await readStories();
		if (mine !== loadSeq) return;
		if (read.kind === 'signed-out') {
			signedOut = true;
		} else if (read.kind === 'ready') {
			stories = read.stories;
			counts = read.counts;
			failed = false;
		} else if (stories === null) {
			failed = true;
		} else {
			// A change went through but the list could not be read again: say so, it may be stale.
			tableError = UNAVAILABLE;
		}
	}

	onMount(() => {
		void load();
	});

	/** Runs one change for a story; on success reads the list again (featuring one clears another). */
	async function change(story: AdminStory, run: () => Promise<StoryChange>, inPanel = false): Promise<StoryChange | null> {
		if (busy.includes(story.id)) return null;
		busy = [...busy, story.id];
		if (inPanel) panelError = null;
		else tableError = null;
		const result = await run();
		busy = busy.filter((id) => id !== story.id);
		if (result.kind === 'signed-out') signedOut = true;
		else if (result.kind === 'refused') {
			// A panel answer lands only in the panel it was sent from; another may be open by now.
			if (!inPanel) tableError = result.message;
			else if (panel?.story.id === story.id) panelError = result.message;
		}
		return result;
	}

	async function simple(story: AdminStory, action: SimpleAction): Promise<void> {
		moreOpen = null;
		const result = await change(story, () => storyAction(story.id, action));
		if (result?.kind === 'done') await load();
	}

	/** The row's More button: where focus goes back to once a list or panel opened from it closes. */
	function moreButton(id: string): HTMLElement | null {
		return document.querySelector<HTMLElement>(`[data-story="${CSS.escape(id)}"] [data-more-button]`);
	}

	async function refocus(trigger: HTMLElement | null, id: string): Promise<void> {
		await tick();
		if (trigger?.isConnected) trigger.focus();
		else moreButton(id)?.focus();
	}

	async function openPanel(kind: PanelKind, story: AdminStory, trigger: HTMLElement | null): Promise<void> {
		if (busy.includes(story.id)) return;
		// A panel opened from the More list goes back to the row's More button (the list closes).
		const fromMore = moreOpen === story.id;
		moreOpen = null;
		panelTrigger = fromMore ? moreButton(story.id) : trigger;
		panel = { kind, story };
		panelError = null;
		tableError = null;
		summary = '';
		reason = '';
		target = '';
		preview = null;
		// Read the picker's list each time, so an agent turned off or an account disabled since shows current.
		if (kind === 'reassign') {
			agentChoices = null;
			void loadAgents(story.id);
		}
		if (kind === 'private') {
			accountChoices = null;
			void loadAccounts(story.id);
		}
		await tick();
		panelBox?.scrollIntoView?.({ block: 'nearest' });
		panelBox?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
	}

	async function closePanel(): Promise<void> {
		if (panel === null) return;
		const { id } = panel.story;
		// Not while its change is out: the answer belongs to this panel.
		if (busy.includes(id)) return;
		panel = null;
		panelError = null;
		const trigger = panelTrigger;
		panelTrigger = null;
		await refocus(trigger, id);
	}

	/** A failed read shows in the panel that asked, in place of the loading line. */
	let choicesFailed = $state(false);

	async function loadAgents(id: string): Promise<void> {
		choicesFailed = false;
		const read = await readAgents();
		if (read.kind === 'ready') agentChoices = read.agents.filter((agent) => agent.enabled).map((agent) => agent.name);
		else if (panel?.kind === 'reassign' && panel.story.id === id) choicesFailed = true;
	}

	async function loadAccounts(id: string): Promise<void> {
		choicesFailed = false;
		const read = await readUsers();
		if (read.kind === 'ready') {
			accountChoices = read.users
				.filter((user) => user.disabledAt === null)
				.map((user) => ({ id: user.id, label: user.displayName.trim() === '' ? user.email : `${user.displayName} (${user.email})` }));
		} else if (panel?.kind === 'private' && panel.story.id === id) choicesFailed = true;
	}

	/** After a panel's change: close it (only if it is still the one open), read the list, refocus. */
	async function finish(story: AdminStory, result: StoryChange | null): Promise<void> {
		if (result?.kind !== 'done') return;
		const mine = panel?.story.id === story.id;
		const trigger = mine ? panelTrigger : null;
		if (mine) {
			panel = null;
			panelTrigger = null;
		}
		await load();
		if (mine) await refocus(trigger, story.id);
	}

	async function submitClose(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (panel === null) return;
		const { story } = panel;
		const text = summary.trim();
		await finish(story, await change(story, () => storyAction(story.id, 'close', text === '' ? {} : { summary: text }), true));
	}

	async function runPreview(): Promise<void> {
		if (panel === null) return;
		const { story } = panel;
		if (target === '') {
			panelError = 'Choose an agent.';
			return;
		}
		const previewed = target;
		const result = await change(story, () => reassignStory(story.id, previewed, true), true);
		// Only a dry run for the agent still chosen, in the panel still open, unlocks Reassign.
		if (result?.kind === 'done' && result.reassign && target === previewed && panel?.story.id === story.id) {
			preview = reassignPreviewText(result.reassign);
		}
	}

	async function submitReassign(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (panel === null || preview === null) return;
		const { story } = panel;
		await finish(story, await change(story, () => reassignStory(story.id, target, false), true));
	}

	async function submitPrivate(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (panel === null) return;
		const { story } = panel;
		if (target === '') {
			panelError = 'Choose an account.';
			return;
		}
		await finish(story, await change(story, () => setVisibility(story.id, target), true));
	}

	async function makePublic(story: AdminStory): Promise<void> {
		moreOpen = null;
		const result = await change(story, () => setVisibility(story.id, null));
		if (result?.kind === 'done') await load();
	}

	async function submitRemove(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (panel === null) return;
		const { story } = panel;
		const text = reason.trim();
		if (text === '') {
			panelError = 'Give a reason: readers see it in the story’s place.';
			return;
		}
		await finish(story, await change(story, () => removeStory(story.id, text), true));
	}

	async function submitDiscard(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (panel === null) return;
		const { story } = panel;
		await finish(story, await change(story, () => removeStory(story.id, 'Draft discarded'), true));
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		if (panel !== null) void closePanel();
		else if (moreOpen !== null) {
			const id = moreOpen;
			moreOpen = null;
			void refocus(null, id);
		}
	}

	function nextCheckText(story: AdminStory): string {
		if (story.status === 'closed') return 'closed';
		return story.nextCheckAt === null ? 'none' : whenText(story.nextCheckAt, new Date());
	}

	const PANEL_TITLE: Record<PanelKind, string> = {
		close: 'Close',
		reassign: 'Reassign',
		private: 'Make private:',
		remove: 'Remove',
		discard: 'Discard',
	};
</script>

<svelte:window onkeydown={onKeydown} />

<div class="head">
	<h1 class="page">Stories</h1>
	{#if stories !== null}<span class="count">{stories.length} {stories.length === 1 ? 'story' : 'stories'}</span>{/if}
	<a class="btn primary new-story" href={ADMIN_NEW_STORY_HREF}>New story</a>
</div>

{#if signedOut}
	<p class="note">You are signed out. <a href={signIn}>Sign in</a> and try again.</p>
{:else if failed}
	<p class="note">{UNAVAILABLE}</p>
{:else if stories === null}
	<LoadingStatus />
{:else}
	<div class="filters" role="group" aria-label="Filter stories">
		{#each FILTERS as option (option.id)}
			<button
				type="button"
				class="filter"
				aria-pressed={filter === option.id ? 'true' : 'false'}
				onclick={() => {
					filter = option.id;
					moreOpen = null;
				}}>{option.label} <span class="n">{counts[option.id]}</span></button
			>
		{/each}
	</div>

	{#if panel !== null}
		{@const story = panel.story}
		<section class="box panel" aria-label={`${PANEL_TITLE[panel.kind]} ${story.title}`} bind:this={panelBox} data-panel={panel.kind}>
			<h2 class="h2">{PANEL_TITLE[panel.kind]} <span class="panel-title">{story.title}</span></h2>
			{#if panel.kind === 'close'}
				<form class="panel-form" onsubmit={(event) => void submitClose(event)}>
					<label class="lbl"
						>Closing summary (optional; needed when the story has no NOW line)<input
							type="text"
							maxlength="500"
							autocomplete="off"
							bind:value={summary}
						/></label
					>
					<div class="panel-actions">
						<button type="submit" class="btn primary" aria-disabled={busy.includes(story.id) ? 'true' : undefined}>Close story</button>
						<button type="button" class="btn" onclick={() => void closePanel()}>Cancel</button>
					</div>
				</form>
			{:else if panel.kind === 'reassign'}
				<form class="panel-form" onsubmit={(event) => void submitReassign(event)}>
					{#if agentChoices === null}
						{#if choicesFailed}<p class="error" role="alert">{UNAVAILABLE}</p>{:else}<LoadingStatus />{/if}
					{:else}
						<label class="lbl"
							>To agent<select
								bind:value={target}
								disabled={busy.includes(story.id)}
								onchange={() => {
									preview = null;
								}}
							>
								<option value="">Choose an agent</option>
								{#each agentChoices.filter((name) => name !== story.agent?.name) as name (name)}
									<option value={name}>{name}</option>
								{/each}
							</select></label
						>
					{/if}
					{#if preview !== null}<p class="preview" role="status">{preview}</p>{/if}
					<div class="panel-actions">
						<button type="button" class="btn" aria-disabled={busy.includes(story.id) ? 'true' : undefined} onclick={() => void runPreview()}
							>Preview</button
						>
						<button
							type="submit"
							class="btn primary"
							aria-disabled={preview === null || busy.includes(story.id) ? 'true' : undefined}>Reassign</button
						>
						<button type="button" class="btn" onclick={() => void closePanel()}>Cancel</button>
					</div>
				</form>
			{:else if panel.kind === 'private'}
				<form class="panel-form" onsubmit={(event) => void submitPrivate(event)}>
					{#if accountChoices === null}
						{#if choicesFailed}<p class="error" role="alert">{UNAVAILABLE}</p>{:else}<LoadingStatus />{/if}
					{:else}
						<label class="lbl"
							>Private to<select bind:value={target} disabled={busy.includes(story.id)}>
								<option value="">Choose an account</option>
								{#each accountChoices as account (account.id)}
									<option value={account.id}>{account.label}</option>
								{/each}
							</select></label
						>
					{/if}
					<div class="panel-actions">
						<button type="submit" class="btn primary" aria-disabled={busy.includes(story.id) ? 'true' : undefined}>Make private</button>
						<button type="button" class="btn" onclick={() => void closePanel()}>Cancel</button>
					</div>
				</form>
			{:else if panel.kind === 'discard'}
				<form class="panel-form" onsubmit={(event) => void submitDiscard(event)}>
					<p class="preview">Discard this draft and its entries? It can’t be brought back from the site.</p>
					<div class="panel-actions">
						<button type="submit" class="btn danger" aria-disabled={busy.includes(story.id) ? 'true' : undefined}>Discard draft</button>
						<button type="button" class="btn" onclick={() => void closePanel()}>Keep it</button>
					</div>
				</form>
			{:else}
				<form class="panel-form" onsubmit={(event) => void submitRemove(event)}>
					<label class="lbl"
						>Reason (readers see it in the story’s place)<textarea rows="2" maxlength="500" bind:value={reason}></textarea></label
					>
					<div class="panel-actions">
						<button type="submit" class="btn danger" aria-disabled={busy.includes(story.id) ? 'true' : undefined}>Remove story</button>
						<button type="button" class="btn" onclick={() => void closePanel()}>Cancel</button>
					</div>
				</form>
			{/if}
			{#if panelError !== null}<p class="error" role="alert">{panelError}</p>{/if}
		</section>
	{/if}

	{#if tableError !== null}<p class="error" role="alert">{tableError}</p>{/if}
	{#each drafts as story (story.id)}
		<section class="box draft" aria-label={`Draft ${story.title}`} data-story={story.id}>
			<div class="draft-text">
				<span class="title">{story.title}{' '}<span class="chip b">DRAFT</span></span>
				<span class="sub">Only you see it · checks start when you publish</span>
			</div>
			<div class="panel-actions">
				<a class="btn primary" href={storyHref(story.id)} aria-label={`Review ${story.title}`}>Review</a>
				<a class="btn" href={adminEditHref(story.id)} aria-label={`Edit ${story.title}`}>Edit</a>
				<button
					type="button"
					class="btn"
					data-more-button
					aria-label={`Discard ${story.title}`}
					aria-disabled={busy.includes(story.id) ? 'true' : undefined}
					onclick={(event) => void openPanel('discard', story, event.currentTarget)}>Discard…</button
				>
			</div>
		</section>
	{/each}
	{#if filter === 'draft'}
		{#if drafts.length === 0}<p class="note">No drafts. New story makes one.</p>{/if}
	{:else}
	<section class="box table-box" aria-label="Stories">
		<div class="scroll">
			<div class="table" role="table" aria-label="Stories">
				<div class="tr th" role="row">
					<span role="columnheader" class="c-story">Story</span>
					<span role="columnheader" class="c-who">Who sees it</span>
					<span role="columnheader" class="c-agent">Checked by</span>
					<span role="columnheader" class="c-next">Next check</span>
					<span role="columnheader" class="c-follow">Followers</span>
					<span role="columnheader" class="c-actions"><span class="sr">Actions</span></span>
				</div>
				{#each shown as story (story.id)}
					{@const landing = featureAction(story)}
					{@const isBusy = busy.includes(story.id)}
					<div class="tr" class:dim={story.removed !== null || story.status === 'closed'} role="row" data-story={story.id}>
						<span role="cell" class="c-story"
							><span class="title"
								>{story.title}{#if story.featured}{' '}<span class="chip g">FEATURED</span>{/if}</span
							><span class="sub"
								>{story.id}{story.role === 'branch' ? ' · branch' : story.branches > 0 ? ` · ${story.branches} branches` : ''}{story.status ===
								'closed'
									? ' · closed'
									: ''}</span
							>{#if story.removed !== null}<span class="sub removed">Removed: {story.removed.reason}</span>{/if}</span
						>
						<span role="cell" class="c-who">{whoSees(story)}</span>
						<span role="cell" class="c-agent"
							><span class="phone-lbl">checked by</span>{story.agent?.name ?? (story.readerWritten ? 'a reader' : 'none')}</span
						>
						<span role="cell" class="c-next"><span class="phone-lbl">next check</span>{nextCheckText(story)}</span>
						<span role="cell" class="c-follow"><span class="phone-lbl">followers</span>{story.followers}</span>
						<span role="cell" class="c-actions">
							{#if isViewOnly(story)}
								<span class="mine">view only</span>
							{:else}
								{#if story.visibility === 'shared'}
									<a class="btn" href={adminEditHref(story.id)} aria-label={`Edit ${story.title}`}>Edit</a>
								{/if}
								{#if story.status !== 'closed'}
									<button
										type="button"
										class="btn"
										aria-label={`Close ${story.title}`}
										aria-disabled={isBusy ? 'true' : undefined}
										onclick={(event) => void openPanel('close', story, event.currentTarget)}>Close</button
									>
								{/if}
								<button
									type="button"
									class="btn"
									data-more-button
									aria-label={`More actions for ${story.title}`}
									aria-expanded={moreOpen === story.id ? 'true' : 'false'}
									onclick={() => {
										moreOpen = moreOpen === story.id ? null : story.id;
									}}>More</button
								>
								{#if moreOpen === story.id}
									<span class="more" data-more>
										{#if landing !== null}
											<button
												type="button"
												class="btn"
												class:on={story.featured}
												data-feature
												aria-label={`${landing.label}: ${story.title}`}
												aria-disabled={isBusy ? 'true' : undefined}
												onclick={() => void simple(story, landing.action)}>{landing.label}</button
											>
										{/if}
										<button
											type="button"
											class="btn"
											aria-label={`Reassign ${story.title}`}
											aria-disabled={isBusy ? 'true' : undefined}
											onclick={(event) => void openPanel('reassign', story, event.currentTarget)}>Reassign</button
										>
										{#if story.visibility === 'shared'}
											<button type="button" class="btn" onclick={(event) => void openPanel('private', story, event.currentTarget)}
												>Make private…</button
											>
										{:else}
											<button type="button" class="btn" aria-disabled={isBusy ? 'true' : undefined} onclick={() => void makePublic(story)}
												>Make public</button
											>
										{/if}
										{#if story.status !== 'closed'}
											<button type="button" class="btn" aria-disabled={isBusy ? 'true' : undefined} onclick={() => void simple(story, 'check-now')}
												>Check now</button
											>
											<button type="button" class="btn" aria-disabled={isBusy ? 'true' : undefined} onclick={() => void simple(story, 'skip')}
												>Skip next check</button
											>
										{/if}
										<button type="button" class="btn danger" onclick={(event) => void openPanel('remove', story, event.currentTarget)}
											>Remove…</button
										>
									</span>
								{/if}
							{/if}
						</span>
					</div>
				{/each}
			</div>
			{#if shown.length === 0}
				<p class="empty">No stories here.</p>
			{/if}
		</div>
		<p class="cli">There is no hard delete and no restore from the site: both stay in SQL.</p>
	</section>
	{/if}
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem 1rem;
		margin: 0 0 0.9rem;
	}

	.head :global(h1.page) {
		margin: 0;
		font-size: 1.375rem;
	}

	.count,
	.phone-lbl,
	.sub,
	.mine {
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		color: #8b8b93;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
		margin: 0 0 0.75rem;
	}

	.filter {
		min-height: 36px;
		padding: 0 12px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #c4c4ca;
		background: transparent;
		border: 1px solid #3f3f46;
		border-radius: 999px;
		cursor: pointer;
	}

	.filter[aria-pressed='true'] {
		color: #ededed;
		background: #1d1d21;
		border-color: #71717a;
	}

	.filter .n {
		color: #8b8b93;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.875rem;
		margin: 0 0 0.875rem;
		min-width: 0;
	}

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
		overflow-wrap: anywhere;
	}

	.panel-title {
		color: #ededed;
		text-transform: none;
		letter-spacing: 0;
	}

	.panel-form {
		display: grid;
		gap: 0.625rem;
	}

	.lbl {
		display: grid;
		gap: 4px;
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		color: #8b8b93;
	}

	.lbl input,
	.lbl select,
	.lbl textarea {
		min-height: 36px;
		box-sizing: border-box;
		width: 100%;
		max-width: 32rem;
		padding: 6px 10px;
		font: inherit;
		font-size: 0.8125rem;
		color: #ededed;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
	}

	.panel-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
	}

	.preview {
		margin: 0;
		font-size: 0.8125rem;
		color: #ededed;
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
		white-space: nowrap;
	}

	.btn.primary {
		background: #ededed;
		color: #0a0a0b;
		border-color: #ededed;
	}

	.btn.danger {
		color: #f87171;
		border-color: #7f1d1d;
	}

	.btn.on {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: default;
	}

	.error {
		margin: 0.5rem 0;
		color: #f87171;
		font-size: 0.875rem;
	}

	.note {
		margin: 0.75rem 0;
		color: #a1a1aa;
	}

	.empty {
		margin: 0;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
		color: #8b8b93;
	}

	section.table-box {
		padding: 0;
	}

	.scroll {
		overflow-x: auto;
	}

	.table {
		min-width: 860px;
		font-family: var(--font-mono);
		font-size: 0.75rem;
	}

	.tr {
		display: grid;
		grid-template-columns: minmax(0, 2.2fr) minmax(0, 1fr) minmax(0, 1fr) 7.5rem 4.5rem minmax(0, 2.6fr);
		align-items: center;
		gap: 0 0.5rem;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
	}

	.tr.th {
		border-top: 0;
		color: #8b8b93;
		font-weight: 500;
	}

	.tr.dim {
		color: #a1a1aa;
	}

	.c-story {
		display: grid;
		gap: 2px;
		overflow-wrap: anywhere;
	}

	.title {
		font-family: var(--font-sans);
		font-size: 0.8125rem;
	}

	.removed {
		color: #c4c4ca;
	}

	.c-who,
	.c-agent {
		overflow-wrap: anywhere;
	}

	.c-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.375rem;
	}

	.more {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.375rem;
		flex-basis: 100%;
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.chip {
		font-family: var(--font-mono);
		font-size: 0.625rem;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: nowrap;
	}

	.chip.b {
		color: #8fb3ff;
		border-color: #2b3d66;
	}

	a.btn {
		text-decoration: none;
	}

	.new-story {
		margin-left: auto;
	}

	section.draft {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		border-color: #2b3d66;
	}

	.draft-text {
		display: grid;
		gap: 4px;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.chip.g {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.phone-lbl {
		display: none;
	}

	.cli {
		margin: 0;
		padding: 0.625rem 0.875rem;
		border-top: 1px solid #1d1d21;
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		color: #8b8b93;
	}

	/* PhoneAdmin: one card per story, the actions 44px buttons that wrap. */
	@media (max-width: 39.99rem) {
		.btn,
		.filter {
			min-height: 44px;
		}

		section.table-box {
			background: transparent;
			border: 0;
		}

		.table {
			min-width: 0;
		}

		.tr.th {
			display: none;
		}

		.tr {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'story story'
				'who follow'
				'agent next'
				'actions actions';
			gap: 0.5rem 0.375rem;
			margin: 0 0 0.75rem;
			padding: 0.75rem 0.875rem;
			background: #111113;
			border: 1px solid #242428;
			border-radius: 10px;
		}

		.c-story {
			grid-area: story;
		}

		.c-who {
			grid-area: who;
		}

		.c-follow {
			grid-area: follow;
			justify-self: end;
		}

		.c-agent {
			grid-area: agent;
		}

		.c-next {
			grid-area: next;
			justify-self: end;
		}

		.c-agent,
		.c-next,
		.c-follow {
			font-size: 0.6875rem;
			color: #8b8b93;
		}

		.phone-lbl {
			display: inline;
			margin-right: 0.25em;
		}

		.c-actions {
			grid-area: actions;
			justify-content: flex-start;
		}

		.c-actions .btn {
			flex: 1 1 auto;
			white-space: normal;
		}

		.more {
			justify-content: flex-start;
		}

		.cli {
			border: 1px solid #242428;
			border-radius: 10px;
			background: #111113;
		}
	}
</style>
