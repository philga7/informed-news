<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import SignInForm from '$lib/dashboard/SignInForm.svelte';
	import { readViewer, signOut } from '$lib/settings/settingsClient';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { createPageAccount } from '$lib/shell/pageAccount';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { answerAsk, readAsk, type Ask, type NoAsk } from './connectClient';

	/**
	 * The page Claude's own apps open so the reader can let them in (NEWS-545, its approved
	 * drawing), at /shell/connect?request=…. It says who asks, what they can read and where the
	 * answer goes, and it has no menu: the reader is on the way back to Claude. The server checks
	 * the request; this page only carries it.
	 */
	type View =
		| { kind: 'loading' }
		| Exclude<NoAsk, { kind: 'other-account' }>
		| (Ask & { id: string; email: string })
		| { kind: 'answered' };

	let view = $state<View>({ kind: 'loading' });
	let busy = $state(false);
	let error = $state<string | null>(null);
	let heading = $state<HTMLElement>();
	const account = createPageAccount();
	const request = page.url.searchParams.get('request') ?? '';

	/** Changes what the page says, and takes focus there: the button that was pressed is gone. */
	async function show(next: View): Promise<void> {
		const first = view.kind === 'loading';
		view = next;
		error = null;
		busy = false;
		await tick();
		if (!first) heading?.focus();
	}

	async function load(): Promise<void> {
		if (request === '') return show({ kind: 'gone' });
		const viewer = await readViewer();
		if (viewer.kind === 'unavailable') return show({ kind: 'unreachable' });
		if (viewer.kind !== 'account' || viewer.id === undefined || !viewer.emailSignIn) return show({ kind: 'sign-in' });
		if (account.changed(viewer.id)) return;
		const ask = await readAsk(request);
		if (ask.kind === 'ask') return show({ ...ask, id: viewer.id, email: viewer.email });
		if (ask.kind !== 'other-account') return show(ask);
	}

	async function answer(allow: boolean): Promise<void> {
		if (busy || view.kind !== 'ask') return;
		busy = true;
		error = null;
		const result = await answerAsk(request, view.id, allow);
		if (result.kind === 'back') {
			location.assign(result.to);
			// A phone may hand the address to the Claude app and leave this page open.
			return show({ kind: 'answered' });
		}
		// Names the account that is signed in now, and asks again.
		if (result.kind === 'other-account') return load();
		if (result.kind !== 'unreachable') return show(result);
		busy = false;
		error = "That didn't go through. Try again.";
	}

	async function notYou(): Promise<void> {
		if (busy) return;
		busy = true;
		error = null;
		beginWrite();
		const done = await signOut().finally(endWrite);
		if (done) return show({ kind: 'sign-in' });
		busy = false;
		error = "Couldn't sign out. Try again.";
	}

	onMount(() => {
		void load();
		// Only a question on screen has an account behind it. Any other view stays, with whatever is being typed.
		return watchSession(() => {
			if (view.kind === 'ask') void show({ kind: 'sign-in' });
		}, account);
	});
</script>

<svelte:head>
	<title>Connect Claude · Informed News</title>
</svelte:head>

