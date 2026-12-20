<script lang="ts">
	/**
	 * The footer on every page (NEWS-457; Main and PhoneLanding drawings): the two links and the
	 * line about who writes the updates. Static, so it needs no API.
	 */
</script>

<footer class="site-footer">
	<a href="/how-it-works">How this works</a>
	<a href="/how-it-works#report">Report an error</a>
	<span class="line">Updates are written by software agents and curated by one person. They can be wrong.</span>
</footer>

<style>
	.site-footer {
		box-sizing: border-box;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1.25rem;
		margin: 0;
		padding: 0.75rem 1.5rem 1.5rem;
		background: #0a0a0b;
		border-top: 1px solid #242428;
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.5;
		color: #8b8b93;
	}

	.site-footer a {
		color: #8b8b93;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		min-height: 32px;
	}

	.site-footer a:hover {
		color: #8fb3ff;
	}

	.line {
		margin-left: auto;
		min-width: 0;
	}

	@media (max-width: 39.99rem) {
		.site-footer {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.1rem;
			padding: 0.5rem 0.9rem 1.5rem;
		}

		.site-footer a {
			min-height: 44px;
		}

		.line {
			margin-left: 0;
			padding-top: 0.4rem;
		}
	}
</style>
