import { render } from '@testing-library/svelte';

/** Test helper: open every card on the page (NEWS-571), as a reader would one by one. */
export function openCards(root: ParentNode = document): void {
	for (const card of root.querySelectorAll('details')) card.open = true;
}

/** `render`, with every card open after it and after each rerender, for tests of what is inside. */
export const renderOpen = ((...args: Parameters<typeof render>) => {
	const view = render(...args);
	openCards();
	return {
		...view,
		rerender: async (props: Parameters<typeof view.rerender>[0]) => {
			await view.rerender(props);
			openCards();
		},
	};
}) as typeof render;
