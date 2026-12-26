import { describe, expect, it } from "vitest";
import type { CursorTelemetryPoint } from "../types";
import { detectTypingCandidates, TYPING_HOLD_MS, type TypingMarker } from "./typingCandidates";
import { buildInteractionZoomSuggestions } from "./zoomSuggestionUtils";

const TOTAL_MS = 40_000;

function typing(fromMs: number, toMs: number, cx: number, cy: number, endCx = cx): TypingMarker[] {
	const markers: TypingMarker[] = [];
	for (let timeMs = fromMs; timeMs <= toMs; timeMs += 200) {
		const progress = toMs === fromMs ? 0 : (timeMs - fromMs) / (toMs - fromMs);
		markers.push({ timeMs, cx: cx + (endCx - cx) * progress, cy });
	}
	return markers;
}

/** A mouse resting in one place while the keyboard does the work. */
const restingMouse: CursorTelemetryPoint[] = [
	{ timeMs: 0, cx: 0.9, cy: 0.9, interactionType: "move" },
	{ timeMs: TOTAL_MS, cx: 0.9, cy: 0.9, interactionType: "move" },
];
const click = (timeMs: number, cx: number, cy: number): CursorTelemetryPoint[] => [
	{ timeMs, cx, cy, interactionType: "click", mouseButton: 1 },
	{ timeMs: timeMs + 80, cx, cy, interactionType: "mouseup", mouseButton: 1 },
];

function suggest(typingMarkers: TypingMarker[], extra: CursorTelemetryPoint[] = []) {
	return buildInteractionZoomSuggestions({
		cursorTelemetry: [...restingMouse, ...extra],
		typingMarkers,
		totalMs: TOTAL_MS,
	});
}

describe("zooms while typing", () => {
	it("zooms to the text without any mouse click", () => {
		// Windows key + R, then typing in the box at the bottom left.
		const { status, suggestions } = suggest(typing(10_000, 12_000, 0.1, 0.85));
		expect(status).toBe("ok");
		expect(suggestions).toHaveLength(1);
		const [zoom] = suggestions;
		expect(zoom.focus.cx).toBeCloseTo(0.1);
		expect(zoom.focus.cy).toBeCloseTo(0.85);
		expect(zoom.start).toBeLessThan(10_000);
		expect(zoom.end).toBeGreaterThan(12_000 + TYPING_HOLD_MS);
	});

	it("holds the camera on the text instead of following the resting mouse", () => {
		expect(suggest(typing(10_000, 12_000, 0.1, 0.85)).suggestions[0].mode).toBe("manual");
		expect(suggest([], click(10_000, 0.5, 0.5)).suggestions[0].mode).toBeUndefined();
	});

	it("keeps click zooms exactly as they were when nothing is typed", () => {
		const clicks = [...click(8000, 0.3, 0.3), ...click(20_000, 0.7, 0.6)];
		expect(suggest([], clicks)).toEqual(
			buildInteractionZoomSuggestions({
				cursorTelemetry: [...restingMouse, ...clicks],
				totalMs: TOTAL_MS,
			}),
		);
	});

	it("uses one zoom for clicking a field and typing in it", () => {
		const { suggestions } = suggest(
			typing(10_800, 13_000, 0.42, 0.3),
			click(10_000, 0.45, 0.3),
		);
		expect(suggestions).toHaveLength(1);
		expect(suggestions[0].mode).toBe("manual");
		expect(suggestions[0].start).toBeLessThan(10_000);
	});

	it("gives a far away click after typing its own zoom", () => {
		const { suggestions } = suggest(
			typing(10_000, 12_000, 0.1, 0.1),
			click(13_800, 0.9, 0.9),
		);
		expect(suggestions).toHaveLength(2);
		expect(suggestions[0].end).toBeLessThanOrEqual(suggestions[1].start);
		expect(suggestions[1].focus).toEqual({ cx: 0.9, cy: 0.9 });
		expect(suggestions[1].mode).toBeUndefined();
	});

	it("moves along when a line runs across the screen", () => {
		const { suggestions } = suggest(typing(5000, 20_000, 0.05, 0.5, 0.95));
		expect(suggestions.length).toBeGreaterThan(1);
		for (let i = 1; i < suggestions.length; i++) {
			expect(suggestions[i].start).toBeGreaterThanOrEqual(suggestions[i - 1].end);
			expect(suggestions[i].focus.cx).toBeGreaterThan(suggestions[i - 1].focus.cx);
		}
	});

	it("ignores a single key press", () => {
		expect(suggest([{ timeMs: 5000, cx: 0.5, cy: 0.5 }]).status).toBe("no-interactions");
	});

	it("starts a new zoom after a pause", () => {
		expect(
			detectTypingCandidates([
				...typing(1000, 2000, 0.2, 0.2),
				...typing(12_000, 13_000, 0.2, 0.2),
			]),
		).toHaveLength(2);
	});

	it("skips typing in a removed part of the recording", () => {
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: restingMouse,
			typingMarkers: [...typing(2000, 4000, 0.2, 0.2), ...typing(20_000, 22_000, 0.6, 0.6)],
			clipRegions: [
				{ id: "clip", startMs: 0, endMs: 25_000, sourceStartMs: 15_000, speed: 1 },
			],
			totalMs: 25_000,
		});
		expect(result.suggestions).toHaveLength(1);
		expect(result.suggestions[0].focus.cx).toBeCloseTo(0.6);
	});
});
