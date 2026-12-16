<script lang="ts" module>
	import { apiUrl } from '$lib/api/apiUrl';
	export const SIGN_IN_FAILED = 'Sign in failed. Try again.';
	export const SIGN_IN_NETWORK = "Couldn't reach the server. Try again.";
</script>

<script lang="ts">
	let { onSignedIn }: { onSignedIn: () => void } = $props();

	let email = $state('');
	let password = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);

	function errorText(body: unknown): string {
		if (typeof body === 'object' && body !== null && 'error' in body) {
			const error = (body as { error: unknown }).error;
			if (typeof error === 'string' && error.trim() !== '') return error;
		}
		return SIGN_IN_FAILED;
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || email === '' || password === '') return;
		busy = true;
		message = null;
		try {
			const response = await fetch(apiUrl('/api/login'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ email, password }),
			});
			const body: unknown = await response.json().catch(() => null);
			const refused =
				typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === false;
			if (response.ok && !refused) {
				onSignedIn();
				return;
			}
			message = errorText(body);
			password = '';
		} catch {
			message = SIGN_IN_NETWORK;
			password = '';
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={submit}>
	<label>
		Email
		<input type="email" autocomplete="email" bind:value={email} />
	</label>
	<label>
		Password
		<input type="password" autocomplete="current-password" bind:value={password} />
	</label>
	<button type="submit" disabled={busy}>Sign in</button>
	{#if message}
		<p role="alert">{message}</p>
	{/if}
</form>

<style>
	form {
		max-width: 22rem;
	}

	label {
		display: block;
		margin: 0.75rem 0;
		font-size: 0.875rem;
	}

	input {
		display: block;
		box-sizing: border-box;
		width: 100%;
		margin-top: 0.25rem;
		font: inherit;
		color: #e6e2d8;
		background: transparent;
		border: 1px solid #3c414b;
		padding: 0.3rem 0.5rem;
	}

	button {
		font: inherit;
		font-family: var(--font-mono);
		color: #f3efe6;
		background: transparent;
		border: 1px solid #3c414b;
		border-radius: 999px;
		padding: 0.2rem 0.7rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.45;
		cursor: default;
	}

	p {
		margin: 0.75rem 0 0;
		color: #b7b2a6;
	}
</style>
