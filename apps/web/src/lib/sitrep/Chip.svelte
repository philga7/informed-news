<script lang="ts">
	let { text, color }: { text: string; color: string } = $props();
</script>

<span style:color>{text}</span>

<style>
	span {
		font: 10px/14px var(--mono);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		white-space: nowrap;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
	}
</style>
