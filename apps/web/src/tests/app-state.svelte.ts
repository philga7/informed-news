/**
 * A reactive stand-in for `$app/state`'s `page`, for tests where a component has to react to
 * the address changing under it (NEWS-356). `visit` is a navigation: a new URL object.
 */
let url = $state.raw(new URL('http://localhost/'));
let params = $state.raw<Record<string, string>>({});

export const page = {
	get url() {
		return url;
	},
	get params() {
		return params;
	},
	set params(next) {
		params = next;
	},
	state: {},
};

export function visit(href: string): void {
	url = new URL(href);
}
