<script lang="ts">
	import '$lib/fonts.css';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { shellOwnsPath } from '$lib/brief/shellPaths';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const shellPage = $derived(
		page.url.pathname === '/' || page.url.pathname === '/shell' || page.url.pathname.startsWith('/shell/'),
	);

	beforeNavigate(({ from, to, cancel }) => {
		if (!to) {
			return;
		}
		if (from && from.url.pathname === to.url.pathname) {
			return;
		}
		if (shellOwnsPath(to.url.pathname)) {
			return;
		}
		cancel();
		location.assign(to.url.href);
	});
</script>

<svelte:head>
	<title>Informed News</title>
</svelte:head>

<main class:shell-page={shellPage}>
	{@render children()}
</main>

<style>
	:global(body:has(main.shell-page)) {
		margin: 0;
	}
</style>
