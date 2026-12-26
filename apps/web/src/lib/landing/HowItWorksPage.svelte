<script lang="ts">
	import ShellFrame from '$lib/dashboard/ShellFrame.svelte';
	import { ENTRY_LABELS, entryLabelChip, entryLabelRestsOn, type EntryLabel } from '$lib/dashboard/entryLabels';
	import { REPORT_ADDRESS } from '$lib/dashboard/reportLink';

	/**
	 * /how-it-works (NEWS-457; the Methodology and PhoneMethodology drawings). Static copy, open signed
	 * in or out. Each label row has the id `label-<value>`, the address NEWS-461's label chips link
	 * to. "Other kinds of evidence" is left out until it is written (Phil, Dec 19).
	 */
	const EXAMPLES: Record<EntryLabel, string> = {
		official_ruling: "Example: an election committee grants part of a party's request to inspect polling-station materials.",
		official: "Example: a ministry's statement that deployment orders are extended through January.",
		on_record: 'Example: a head of state posts "We don\'t need a deal."',
		reported: 'Example: two national papers separately report a committee vote.',
		single_outlet: 'Example: one broadcaster reports a cabinet order that no one else has confirmed.',
		working: 'Example: a strike is reported near a port, and who carried it out is not yet confirmed.',
		claim_no_new_evidence: 'Example: a party repeats its fraud complaints in a new letter and shows no new evidence.',
		claim_no_evidence_shown: 'Example: a lawmaker says a result was stolen and shows nothing to support it.',
	};

	const SECTIONS = [
		{ id: 'labels', label: 'How labels are set' },
		{ id: 'writers', label: 'Who writes the entries' },
		{ id: 'sources', label: 'How sources are listed' },
		{ id: 'fix', label: 'Corrections and removals' },
		{ id: 'wrong', label: 'Where it can be wrong' },
		{ id: 'report', label: 'Report an error' },
	] as const;
</script>

<svelte:head>
	<title>How this works · Informed News</title>
</svelte:head>

