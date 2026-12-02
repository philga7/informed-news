<script lang="ts">
	import { goto } from '$app/navigation';
	import SignInForm from '$lib/dashboard/SignInForm.svelte';
</script>

<svelte:head>
	<title>Sign in · Informed News</title>
</svelte:head>

<div class="dash">
	<header>
		<div class="brand">
			<h1>Informed News</h1>
			<p>informed-news</p>
		</div>
		<nav>
			<a href="/shell">Home</a>
			<a href="/shell/topics">Topics</a>
		</nav>
	</header>

	<section>
		<h2>Sign in</h2>
		<SignInForm onSignedIn={() => void goto('/shell')} />
	</section>
</div>

<style>
	.dash {
		min-height: 100vh;
		box-sizing: border-box;
		background: #14161a;
		color: #e6e2d8;
		font-family: var(--font-sans);
		font-size: 15px;
		line-height: 1.45;
		padding: 1.25rem 1.5rem 3rem;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem 1.25rem;
		padding-bottom: 0.85rem;
		border-bottom: 1px solid #2c3038;
	}

	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin-right: auto;
	}

	.brand :global(h1),
	.brand p {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.brand p {
		color: #9c978c;
		font-weight: 500;
	}

	nav {
		display: flex;
		gap: 0.9rem;
	}

	nav a {
		color: #c8c3b8;
		text-decoration: none;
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
