<!--
	The shell has no error page of its own: this is the default one's words. Drawn for the admin
	area (the frame) and for the old Edit topics address, whenever the viewer is not the operator.
-->
<div class="not-found" data-admin-denied>
	<h1>404</h1>
	<p>Not Found</p>
</div>

<style>
	.not-found {
		min-height: 100vh;
		box-sizing: border-box;
		padding: 1.25rem 1.5rem;
		background: #0a0a0b;
		color: #ededed;
		font-family: var(--font-sans);
	}

	.not-found h1 {
		margin: 0;
		font-size: 1.5rem;
	}

	.not-found p {
		margin: 0.25rem 0 0;
		color: #a1a1aa;
	}
</style>
