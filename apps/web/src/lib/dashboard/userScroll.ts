import { swipeTravelled } from './timelineClear';

/**
 * Whether a scroll came from the reader (NEWS-321). The story timeline and the
 * Weather card both clear only on the reader's own scroll, so they share these
 * listeners. Each keeps its own scroll and pagehide handling and reads
 * `gesture` and `pointerDrag` from here.
 */

/** How long a wheel, touch, key or drag still owns the scroll events that follow it. */
export const GESTURE_HOLD_MS = 700;

/** Keys that scroll the page up or down. */
export const SCROLL_KEYS_VERTICAL: ReadonlySet<string> = new Set([
	'ArrowDown',
	'ArrowUp',
	'PageDown',
	'PageUp',
	'Home',
	'End',
	' ',
]);

/** The vertical keys plus the sideways arrows. */
export const SCROLL_KEYS: ReadonlySet<string> = new Set([...SCROLL_KEYS_VERTICAL, 'ArrowLeft', 'ArrowRight']);

export type UserScrollOptions = {
	keys: ReadonlySet<string>;
	/**
	 * `controls`: a key pressed on any button, link or field is not a scroll.
	 * `fields`: a key in a field is not a scroll, and Space on a button, link or card heading presses it.
	 */
	keyIgnore: 'controls' | 'fields';
	/** A press that starts on this selector never counts as a small move. */
	controlSelector?: string;
	/** After each input that holds the gesture: a scroll (wheel, key, swipe) or a small move. */
	onInput?: (kind: 'scroll' | 'small') => void;
};

export type UserScroll = {
	/** True while a reader input owns the scroll events that follow it. */
	readonly gesture: boolean;
	/** True when the last input was a small pointer or touch move, not a scroll. */
	readonly pointerDrag: boolean;
	/** Keep the gesture for another GESTURE_HOLD_MS. */
	hold(): void;
	/** End the gesture now. */
	drop(): void;
	/** Remove every listener and the timer. */
	stop(): void;
};

export function trackUserScroll(options: UserScrollOptions): UserScroll {
	let gesture = false;
	let pointerDrag = false;
	let pointerDown = false;
	let pressedControl = false;
	let downAt: { x: number; y: number } | null = null;
	let timer: number | null = null;

	const clearTimer = (): void => {
		if (timer !== null) window.clearTimeout(timer);
		timer = null;
	};

	const hold = (): void => {
		gesture = true;
		clearTimer();
		timer = window.setTimeout(() => {
			timer = null;
			gesture = false;
		}, GESTURE_HOLD_MS);
	};

	const scrolled = (): void => {
		pointerDrag = false;
		hold();
		options.onInput?.('scroll');
	};

	const smallMove = (): void => {
		if (pressedControl) return;
		hold();
		pointerDrag = true;
		options.onInput?.('small');
	};

	const onKey = (event: KeyboardEvent): void => {
		if (!options.keys.has(event.key)) return;
		const target = event.target;
		if (target instanceof Element) {
			if (options.keyIgnore === 'controls') {
				if (target.closest('button, a, input, textarea, select')) return;
			} else {
				if (target.closest('input, textarea, select')) return;
				if (event.key === ' ' && target.closest('button, a, summary')) return;
			}
		}
		scrolled();
	};

	const onPointerDown = (event: PointerEvent): void => {
		pointerDown = true;
		pressedControl =
			options.controlSelector !== undefined &&
			event.target instanceof Element &&
			event.target.closest(options.controlSelector) !== null;
		downAt =
			Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
				? { x: event.clientX, y: event.clientY }
				: null;
	};

	const onTouchMove = (event: TouchEvent): void => {
		const point = event.touches?.[0];
		if (!point || swipeTravelled(downAt, point.clientX, point.clientY)) {
			scrolled();
			return;
		}
		smallMove();
	};

	const onPointerMove = (event: PointerEvent): void => {
		if (!pointerDown) return;
		if (event.movementX === 0 && event.movementY === 0) return;
		// A touch pointer move is a swipe once it is 16px from pointerdown, even with no touchmove.
		if (event.pointerType === 'touch' && swipeTravelled(downAt, event.clientX, event.clientY)) {
			scrolled();
			return;
		}
		smallMove();
	};

	const onPointerUp = (): void => {
		pointerDown = false;
		pressedControl = false;
		downAt = null;
	};

	window.addEventListener('wheel', scrolled, { passive: true });
	window.addEventListener('touchmove', onTouchMove, { passive: true });
	window.addEventListener('keydown', onKey);
	window.addEventListener('pointerdown', onPointerDown);
	window.addEventListener('pointermove', onPointerMove);
	window.addEventListener('pointerup', onPointerUp);
	window.addEventListener('pointercancel', onPointerUp);

	return {
		get gesture() {
			return gesture;
		},
		get pointerDrag() {
			return pointerDrag;
		},
		hold,
		drop() {
			gesture = false;
			clearTimer();
		},
		stop() {
			gesture = false;
			clearTimer();
			window.removeEventListener('wheel', scrolled);
			window.removeEventListener('touchmove', onTouchMove);
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerUp);
		},
	};
}
