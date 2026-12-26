import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getFocusedWindow } = vi.hoisted(() => ({
	getFocusedWindow: vi.fn<() => object | null>(() => null),
}));

vi.mock("electron", () => ({
	app: { getPath: vi.fn(() => "/tmp"), setPath: vi.fn(), isReady: vi.fn(() => true) },
	BrowserWindow: { getFocusedWindow, getAllWindows: () => [] },
}));

vi.mock("../utils", () => ({
	getTelemetryPathForVideo: vi.fn(() => "/tmp/recording.cursor.json"),
	getScreen: vi.fn(() => ({
		getCursorScreenPoint: () => ({ x: 0, y: 0 }),
		// A 200% display: physical pixels are twice the logical ones.
		screenToDipPoint: ({ x, y }: { x: number; y: number }) => ({ x: x / 2, y: y / 2 }),
		getPrimaryDisplay: () => ({ scaleFactor: 2 }),
		getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1000, height: 500 } }),
		getAllDisplays: () => [{ id: 7, bounds: { x: 0, y: 0, width: 1000, height: 500 } }],
	})),
}));

import {
	setActiveCursorSamples,
	setCursorCaptureStartTimeMs,
	setIsCursorCaptureActive,
	setNativeCursorMonitorProcess,
	setSelectedSource,
} from "../state";
import {
	clearActiveCursorTelemetry,
	normalizeCursorTelemetrySamples,
	pauseCursorCapture,
	resetCursorCaptureClock,
	snapshotBrowserCursor,
} from "./telemetry";
import {
	handleCaretLine,
	isTypingKey,
	recordTypingKey,
	resetTypingCapture,
	TYPING_SAMPLE_INTERVAL_MS,
} from "./typing";

const KEY_A = 30;
const KEY_ENTER = 28;
const KEY_ESCAPE = 1;
const KEY_LEFT = 57419;
const START_MS = 1_000_000;

describe("isTypingKey", () => {
	it("accepts keys that write text", () => {
		for (const keycode of [KEY_A, 2, 11, 14, 16, 44, 57, 82])
			expect(isTypingKey({ keycode })).toBe(true);
		expect(isTypingKey({ keycode: KEY_A, shiftKey: true })).toBe(true);
		expect(isTypingKey({ keycode: KEY_A, ctrlKey: true, altKey: true })).toBe(true);
	});

	it("ignores shortcuts and keys that only move or confirm", () => {
		for (const modifier of ["ctrlKey", "altKey", "metaKey"])
			expect(isTypingKey({ keycode: KEY_A, [modifier]: true })).toBe(false);
		for (const keycode of [KEY_ENTER, KEY_ESCAPE, KEY_LEFT, 15, 42, 59])
			expect(isTypingKey({ keycode })).toBe(false);
		expect(isTypingKey(null)).toBe(false);
	});
});

describe("typing capture", () => {
	const platform = process.platform;
	const write = vi.fn();
	const typed = () =>
		snapshotBrowserCursor().filter((sample) => sample.interactionType === "typing");
	const lastId = () => Number(String(write.mock.lastCall?.[0]).trim().split(" ")[1]);

	beforeEach(() => {
		Object.defineProperty(process, "platform", { value: "win32" });
		setSelectedSource({ id: "screen:7:0", name: "Screen", display_id: "7" });
		setNativeCursorMonitorProcess({ stdin: { writable: true, write } } as never);
		resetCursorCaptureClock();
		resetTypingCapture();
		clearActiveCursorTelemetry();
		setActiveCursorSamples([]);
		setCursorCaptureStartTimeMs(START_MS);
		setIsCursorCaptureActive(true);
		getFocusedWindow.mockReturnValue(null);
	});

	afterEach(() => {
		Object.defineProperty(process, "platform", { value: platform });
		setNativeCursorMonitorProcess(null);
		setIsCursorCaptureActive(false);
		setSelectedSource(null);
		clearActiveCursorTelemetry();
		resetCursorCaptureClock();
		write.mockReset();
	});

	it("stores when and where the user typed, in physical-to-captured coordinates", () => {
		recordTypingKey({ keycode: KEY_A }, START_MS + 2000);
		expect(write).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^caret \d+\n$/));
		expect(handleCaretLine(`CARET:${lastId()}:499,240,2,20:caret`)).toBe(true);
		expect(typed()).toEqual([{ timeMs: 2000, cx: 0.25, cy: 0.25, interactionType: "typing" }]);
	});

	it("never passes the key on", () => {
		recordTypingKey({ keycode: KEY_A }, START_MS + 2000);
		handleCaretLine(`CARET:${lastId()}:500,250,0,20:caret`);
		expect(Object.keys(typed()[0]).sort()).toEqual(["cx", "cy", "interactionType", "timeMs"]);
	});

	it("asks only now and then during fast typing", () => {
		for (let at = 0; at < TYPING_SAMPLE_INTERVAL_MS; at += 20)
			recordTypingKey({ keycode: KEY_A }, START_MS + at);
		expect(write).toHaveBeenCalledTimes(1);
		recordTypingKey({ keycode: KEY_A }, START_MS + TYPING_SAMPLE_INTERVAL_MS);
		expect(write).toHaveBeenCalledTimes(2);
	});

	it("stays silent while paused, in this app's own windows and off Windows", () => {
		getFocusedWindow.mockReturnValue({});
		recordTypingKey({ keycode: KEY_A }, START_MS + 1000);
		getFocusedWindow.mockReturnValue(null);
		Object.defineProperty(process, "platform", { value: "linux" });
		recordTypingKey({ keycode: KEY_A }, START_MS + 2000);
		Object.defineProperty(process, "platform", { value: "win32" });
		pauseCursorCapture(START_MS + 2500);
		recordTypingKey({ keycode: KEY_A }, START_MS + 3000);
		expect(write).not.toHaveBeenCalled();
	});

	it("drops unknown positions, other screens and replies for an earlier recording", () => {
		recordTypingKey({ keycode: KEY_A }, START_MS + 1000);
		handleCaretLine(`CARET:${lastId()}:none`);
		recordTypingKey({ keycode: KEY_A }, START_MS + 2000);
		handleCaretLine(`CARET:${lastId()}:2500,240,2,20:caret`);
		recordTypingKey({ keycode: KEY_A }, START_MS + 3000);
		setCursorCaptureStartTimeMs(START_MS + 5000);
		handleCaretLine(`CARET:${lastId()}:500,240,2,20:caret`);
		handleCaretLine("CARET:999999:500,240,2,20:caret");
		expect(typed()).toEqual([]);
	});

	it("leaves other helper messages to the cursor monitor", () => {
		expect(handleCaretLine("STATE:text")).toBe(false);
	});

	it("survives saving and loading a recording", () => {
		const marker = { timeMs: 2000, cx: 0.25, cy: 0.25, interactionType: "typing" };
		expect(normalizeCursorTelemetrySamples([marker])).toEqual([
			expect.objectContaining(marker),
		]);
	});
});
