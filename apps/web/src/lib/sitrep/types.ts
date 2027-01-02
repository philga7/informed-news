/** Evidence labels. A label says what an entry rests on; it is never a verdict. */
export const LABELS = [
	'Official ruling',
	'Official',
	'On record',
	'Reported',
	'Working',
	'Single outlet',
	'Claim · no new evidence',
	'Claim · no evidence shown',
] as const;
export type Label = (typeof LABELS)[number];

export const STATUSES = ['developing', 'active', 'stalled', 'waiting'] as const;
export type Status = (typeof STATUSES)[number];

/** Colors with a meaning in Ledger: good or settled, to watch, harm, plain. */
export const TONES = ['green', 'amber', 'red', 'blue', 'plain'] as const;
export type Tone = (typeof TONES)[number];

/**
 * The large visual that opens a story page. It is stored with the story, so a new story
 * needs data and no code. A part with a `key` opens the entries that carry that key.
 */
export type Lead = MapLead | ConnectionsLead | StepsLead | NumberLead;

export type MapLead = {
	kind: 'map';
	/** West, south, east, north, in degrees. */
	view: [number, number, number, number];
	/** Countries drawn bright, by their Natural Earth name. */
	focus: string[];
	places: { key: string; name: string; note?: string; lon: number; lat: number; side: 'left' | 'right'; tone: Tone }[];
};

export type ConnectionsLead = {
	kind: 'connections';
	center: { name: string; note: string };
	/** Placed around the center in this order, from the top left, clockwise. */
	nodes: { key: string; name: string; note: string; tone: Tone }[];
	/** From one node to another, or to the center when `to` is left out. */
	links: { from: string; to?: string; tone: Tone; ended?: boolean }[];
};

export type Step = { key: string; name: string; note: string; state: 'done' | 'open' };
export type StepsLead = {
	kind: 'steps';
	/** Separate starts that join at the first step. */
	starts: Step[];
	steps: Step[];
	/** A related case that runs beside this one. */
	beside?: { key: string; name: string; note: string };
};

export type NumberLead = {
	kind: 'number';
	value: string;
	name: string;
	unit: string;
	/** Oldest first. `low` and `high` are the same for a single value. */
	levels: { low: number; high: number; key?: string; date?: string; note?: string }[];
	projected?: { value: number; note: string };
};

export type Source = { name: string; url: string | null };

export type Entry = {
	id: string;
	/** Calendar days, YYYY-MM-DD. */
	day: string;
	until: string | null;
	label: Label;
	headline: string;
	body: string | null;
	/** Keys of the parts of the lead visual this entry belongs to. */
	parts: string[];
	sources: Source[];
};

export type Point = { text: string; label: Label | null; entries: string[] };
export type Figure = { value: string; name: string; source: string; url: string | null; asOf: string };
export type NextDate = { day: string; until: string | null; text: string };
export type RecordLink = { title: string; issuer: string; url: string; day: string | null };

export type Story = {
	slug: string;
	title: string;
	status: Status;
	lead: Lead;
	/** Where it stands. `byAi` is when AI wrote it, or null when a person did. */
	standing: { points: Point[]; byAi: string | null };
	checkedAt: string;
	nextCheckAt: string | null;
	figures: Figure[];
	dates: NextDate[];
	records: RecordLink[];
	/** Newest first. */
	entries: Entry[];
};

export type StoryCard = {
	slug: string;
	title: string;
	status: Status;
	checkedAt: string;
	latest: Pick<Entry, 'day' | 'label' | 'headline'>;
};

/** A map lead as drawn: SVG paths in a 760 by 430 box, and each place in percent of it. */
export type DrawnMap = { land: string; focus: string; places: { key: string; x: number; y: number }[] };
