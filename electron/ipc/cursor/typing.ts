import { BrowserWindow } from "electron";
import {
	cursorCaptureStartTimeMs,
	isCursorCaptureActive,
	nativeCursorMonitorProcess,
} from "../state";
import type { HookKeyboardEvent } from "../types";
import { captureTypingMarker, getCursorCaptureElapsedMs, isCursorCapturePaused } from "./telemetry";

/** Fast typing needs one position every now and then, not one per key. */
export const TYPING_SAMPLE_INTERVAL_MS = 150;
const CARET_REPLY_TIMEOUT_MS = 3000;

// libuiohook key codes that put something in a text field (or remove it again).
// Shortcuts, arrows, Enter, Tab, Escape and function keys are not typing.
const TYPING_KEY_RANGES: ReadonlyArray<readonly [number, number]> = [
	[2, 14], // 1-9, 0, minus, equals, backspace
	[16, 27], // Q-P and brackets
	[30, 41], // A-L, semicolon, quote, backquote
	[43, 53], // backslash, Z-M, comma, period, slash
	[55, 55], // number pad multiply
	[57, 57], // space
	[71, 83], // number pad digits, minus, plus, decimal
	[86, 86], // extra key on ISO keyboards
	[3637, 3637], // number pad divide
];

export function isTypingKey(event: HookKeyboardEvent | null | undefined) {
	const keycode = event?.keycode;
	if (typeof keycode !== "number") return false;
	if (event?.metaKey) return false;
	// AltGr arrives as Ctrl+Alt and writes characters on many keyboards.
	if (Boolean(event?.ctrlKey) !== Boolean(event?.altKey)) return false;
	return TYPING_KEY_RANGES.some(([first, last]) => keycode >= first && keycode <= last);
}

type PendingCaret = { timeMs: number; requestedAtMs: number; captureStartMs: number };
const pendingCarets = new Map<number, PendingCaret>();
let nextRequestId = 1;
let lastRequestAtMs = Number.NEGATIVE_INFINITY;

export function resetTypingCapture() {
	pendingCarets.clear();
	lastRequestAtMs = Number.NEGATIVE_INFINITY;
}

/**
 * Notes that the user typed and asks the Windows helper where. The key itself is
 * only used to tell typing from shortcuts: it is never stored, logged or sent.
 */
export function recordTypingKey(event: HookKeyboardEvent, nowMs = Date.now()) {
	if (process.platform !== "win32" || !isCursorCaptureActive || isCursorCapturePaused()) return;
	if (!isTypingKey(event) || nowMs - lastRequestAtMs < TYPING_SAMPLE_INTERVAL_MS) return;
	// Typing in this app, such as a recording name, is not part of the demo.
	if (BrowserWindow.getFocusedWindow()) return;
	const helper = nativeCursorMonitorProcess;
	if (!helper?.stdin.writable) return;

	for (const [id, pending] of pendingCarets) {
		if (nowMs - pending.requestedAtMs > CARET_REPLY_TIMEOUT_MS) pendingCarets.delete(id);
	}
	const id = nextRequestId++;
	lastRequestAtMs = nowMs;
	pendingCarets.set(id, {
		timeMs: getCursorCaptureElapsedMs(nowMs),
		requestedAtMs: nowMs,
		captureStartMs: cursorCaptureStartTimeMs,
	});
	try {
		helper.stdin.write(`caret ${id}\n`);
	} catch {
		// The helper just stopped. Recording goes on without typing positions.
		pendingCarets.delete(id);
	}
}

/** Handles a `CARET:<id>:<left>,<top>,<width>,<height>:<method>` line. True when it was one. */
export function handleCaretLine(line: string) {
	if (!line.startsWith("CARET:")) return false;
	const id = Number(line.split(":", 2)[1]);
	const pending = pendingCarets.get(id);
	pendingCarets.delete(id);
	const match = line.match(/^CARET:\d+:(-?\d+),(-?\d+),(\d+),(\d+):[a-z]+$/);
	if (!pending || !match || !isCursorCaptureActive) return true;
	// A late reply must not land in the next recording.
	if (pending.captureStartMs !== cursorCaptureStartTimeMs) return true;
	const [left, top, width, height] = match.slice(1).map(Number);
	captureTypingMarker({ x: left + width / 2, y: top + height / 2 }, pending.timeMs);
	return true;
}
