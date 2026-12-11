/**
 * A reactive stand-in for `$app/state`'s `page`, for tests where a component has to react to
 * the address changing under it (NEWS-356). `visit` is a navigation: a new URL object.
 */
let url = $state.raw(new URL('http://localhost/'));

export const page = {
	get url() {
		return url;
	},
	params: {} as Record<string, string>,
	state: {},
};

export function visit(href: string): void {
	url = new URL(href);
}
