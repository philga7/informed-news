<script lang="ts">
	import { goto } from '$app/navigation';
	import SignInForm from '$lib/dashboard/SignInForm.svelte';
	import ShellHeader from '$lib/shell/ShellHeader.svelte';
</script>

<svelte:head>
	<title>Sign in · Informed News</title>
</svelte:head>

<div class="dash">
	<ShellHeader />

	<section>
		<h2>Sign in</h2>
		<SignInForm onSignedIn={() => void goto('/shell')} />
	</section>
</div>

<style>
	.dash {
		min-height: 100vh;
		box-sizing: border-box;
		background: #0a0a0b;
		color: #e6e2d8;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	section {
		padding: 1.1rem 0 0.2rem;
		border-top: 1px solid #2c3038;
	}

	h2 {
		font-family: var(--font-mono);
		margin: 0 0 0.7rem;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #9c978c;
	}
</style>
