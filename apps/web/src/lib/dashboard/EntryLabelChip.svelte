<script lang="ts">
	/**
	 * The static entry label chip (NEWS-491): the words and tone from `entryLabelChip`,
	 * drawn once for the Breaking card and the claims module. The interactive chip that
	 * opens an explainer is `LabelExplainer`.
	 */
	import { entryLabelChip, type EntryLabel } from './entryLabels';

	let { label }: { label: EntryLabel } = $props();

	const chip = $derived(entryLabelChip(label));
</script>

<span class="entry-label-chip" data-tone={chip.tone}>{chip.text}</span>

<style>
	.entry-label-chip {
		font-family: var(--font-mono);
		font-size: 0.65rem;
		letter-spacing: 0.04em;
		border: 1px solid #3f3f46;
		border-radius: 4px;
		padding: 0 0.3rem;
		color: #c4c4ca;
	}

	.entry-label-chip[data-tone='green'] {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.entry-label-chip[data-tone='amber'] {
		color: #e5a53d;
		border-color: #6b5228;
	}
</style>
