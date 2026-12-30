<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import LoadingStatus from '$lib/shell/LoadingStatus.svelte';
	import { beginWrite, endWrite } from '$lib/shell/pendingWrites';
	import { createPageAccount } from '$lib/shell/pageAccount';
	import { watchSession } from '$lib/shell/sessionRecheck';
	import { SIGN_IN_PATH, signInHref } from '$lib/shell/signInReturn';
	import { panelOn, type PanelKind, type PanelSettings } from '$lib/dashboard/homePanels';
	import AssistantKeys from './AssistantKeys.svelte';
	import {
		MIN_PASSWORD_LENGTH,
		SAVE_FAILED,
		changePassword,
		panelRows,
		passwordProblem,
		readSettings,
		readViewer,
		savePanel,
		signOut,
		type SettingsViewer,
	} from './settingsClient';

	/**
	 * The reader's Settings page at /shell/settings (NEWS-460, the Round 5 Settings drawing):
	 * Home panels saved to the account, access keys for AI assistants (NEWS-544), change password,
	 * and sign out. Each toggle saves when
	 * tapped; a failed save puts it back and says so. Morning is listed only where the server
	 * lists it (the operator's account). Reordering panels is a later idea.
	 */

	type View =
		| { kind: 'loading' }
		| { kind: 'signed-out' }
		| { kind: 'unavailable' }
		| { kind: 'no-account' }
		| { kind: 'ready'; email: string; emailSignIn: boolean };

	let view = $state<View>({ kind: 'loading' });
	/** The account's panels; null while unread or when the read failed. */
	let panels = $state<PanelSettings | null>(null);
	let panelsFailed = $state(false);
	/**
	 * Toggles whose save is out: each ignores taps until its own answer is back. They stay
	 * enabled (aria-disabled), so a keyboard user's focus is not dropped mid-save.
	 */
	let saving = $state<PanelKind[]>([]);
	/** Rows whose last save failed, each with the message beside it until its next good save. */
	let failedRows = $state<PanelKind[]>([]);

	let currentPassword = $state('');
	let newPassword = $state('');
	let changing = $state(false);
	let passwordMessage = $state<{ ok: boolean; text: string } | null>(null);

	/** A new password ends every access key, so the assistants box starts again (NEWS-544). */
	let passwordChanges = $state(0);

	let signOutFailed = $state(false);
	let signingOut = $state(false);

	const account = createPageAccount();
	const signedOut = (): boolean => view.kind === 'signed-out';

	const signIn = $derived(signInHref(`${page.url.pathname}${page.url.search}`));
	const rows = $derived(panels === null ? [] : panelRows(panels));

	function toSignIn(): void {
		location.assign(signIn);
	}

	async function toggle(kind: PanelKind, event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		if (panels === null || saving.includes(kind)) {
			// A tap while this toggle's save is out changes nothing.
			if (panels !== null) input.checked = panelOn(panels, kind);
			return;
		}
		const wanted = input.checked;
		const before = panels;
		panels = { ...panels, [kind]: wanted };
		saving = [...saving, kind];
		failedRows = failedRows.filter((k) => k !== kind);
		const result = await savePanel(kind, wanted);
		saving = saving.filter((k) => k !== kind);
		if (result.kind === 'ready') {
			panels = { ...(panels ?? before), [kind]: result.panels[kind] ?? wanted };
			return;
		}
		if (result.kind === 'signed-out') {
			toSignIn();
			return;
		}
		// Put the toggle back as it was before this tap, and say so beside it.
		panels = { ...(panels ?? before), [kind]: before[kind] ?? !wanted };
		input.checked = panelOn(before, kind);
		failedRows = [...failedRows.filter((k) => k !== kind), kind];
	}

	async function submitPassword(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (changing) return;
		const problem = passwordProblem(currentPassword, newPassword);
		if (problem !== null) {
			passwordMessage = { ok: false, text: problem };
			return;
		}
		changing = true;
		passwordMessage = null;
		// The change ends this session and starts a new one: no session check in between (NEWS-512).
		beginWrite();
		const result = await changePassword(currentPassword, newPassword).finally(endWrite);
		changing = false;
		if (result.kind === 'signed-out') {
			toSignIn();
			return;
		}
		if (result.kind === 'changed') {
			currentPassword = '';
			newPassword = '';
			passwordChanges += 1;
			passwordMessage = { ok: true, text: 'Password changed. Your other devices are signed out.' };
			return;
		}
		passwordMessage = { ok: false, text: result.message };
	}

	async function doSignOut(): Promise<void> {
		if (signingOut) return;
		signingOut = true;
		signOutFailed = false;
		if (await signOut()) {
			location.assign(SIGN_IN_PATH);
			return;
		}
		signingOut = false;
		signOutFailed = true;
	}

	async function load(): Promise<void> {
		const viewer: SettingsViewer = await readViewer();
		// NEWS-512: the session ended while this read was out.
		if (signedOut()) return;
		if (viewer.kind === 'account' && account.changed(viewer.id)) return;
		if (viewer.kind === 'no-account' && account.changed(null)) return;
		if (viewer.kind !== 'account') {
			view = viewer;
			return;
		}
		view = { kind: 'ready', email: viewer.email, emailSignIn: viewer.emailSignIn };
		const read = await readSettings();
		if (signedOut()) return;
		if (read.kind === 'signed-out') {
			view = { kind: 'signed-out' };
		} else if (read.kind === 'ready') {
			panels = read.panels;
		} else {
			panelsFailed = true;
		}
	}

	onMount(() => {
		void load();
		return watchSession(() => {
			view = { kind: 'signed-out' };
			currentPassword = '';
			newPassword = '';
			signOutFailed = false;
		}, account);
	});
