import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	GESTURE_HOLD_MS,
	SCROLL_KEYS,
	SCROLL_KEYS_VERTICAL,
	trackUserScroll,
	type UserScroll,
} from './userScroll';

function pointer(type: string, init: { x?: number; y?: number; dx?: number; dy?: number; touch?: boolean; target?: Element } = {}): Event {
	const event = new Event(type, { bubbles: true });
	Object.assign(event, {
		clientX: init.x ?? 0,
		clientY: init.y ?? 0,
		movementX: init.dx ?? 0,
		movementY: init.dy ?? 0,
		pointerType: init.touch ? 'touch' : 'mouse',
	});
	if (init.target) Object.defineProperty(event, 'target', { value: init.target });
	return event;
}

function touchMove(x: number, y: number): Event {
	const event = new Event('touchmove');
	Object.assign(event, { touches: [{ clientX: x, clientY: y }] });
	return event;
}

function key(name: string, target?: Element): Event {
	const event = new KeyboardEvent('keydown', { key: name });
	if (target) Object.defineProperty(event, 'target', { value: target });
	return event;
}

describe('trackUserScroll (NEWS-321)', () => {
	let scroll: UserScroll | null = null;
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		scroll?.stop();
		scroll = null;
		vi.useRealTimers();
		document.body.innerHTML = '';
	});

	it('a wheel holds the gesture for GESTURE_HOLD_MS and is not a drag', () => {
		const onInput = vi.fn();
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls', onInput });
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(new Event('wheel'));
		expect(scroll.gesture).toBe(true);
		expect(scroll.pointerDrag).toBe(false);
		expect(onInput).toHaveBeenCalledWith('scroll');
		vi.advanceTimersByTime(GESTURE_HOLD_MS - 1);
		expect(scroll.gesture).toBe(true);
		vi.advanceTimersByTime(1);
		expect(scroll.gesture).toBe(false);
	});

	it('Space on a card heading opens the card: it is not a scroll (NEWS-571)', () => {
		document.body.innerHTML = '<details><summary>Card</summary></details>';
		scroll = trackUserScroll({ keys: SCROLL_KEYS, keyIgnore: 'fields' });
		window.dispatchEvent(key(' ', document.querySelector('summary')!));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(key(' ', document.body));
		expect(scroll.gesture).toBe(true);
	});

	it('hold() extends the gesture and drop() ends it at once', () => {
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.dispatchEvent(new Event('wheel'));
		vi.advanceTimersByTime(500);
		scroll.hold();
		vi.advanceTimersByTime(500);
		expect(scroll.gesture).toBe(true);
		scroll.drop();
		expect(scroll.gesture).toBe(false);
	});

	it('a short touch move is a drag; one 16px from pointerdown is a swipe', () => {
		const onInput = vi.fn();
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls', onInput });
		window.dispatchEvent(pointer('pointerdown', { x: 100, y: 100, touch: true }));
		window.dispatchEvent(touchMove(100, 110));
		expect(scroll.gesture).toBe(true);
		expect(scroll.pointerDrag).toBe(true);
		expect(onInput).toHaveBeenLastCalledWith('small');
		window.dispatchEvent(touchMove(100, 140));
		expect(scroll.pointerDrag).toBe(false);
		expect(onInput).toHaveBeenLastCalledWith('scroll');
	});

	it('a touch pointer move far enough is a swipe even with no touchmove', () => {
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.dispatchEvent(pointer('pointerdown', { x: 0, y: 0, touch: true }));
		window.dispatchEvent(pointer('pointermove', { x: 0, y: 30, dy: 30, touch: true }));
		expect(scroll.gesture).toBe(true);
		expect(scroll.pointerDrag).toBe(false);
	});

	it('a mouse move counts only while a button is down and the pointer moved', () => {
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.dispatchEvent(pointer('pointermove', { dx: 5 }));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(pointer('pointerdown'));
		window.dispatchEvent(pointer('pointermove'));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(pointer('pointermove', { dx: 3 }));
		expect(scroll.gesture).toBe(true);
		expect(scroll.pointerDrag).toBe(true);
		window.dispatchEvent(pointer('pointerup'));
		scroll.drop();
		window.dispatchEvent(pointer('pointermove', { dx: 3 }));
		expect(scroll.gesture).toBe(false);
	});

	it('a press that starts on a control never counts as a small move when controlSelector is set', () => {
		document.body.innerHTML = '<button data-tl-control>Older</button>';
		const control = document.querySelector('button') as Element;
		scroll = trackUserScroll({ keys: SCROLL_KEYS, keyIgnore: 'fields', controlSelector: '[data-tl-control]' });
		window.dispatchEvent(pointer('pointerdown', { target: control }));
		window.dispatchEvent(pointer('pointermove', { dx: 2 }));
		window.dispatchEvent(touchMove(1, 1));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(pointer('pointerup'));
		window.dispatchEvent(pointer('pointerdown'));
		window.dispatchEvent(pointer('pointermove', { dx: 2 }));
		expect(scroll.gesture).toBe(true);
	});

	it('scroll keys count; other keys and sideways arrows (vertical set) do not', () => {
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.dispatchEvent(key('a'));
		window.dispatchEvent(key('ArrowLeft'));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(key('PageDown'));
		expect(scroll.gesture).toBe(true);
	});

	it("keyIgnore 'controls' ignores a key on any control or field", () => {
		document.body.innerHTML = '<a href="#">x</a><input />';
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls' });
		window.dispatchEvent(key('ArrowDown', document.querySelector('a') as Element));
		window.dispatchEvent(key('ArrowDown', document.querySelector('input') as Element));
		expect(scroll.gesture).toBe(false);
	});

	it("keyIgnore 'fields' ignores fields, and only Space on a button or link", () => {
		document.body.innerHTML = '<button>x</button><textarea></textarea>';
		const button = document.querySelector('button') as Element;
		scroll = trackUserScroll({ keys: SCROLL_KEYS, keyIgnore: 'fields' });
		window.dispatchEvent(key(' ', button));
		window.dispatchEvent(key('ArrowDown', document.querySelector('textarea') as Element));
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(key('ArrowRight', button));
		expect(scroll.gesture).toBe(true);
	});

	it('stop() removes every listener and the timer', () => {
		const onInput = vi.fn();
		scroll = trackUserScroll({ keys: SCROLL_KEYS_VERTICAL, keyIgnore: 'controls', onInput });
		window.dispatchEvent(new Event('wheel'));
		scroll.stop();
		expect(scroll.gesture).toBe(false);
		window.dispatchEvent(new Event('wheel'));
		window.dispatchEvent(key('PageDown'));
		expect(onInput).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});
});
