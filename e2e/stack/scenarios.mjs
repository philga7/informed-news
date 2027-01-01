// Data scenarios for the hermetic test stack. mvp/server reads its JSON stores on
// every request, so a test can switch scenario by rewriting the data dir.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * @typedef {{ id: string, name: string, level?: string }} TopicDef
 */

/**
 * @typedef {{
 *   slug: string,
 *   title: string,
 *   domain: string,
 *   topicId: string,
 *   hours: number,
 *   body: string | null,
 *   imageBaseUrl: string | null,
 * }} ArticleInput
 */

/**
 * @typedef {{ id: string }} ArticleRef
 */

/** Must match mvp/server articleIdFromCanonicalUrl, or the store migration renames ids.
 * @param {string} canonicalUrl
 */
function articleId(canonicalUrl) {
	return createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 32);
}

/**
 * @param {Date} now
 * @param {number} hours
 */
function hoursAgo(now, hours) {
	return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
}

export const TOPIC_SCENARIO = {
	sections: [
		{ id: 'e2e-topic-grid', name: 'Energy grid', level: 'core' },
		{ id: 'e2e-topic-ports', name: 'Ports & shipping', level: 'core' },
	],
	quiet: [{ id: 'e2e-topic-space', name: 'Space launches', level: 'watch' }],
	/**
	 * NEWS-97: story card category labels use topic names (never upstream "WORLD").
	 * Owned category route slug stays `world`.
	 */
	forbiddenCardCategoryLabel: 'WORLD',
	/** Undesired topic: hides matching stories. */
	undesiredTopic: { id: 'e2e-topic-gossip', name: 'Celebrity gossip' },
	/** A seeded story, for the tests that open a card. */
	openTitle: 'Operators add battery storage before winter peak',
	/** Kept by the retired topic scoring, still in `triage.json`: no page may show it (NEWS-572). */
	oldScoredTitle: 'Substation repairs finish ahead of schedule',
};

/**
 * @param {TopicDef} def
 * @param {Date} now
 * @param {string[]} keywords
 * @param {'desired' | 'undesired'} [kind]
 */
function topic(def, now, keywords, kind = 'desired') {
	return {
		id: def.id,
		name: def.name,
		kind,
		level: kind === 'desired' ? def.level : null,
		description: `${def.name} (e2e fixture topic)`,
		keywords,
		searchQuery: kind === 'desired' ? def.name : '',
		sections: [],
		notes: '',
		createdAt: hoursAgo(now, 72),
		updatedAt: hoursAgo(now, 72),
	};
}

/**
 * @param {Date} now
 * @param {ArticleInput} input
 */
function article(now, { slug, title, domain, topicId, hours, body, imageBaseUrl }) {
	const canonicalUrl = `https://${domain}/e2e/${slug}`;
	return {
		id: articleId(canonicalUrl),
		title,
		sourceKind: 'manual',
		canonicalUrl,
		citations: [{ label: 'Publisher', url: canonicalUrl }],
		publisherUrl: canonicalUrl,
		publisherDomain: domain,
		handle: null,
		publishedAt: hoursAgo(now, hours),
		snippet: `${title}.`,
		bodyText: body,
		bodyStatus: body ? 'ok' : 'unavailable',
		publisherTitle: null,
		imageUrl: imageBaseUrl ? `${imageBaseUrl}/favicon.svg` : null,
		imageCaption: imageBaseUrl ? `${title} (e2e image)` : null,
		imageCredit: imageBaseUrl ? domain : null,
		clusterId: null,
		fetchedAt: hoursAgo(now, hours),
		classification: null,
		classifiedAt: null,
		classifyError: null,
		topicIds: [topicId],
	};
}

/**
 * One `triage.json` row. `manual` is a story added by hand; `survivor` is one the retired topic
 * scoring kept.
 * @param {Date} now
 * @param {ArticleRef} a
 * @param {string} topicId
 * @param {'manual' | 'survivor'} [stage]
 */