<ShellFrame>
	<div class="how">
		<details class="toc" open>
			<summary>On this page ▾</summary>
			<nav aria-label="On this page">
				<span class="toc-title" aria-hidden="true">ON THIS PAGE</span>
				{#each SECTIONS as section (section.id)}
					<a href="#{section.id}">{section.label}</a>
				{/each}
			</nav>
		</details>

		<article>
			<div class="intro-block">
				<h1>How this works</h1>
				<p>
					informed-news follows a small number of long-running stories. Each story is a timeline of short entries, newest
					first, with a two-or-three-sentence NOW line on where things stand. Every entry carries one label for how well what
					it says is established, and links to the sources it came from.
				</p>
			</div>

			<section id="labels">
				<h2>How labels are set</h2>
				<p>
					The label is about the evidence, not about who reported it or how many outlets repeated it. Ten outlets repeating one
					claim is still one claim. When an entry could take either of two labels, it gets the weaker one. There is no "false"
					or "debunked" label: a refutation is labelled by what refutes it, so a court ruling against a claim is an Official
					ruling.
				</p>
				<div class="rows">
					{#each ENTRY_LABELS as label (label)}
						{@const chip = entryLabelChip(label)}
						<div class="row" id="label-{label}">
							<div><span class="chip" data-tone={chip.tone}>{chip.text}</span></div>
							<div>
								<b>Rests on:</b> {entryLabelRestsOn(label)}
								<div class="example">{EXAMPLES[label]}</div>
							</div>
						</div>
					{/each}
				</div>
				<p class="small">
					Separate from labels: the Breaking and CFP lists come from outside roundups and carry those roundups' own status words
					(working, unconfirmed, confirmed). They aren't our labels.
				</p>
			</section>

			<section id="writers">
				<h2>Who writes the entries</h2>
				<p>
					One person, Phil, chooses which stories are tracked. The entries are written by AI software agents. Each story has
					its own check schedule, shown at the top of its page: twice a day at 9 AM and 9 PM Eastern, for example. At each check
					an agent searches the web for what has happened since the last check, and posts at most five entries and a new NOW
					line. If nothing new happened, it posts nothing. A quiet check is a normal result.
				</p>
				<p>
					The agents follow written house rules: post only what happened, was said on the record, or was published since the last
					check; leave out commentary with no new fact, forecasts, and anything about private people; link a source for every
					entry. Entries are published as the agents write them; no person approves each one first. Phil can correct or remove
					any entry afterwards, and a correction is always shown openly (see below).
				</p>
				<p>
					The stories the agents check come from one shared, curated catalog. The catalog is the same for every reader: you choose
					which stories to follow, and each one updates in place as new entries land.
				</p>
			</section>

			<section id="sources">
				<h2>How sources are listed</h2>
				<p>Two kinds of evidence can stand behind an entry, and they are not the same thing:</p>
				<ul>
					<li>
						<b>Artifacts</b> are primary records: court filings, rulings, executive orders, statutes, official reports,
						datasets, transcripts and other official documents.
					</li>
					<li><b>Sources</b> are secondary: news reporting about what happened.</li>
				</ul>
				<p>
					Every entry links at least one of them. Artifacts come first, in blue, and then the outlets, by name. A story's side
					panel lists its artifacts in a box of their own, just above its sources. Older entries may still link a primary
					record among their sources. Entries are written in our own words and quote at most a few words. To
					read more, follow the link. The side panel counts what the entries cite by outlet, and the Sources page lists
					every outlet cited. We count citations; we don't rate outlets.
				</p>
			</section>

			<section id="fix">
				<h2>Corrections and removals</h2>
				<p>
					Entries are never rewritten. A correction is a new entry that names the one it corrects, and both show the link. A
					removed entry or story leaves a line in its place with the date and the reason. Finished stories are closed with a
					final summary and stay readable.
				</p>
			</section>

			<section id="wrong">
				<h2>Where it can be wrong</h2>
				<ul>
					<li>An agent can misread a source, pick the wrong label or get a time wrong. A label is a judgment, not a verdict.</li>
					<li>Sources can be wrong too. A label says what an entry rests on, not that it's true.</li>
					<li>
						Coverage is narrow. Agents search the open web, so they can miss reporting behind paywalls or in other languages. A
						story is only as current as its last check.
					</li>
					<li>
						Times are when something happened. A day-only entry has no clock time. All times are stored in UTC and shown in
						your time zone.
					</li>
					<li>This is a reading tool, not an alert or emergency service.</li>
				</ul>
			</section>

			<section id="report" class="report">
				<h2>Report an error</h2>
				<p>
					Each entry has a "Report" link. It opens an email with the story and entry already filled in. Say what's wrong and,
					if you can, link a source.
				</p>
				<a class="mail" href="mailto:{REPORT_ADDRESS}">Email {REPORT_ADDRESS}</a>
			</section>
		</article>
	</div>
</ShellFrame>

<style>
	.how {
		display: flex;
		flex-wrap: wrap;
		gap: 1.75rem;
		align-items: flex-start;
		max-width: 1120px;
		margin: 1rem auto 0;
	}

	.toc {
		flex: 1 1 200px;
		max-width: 220px;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: 12px;
	}

	.toc summary {
		display: none;
	}

	.toc nav {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.toc-title {
		font-size: 11px;
		letter-spacing: 0.09em;
		color: #8b8b93;
		padding-bottom: 6px;
	}

	.toc nav a {
		min-height: 32px;
		display: flex;
		align-items: center;
		color: #ededed;
		text-decoration: none;
	}

	.toc nav a:hover {
		color: #8fb3ff;
	}

	article {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1.4rem;
	}

	article :global(h1) {
		margin: 0 0 6px;
		font-size: 30px;
		font-weight: 600;
	}

	article p,
	article ul {
		margin: 0;
		color: #c4c4ca;
	}

	article section {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0;
		border-top: 0;
	}

	article h2 {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
		color: #ededed;
	}

	ul {
		padding-left: 20px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.small {
		font-family: var(--font-mono);
		font-size: 12px;
		color: #8b8b93;
	}

	.rows {
		background: #111113;
		border: 1px solid #242428;
		border-radius: 10px;
		padding: 0 14px;
		min-width: 0;
	}

	.row {
		display: grid;
		grid-template-columns: 200px minmax(0, 1fr);
		gap: 14px;
		border-top: 1px solid #1d1d21;
		padding: 10px 0;
		min-width: 0;
		overflow-wrap: anywhere;
		scroll-margin-top: 1rem;
	}

	.row:first-child {
		border-top: none;
	}

	.row:target {
		outline: 1px solid #3a4a6b;
		outline-offset: 4px;
		border-radius: 4px;
	}

	.row b {
		color: #ededed;
	}

	.example {
		font-size: 13px;
		color: #8b8b93;
	}

	.chip {
		display: inline-block;
		font-family: var(--font-mono);
		font-size: 10px;
		border: 1px solid;
		border-radius: 4px;
		padding: 1px 5px;
		letter-spacing: 0.04em;
		white-space: normal;
		max-width: 100%;
	}

	.chip[data-tone='green'] {
		color: #3fcf8e;
		border-color: #2b6b50;
	}

	.chip[data-tone='neutral'] {
		color: #c4c4ca;
		border-color: #3f3f46;
	}

	.chip[data-tone='amber'] {
		color: #e5a53d;
		border-color: #6b5228;
	}

	.report {
		background: #111113;
		border: 1px solid #242428 !important;
		border-radius: 10px;
		padding: 12px 14px !important;
		min-width: 0;
	}

	.mail {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		box-sizing: border-box;
		padding: 0 12px;
		max-width: 100%;
		border: 1px solid #3f3f46;
		border-radius: 6px;
		font-family: var(--font-mono);
		font-size: 12px;
		color: #ededed;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	section[id] {
		scroll-margin-top: 1rem;
	}

	@media (max-width: 39.99rem) {
		.how {
			gap: 0.9rem;
			margin-top: 0.5rem;
		}

		.toc {
			flex: 1 1 100%;
			max-width: none;
			background: #111113;
			border: 1px solid #242428;
			border-radius: 10px;
			padding: 0 14px;
			box-sizing: border-box;
		}

		.toc summary {
			display: flex;
			align-items: center;
			min-height: 44px;
			cursor: pointer;
		}

		.toc-title {
			display: none;
		}

		.toc nav a {
			min-height: 44px;
		}

		article h1 {
			font-size: 24px;
		}

		article h2 {
			font-size: 18px;
		}

		article p,
		article li {
			font-size: 14px;
		}

		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
			font-size: 14px;
		}
	}
</style>
