import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { installClockOffset } from './testClock';

// NEWS-548: CI also runs the tests a year ahead (TEST_CLOCK_OFFSET_DAYS=366). This runs
// before each test file loads. Read without @types/node; the shell tsconfig has no Node types.
installClockOffset(
	(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
		?.TEST_CLOCK_OFFSET_DAYS,
);

// The shell tsconfig has DOM types and no @types/node. `global` is the same
// object as `globalThis` under Vitest's node runner.
const global = globalThis as typeof globalThis & { vi: typeof vi };

// Make vi available globally
global.vi = vi;

// Mock browser APIs
// A class, not an arrow mock: components call `new ResizeObserver(…)` (NEWS-508).
global.ResizeObserver = class {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
} as unknown as typeof ResizeObserver;

// Mock IntersectionObserver
global.IntersectionObserver = vi.fn().mockImplementation(() => ({
	observe: vi.fn(),
	unobserve: vi.fn(),
	disconnect: vi.fn(),
})) as unknown as typeof IntersectionObserver;

// Mock matchMedia (a `@vitest-environment node` server-render test has no window)
if (typeof window !== 'undefined') Object.defineProperty(window, 'matchMedia', {
	writable: true,
	value: vi.fn().mockImplementation((query: string) => ({
		matches: false,
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn(),
	})),
});

// Mock localStorage
const localStorageMock = {
	getItem: vi.fn(),
	setItem: vi.fn(),
	removeItem: vi.fn(),
	clear: vi.fn(),
};
global.localStorage = localStorageMock as unknown as Storage;