<div class="page">
	<header>informed-news</header>
	<!-- The layout has the page's one main landmark. -->
	<div class="card">
		{#if view.kind === 'loading'}
			<LoadingStatus />
		{:else if view.kind === 'ask'}
			<h1 tabindex="-1" bind:this={heading}>Let {view.app} read Informed News for you?</h1>
			<p class="who">
				Signed in as <span class="email">{view.email}</span> ·
				<button type="button" class="link" onclick={() => void notYou()}>Not you?</button>
			</p>
			<h2>{view.app} can</h2>
			<ul class="can">
				<li>Read the site's shared stories, with their labels and source links</li>
				<li>See which stories you follow</li>
			</ul>
			<h2>{view.app} can't</h2>
			<ul class="cannot">
				<li>See private stories, yours included</li>
				<li>Change anything on the site</li>
				<li>See your email or password</li>
			</ul>
			<p class="where">
				If you allow this, you go back to <strong>{view.returnsTo}</strong>. Only allow it if you just added Informed News in
				{view.app} yourself.
			</p>
			<div class="actions">
				<button type="button" class="btn primary" aria-disabled={busy ? 'true' : undefined} onclick={() => void answer(true)}
					>Allow</button
				>
				<button type="button" class="btn" aria-disabled={busy ? 'true' : undefined} onclick={() => void answer(false)}
					>Don't allow</button
				>
			</div>
			{#if error !== null}<p class="error" role="alert">{error}</p>{/if}
			<p class="foot">You can turn this off at any time in Settings.</p>
		{:else if view.kind === 'sign-in'}
			<h1 tabindex="-1" bind:this={heading}>Sign in to connect Claude</h1>
			<p>After you sign in, you choose whether Claude may read the site for you.</p>
			<SignInForm emailOnly onSignedIn={() => void load()} />
		{:else if view.kind === 'answered'}
			<h1 tabindex="-1" bind:this={heading}>Going back to Claude</h1>
			<p>If Claude doesn't open, go back to it yourself. You can close this page.</p>
		{:else if view.kind === 'gone'}
			<h1 tabindex="-1" bind:this={heading}>This request can't be used</h1>
			<p>It may have run out, or been used already. Go back to Claude and connect again.</p>
			<a class="btn" href="/shell">Go to Home</a>
		{:else if view.kind === 'not-available'}
			<h1 tabindex="-1" bind:this={heading}>Not available for this account yet</h1>
			<p>For now, only the site's operator can connect an AI assistant. Nothing was shared with Claude.</p>
			<a class="btn" href="/shell">Go to Home</a>
		{:else}
			<h1 tabindex="-1" bind:this={heading}>Can't reach the news service</h1>
			<p>Nothing was shared with Claude. Try again shortly.</p>
			<button type="button" class="btn" onclick={() => void load()}>Try again</button>
		{/if}
	</div>
</div>

<style>
	.page {
		min-height: 100vh;
		box-sizing: border-box;
		padding: 2rem;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
	}

	header {
		padding-bottom: 0.875rem;
		border-bottom: 1px solid #232328;
		font-family: var(--font-mono);
		font-size: 0.875rem;
		font-weight: 600;
	}

	.card {
		box-sizing: border-box;
		max-width: 35rem;
		margin: 2.875rem auto 0;
		padding: 1.5rem;
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
	}

	h1 {
		margin: 0 0 0.375rem;
		font-size: 1.375rem;
		font-weight: 600;
		line-height: 1.3;
	}

	h1:focus {
		outline: none;
	}

	h2 {
		margin: 0 0 0.25rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		font-weight: 500;
		color: #a1a1aa;
	}

	p {
		margin: 0 0 1rem;
		font-size: 0.9375rem;
		line-height: 1.5;
		color: #c4c4ca;
	}

	.who {
		margin-bottom: 1.125rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		line-height: 1.6;
		color: #9a9aa2;
	}

	.email {
		overflow-wrap: anywhere;
	}

	.link {
		padding: 0;
		font: inherit;
		color: #8fb3ff;
		text-decoration: underline;
		background: none;
		border: 0;
		cursor: pointer;
	}

	ul {
		list-style: none;
		margin: 0 0 1rem;
		padding: 0;
	}

	li {
		display: flex;
		gap: 0.625rem;
		padding: 0.3125rem 0;
		font-size: 0.9375rem;
		line-height: 1.45;
	}

	li::before {
		font-family: var(--font-mono);
	}

	/* The empty text after the slash keeps the mark out of a screen reader's way. */
	.can li::before {
		content: '✓' / '';
		color: #3fcf8e;
	}

	.cannot li::before {
		content: '✕' / '';
		color: #a1a1aa;
	}

	.where {
		padding: 0.75rem;
		border: 1px solid #3f3f46;
		border-radius: 8px;
		font-size: 0.875rem;
	}

	.where strong {
		font-family: var(--font-mono);
		font-weight: 600;
		color: #ededed;
	}

	.actions {
		display: flex;
		gap: 0.625rem;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 1.125rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		white-space: nowrap;
		text-decoration: none;
		color: #ededed;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		cursor: pointer;
	}

	.btn.primary {
		font-weight: 600;
		color: #0a0a0b;
		background: #8fb3ff;
		border-color: #8fb3ff;
	}

	.btn[aria-disabled='true'] {
		opacity: 0.6;
		cursor: default;
	}

	.error {
		margin: 0.75rem 0 0;
		color: #f87171;
	}

	.foot {
		margin: 0.875rem 0 0;
		font-size: 0.8125rem;
		color: #9a9aa2;
	}

	@media (max-width: 39.99rem) {
		.page {
			padding: 1rem;
		}

		.card {
			margin-top: 1.125rem;
			padding: 1rem;
		}

		.actions {
			flex-direction: column;
		}

		.btn {
			width: 100%;
		}
	}
</style>
