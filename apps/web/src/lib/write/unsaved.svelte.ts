import { beforeNavigate } from '$app/navigation';

/** The question asked before leaving with unsaved typing (NEWS-343). No drafts are kept. */
export const LEAVE_QUESTION = 'Leave this page? What you typed has not been saved.';

/**
 * Warn before leaving while `isDirty()` is true: an in-app link asks first, and closing
 * or reloading the tab gets the browser's own prompt. Call during component setup.
 */
export function warnBeforeLeaving(isDirty: () => boolean, ask: (question: string) => boolean = (q) => window.confirm(q)): void {
	beforeNavigate(({ cancel, type }) => {
		if (type === 'leave' || !isDirty()) return;
		if (!ask(LEAVE_QUESTION)) cancel();
	});
	$effect(() => {
		const onBeforeUnload = (event: BeforeUnloadEvent): void => {
			if (!isDirty()) return;
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => window.removeEventListener('beforeunload', onBeforeUnload);
	});
}
