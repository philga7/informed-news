import { apiUrl } from '$lib/api/apiUrl';

export type LessLikeThisBody =
	| { kind: 'outlet' }
	| { kind: 'subject'; name: string; keywords?: string[]; description?: string };

export function lessLikeThisUrl(articleId: string): string {
	return apiUrl(`/api/brief/stories/${encodeURIComponent(articleId)}/less-like-this`);
}

export function lessLikeThisSavedBody(name: string, created = true) {
	return { ok: true as const, created, topic: { name }, topics: [] as const };
}

export function removeSeedUrl(articleId: string): string {
	return apiUrl(`/api/brief/stories/${encodeURIComponent(articleId)}/remove`);
}

export function removeSeedSavedBody() {
	return { ok: true as const };
}

export type BriefCardFixture = {
	articleId: string;
	title: string;
	publisherDomain: string | null;
	blurred: boolean;
	filterKeywords: string[];
};

export function briefCard(overrides: Partial<BriefCardFixture> = {}): BriefCardFixture {
	return {
		articleId: 'story-1',
		title: 'Royal row deepens',
		publisherDomain: 'dailymail.co.uk',
		blurred: false,
		filterKeywords: [],
		...overrides,
	};
}

export function storyForLessLikeThis(card: BriefCardFixture): {
	title: string;
	informed_publisher_domain: string | null;
} {
	return { title: card.title, informed_publisher_domain: card.publisherDomain };
}