function kept(now, a, topicId, stage = 'manual') {
	return {
		articleId: a.id,
		status: 'kept',
		reason: null,
		stage,
		final: true,
		topicIds: [topicId],
		labels: [],
		duplicateOf: null,
		memberIds: [],
		outletCount: 1,
		significance: stage === 'manual' ? null : 0.9,
		bodyChecked: false,
		jevCalls: stage === 'manual' ? 0 : 1,
		triagedAt: hoursAgo(now, 1),
		verdict: 'approved',
		confidence: 1,
		reasonText: `Kept for topic ${topicId}.`,
		criteriaRef: `topic:${topicId}`,
	};
}

const BODY =
	'Grid operators filed updated capacity plans this week. The filing lists new battery storage, transmission upgrades and demand response programs intended to cover the winter peak.';

/**
 * @param {Date} now
 * @param {string | null} imageBaseUrl
 */
function topicsScenario(now, imageBaseUrl) {
	const [grid, ports] = TOPIC_SCENARIO.sections;
	const [space] = TOPIC_SCENARIO.quiet;

	const gridStories = [
		{ slug: 'storage', title: 'Operators add battery storage before winter peak', domain: 'gridwatch.example' },
		{ slug: 'transmission', title: 'Transmission upgrade approved for northern corridor', domain: 'utilitydive.example' },
		{ slug: 'demand', title: 'Demand response program expands to small businesses', domain: 'energynews.example' },
		{ slug: 'tariff', title: 'Regulator opens review of overnight tariffs', domain: 'powerpost.example' },
	].map((s, i) =>
		article(now, {
			slug: s.slug,
			title: s.title,
			domain: s.domain,
			topicId: grid.id,
			hours: 2 + i,
			body: i === 3 ? null : BODY,
			imageBaseUrl,
		}),
	);

	const portLead = article(now, {
		slug: 'port-strike',
		title: 'Port workers reach tentative agreement',
		domain: 'shippingtimes.example',
		topicId: ports.id,
		hours: 3,
		body: BODY,
		imageBaseUrl,
	});
	const oldScored = article(now, {
		slug: 'substation',
		title: TOPIC_SCENARIO.oldScoredTitle,
		domain: 'gridwatch.example',
		topicId: grid.id,
		hours: 4,
		body: BODY,
		imageBaseUrl: null,
	});

	const records = Object.fromEntries([
		...gridStories.map((a) => [a.id, kept(now, a, grid.id)]),
		[portLead.id, kept(now, portLead, ports.id)],
		[oldScored.id, kept(now, oldScored, grid.id, 'survivor')],
	]);

	return {
		'topics.json': {
			topics: [
				topic(grid, now, ['grid', 'battery']),
				topic(ports, now, ['port', 'shipping']),
				topic(space, now, ['launch', 'rocket']),
				topic(TOPIC_SCENARIO.undesiredTopic, now, ['celebrity', 'gossip'], 'undesired'),
			],
			updatedAt: hoursAgo(now, 72),
		},
		'articles.json': [...gridStories, portLead, oldScored],
		'triage.json': { records, updatedAt: hoursAgo(now, 1) },
		'meta.json': { lastFetchAt: hoursAgo(now, 1), lastError: null },
	};
}

function emptyScenario() {
	return {
		'articles.json': [],
		'meta.json': { lastFetchAt: null, lastError: null },
	};
}

/**
 * Replace every store file in `dataDir` with the named scenario.
 * - `topics`: the topic Brief (NEWS-88): 2 sections of stories added by hand, 1 quiet topic, and one
 *   story the retired topic scoring kept, which no page may show (NEWS-572).
 * - `empty`: no stories and no topics.
 * Files not starting with "." are removed first; the generated env file survives.
 * @param {string} dataDir
 * @param {'topics' | 'empty'} name
 * @param {{ now?: Date, imageBaseUrl?: string | null }} [options]
 */
export function writeScenario(dataDir, name, { now = new Date(), imageBaseUrl = null } = {}) {
	mkdirSync(dataDir, { recursive: true });
	for (const entry of readdirSync(dataDir)) {
		if (!entry.startsWith('.')) rmSync(path.join(dataDir, entry), { recursive: true, force: true });
	}
	const files =
		name === 'topics' ? topicsScenario(now, imageBaseUrl) : name === 'empty' ? emptyScenario() : null;
	if (!files) throw new Error(`Unknown e2e scenario: ${name}`);
	for (const [file, data] of Object.entries(files)) {
		writeFileSync(path.join(dataDir, file), `${JSON.stringify(data, null, 2)}\n`);
	}
}