</script>

<svelte:head>
	<title>Settings · Informed News</title>
</svelte:head>

<ShellFrame current="settings" signedOut={view.kind === 'signed-out'}>
	<div class="head">
		<h1 class="page">Settings</h1>
		{#if view.kind === 'ready' || view.kind === 'no-account'}
			<p class="who">
				{#if view.kind === 'ready'}<span class="email">{view.email}</span><span aria-hidden="true">{' · '}</span>{/if}<button
					type="button"
					class="link"
					aria-disabled={signingOut ? 'true' : undefined}
					onclick={() => void doSignOut()}>Sign out</button
				>
			</p>
		{/if}
	</div>
	{#if signOutFailed}
		<p class="note error" role="alert">Couldn't sign out. Try again.</p>
	{/if}

	{#if view.kind === 'loading'}
		<LoadingStatus />
	{:else if view.kind === 'signed-out'}
		<p class="note"><a href={signIn}>Sign in to change your settings</a></p>
	{:else if view.kind === 'unavailable'}
		<p class="note">data unavailable</p>
	{:else if view.kind === 'no-account'}
		<p class="note">Sign in with your email to change your settings and password.</p>
	{:else}
		<div class="box" data-settings-box="panels">
			<div class="box-head">
				<h2 class="page-h2">Home panels</h2>
				<span class="aside">saved to your account, on every device</span>
			</div>
			{#if panelsFailed}
				<p class="nothing">data unavailable</p>
			{:else if panels === null}
				<LoadingStatus />
			{:else}
				{#each rows as row (row.kind)}
					<div class="row" data-panel-row={row.kind}>
						<div class="row-text">
							<div class="row-label">{row.label}</div>
							<div class="row-note" id="panel-note-{row.kind}">{row.note}</div>
							{#if failedRows.includes(row.kind)}
								<p class="row-error" role="alert">{SAVE_FAILED}</p>
							{/if}
						</div>
						<label class="show">
							<input
								type="checkbox"
								aria-label="Show {row.label}"
								aria-describedby="panel-note-{row.kind}"
								checked={row.on}
								aria-disabled={saving.includes(row.kind) ? 'true' : undefined}
								aria-busy={saving.includes(row.kind) ? 'true' : undefined}
								onchange={(event) => void toggle(row.kind, event)}
							/>
							Show
						</label>
					</div>
				{/each}
				<p class="foot">Order is fixed for now.</p>
			{/if}
		</div>

		{#key passwordChanges}
			<AssistantKeys emailSignIn={view.emailSignIn} onSignedOut={toSignIn} />
		{/key}

		<div class="box" data-settings-box="password">
			<div class="box-head">
				<h2 class="page-h2">Change password</h2>
			</div>
			{#if view.emailSignIn}
				<form class="password" onsubmit={(event) => void submitPassword(event)} novalidate>
					<!-- For password managers: which account the new password belongs to. -->
					<input class="username" type="email" autocomplete="username" value={view.email} readonly hidden />
					<div class="fields">
						<label class="pw-field"
							>Current password<input
								type="password"
								autocomplete="current-password"
								bind:value={currentPassword}
							/></label
						>
						<label class="pw-field"
							>New password ({MIN_PASSWORD_LENGTH}+ characters)<input
								type="password"
								autocomplete="new-password"
								minlength={MIN_PASSWORD_LENGTH}
								bind:value={newPassword}
							/></label
						>
					</div>
					<div class="actions">
						<button type="submit" class="primary" aria-disabled={changing ? 'true' : undefined}>Change password</button>
						{#if passwordMessage}
							<span class="pw-msg" class:error={!passwordMessage.ok} role={passwordMessage.ok ? 'status' : 'alert'}
								>{passwordMessage.text}</span
							>
						{:else}
							<span class="pw-hint">Changing it signs out your other devices.</span>
						{/if}
					</div>
				</form>
			{:else}
				<p class="nothing">Sign in with your email to change your password.</p>
			{/if}
		</div>
	{/if}
</ShellFrame>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem 1rem;
		margin: 0 0 0.9rem;
	}

	.who {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.link {
		font: inherit;
		color: #8fb3ff;
		background: transparent;
		border: 0;
		padding: 0;
		min-height: 44px;
		cursor: pointer;
	}

	.note {
		margin: 0.6rem 0;
		color: #a1a1aa;
	}

	.note a {
		color: #ededed;
	}

	.error,
	.row-error,
	.pw-msg.error {
		color: #f87171;
	}

	.box {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0.75rem 0.875rem;
		margin: 0 0 1rem;
		max-width: 55rem;
		min-width: 0;
	}

	.box-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.25rem 0.5rem;
	}

	.box-head .page-h2 {
		margin-bottom: 0.5rem;
	}

	.aside,
	.foot,
	.pw-hint,
	.pw-msg {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
	}

	.pw-msg {
		color: #3fcf8e;
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.75rem;
		align-items: center;
		padding: 0.625rem 0;
		border-top: 1px solid #1d1d21;
	}

	.box-head + .row {
		border-top: none;
	}

	.row-label {
		font-weight: 500;
	}

	.row-note {
		font-size: 0.8125rem;
		color: #8b8b93;
	}

	.row-error {
		margin: 0.25rem 0 0;
		font-size: 0.8125rem;
	}

	.show {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		min-height: 44px;
		font-family: var(--font-mono);
		font-size: 0.8125rem;
		cursor: pointer;
	}

	.show input[aria-disabled='true'] {
		opacity: 0.6;
	}

	.show input {
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: #8fb3ff;
	}

	.foot {
		margin: 0;
		padding-top: 0.5rem;
		border-top: 1px solid #1d1d21;
	}

	.nothing {
		margin: 0.25rem 0;
		color: #a1a1aa;
	}

	.password {
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
	}

	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(13.75rem, 1fr));
		gap: 0.625rem;
	}

	.pw-field {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: #8b8b93;
		min-width: 0;
	}

	.pw-field input {
		display: block;
		width: 100%;
		box-sizing: border-box;
		min-height: 44px;
		margin-top: 0.25rem;
		padding: 0 0.625rem;
		font: inherit;
		font-size: 0.875rem;
		color: #ededed;
		background: #0a0a0b;
		border: 1px solid #3f3f46;
		border-radius: 6px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
		align-items: center;
	}

	.primary {
		font-family: var(--font-mono);
		font-size: 0.75rem;
		font-weight: 600;
		min-height: 44px;
		padding: 0 0.75rem;
		border-radius: 6px;
		border: 1px solid #8fb3ff;
		background: #8fb3ff;
		color: #0a0a0b;
		cursor: pointer;
	}

	.primary[aria-disabled='true'],
	.link[aria-disabled='true'] {
		opacity: 0.6;
		cursor: default;
	}

	/* PhoneAdmin: two fields stacked, then a full-width button. */
	@media (max-width: 39.99rem) {
		.primary {
			width: 100%;
		}
	}
</style>
