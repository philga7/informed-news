<script lang="ts">
	import { SPARK_HEIGHT, SPARK_WIDTH, sparkGeometry, type SparkLabel } from './sparkline';

	/**
	 * One Market quote's line (NEWS-385). The box is always there at its full size, drawn or not,
	 * so a slow or failed read never moves the card (NEWS-362). With fewer than 2 values there is no
	 * line and the box stays empty. Blue, no axes, no up or down colour, and nothing animates.
	 */
	interface Props {
		label: SparkLabel;
		days: string[];
		values: Array<number | null>;
	}

	let { label, days, values }: Props = $props();

	const geometry = $derived(sparkGeometry(days, values));
</script>

<span class="spark" data-spark-box={label} style="width: {SPARK_WIDTH}px; height: {SPARK_HEIGHT}px">
	{#if geometry !== null}
		<svg
			role="img"
			aria-label="{label} over the last {days.length} posted days"
			width={SPARK_WIDTH}
			height={SPARK_HEIGHT}
			viewBox="0 0 {SPARK_WIDTH} {SPARK_HEIGHT}"
		>
			{#each geometry.dashed as d, index (`dashed-${index}`)}
				<path {d} data-join="dashed" fill="none" stroke="#62626a" stroke-width="1" stroke-dasharray="2 2" />
			{/each}
			{#each geometry.solid as d, index (`solid-${index}`)}
				<path {d} data-join="solid" fill="none" stroke="#8fb3ff" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round" />
			{/each}
		</svg>
	{/if}
</span>

<style>
	.spark {
		display: inline-block;
		flex: none;
		vertical-align: middle;
	}

	svg {
		display: block;
		overflow: visible;
	}
</style>
