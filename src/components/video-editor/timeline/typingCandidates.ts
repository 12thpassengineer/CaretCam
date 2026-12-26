import type { RecordingZoomMarker } from "./recordingZoomMarkers";
import type { CursorInteractionCandidate } from "./zoomSuggestionUtils";

/** Where and when the user typed. Carries no keys or text. */
export type TypingMarker = RecordingZoomMarker;

/** A longer pause than this ends a burst of typing. */
export const TYPING_BURST_GAP_MS = 2500;
/** One stray key press, such as a single-letter shortcut, is not worth a camera move. */
export const MIN_TYPING_MARKERS = 2;
/** Keep the result of the last key on screen for a moment. */
export const TYPING_HOLD_MS = 700;
/** How far the text may run before the camera needs a new target. */
export const TYPING_SPREAD_X = 0.35;
export const TYPING_SPREAD_Y = 0.25;
/** Typing outranks the click that put the caret there. */
const TYPING_STRENGTH = 2000;

export function isFarFromTyping(
	a: { cx: number; cy: number },
	b: { cx: number; cy: number },
): boolean {
	return Math.abs(a.cx - b.cx) > TYPING_SPREAD_X || Math.abs(a.cy - b.cy) > TYPING_SPREAD_Y;
}

/** Turns typing markers into zoom candidates, one for each stretch that fits a single camera pose. */
export function detectTypingCandidates(
	markers: readonly TypingMarker[],
	clicks: readonly CursorInteractionCandidate[] = [],
): CursorInteractionCandidate[] {
	const ordered = markers
		.filter(
			({ timeMs, cx, cy }) =>
				Number.isFinite(timeMs) &&
				timeMs >= 0 &&
				Number.isFinite(cx) &&
				Number.isFinite(cy),
		)
		.sort((a, b) => a.timeMs - b.timeMs);

	const bursts: Array<{
		count: number;
		firstMs: number;
		lastMs: number;
		minX: number;
		maxX: number;
		minY: number;
		maxY: number;
	}> = [];
	for (const { timeMs, cx, cy } of ordered) {
		const burst = bursts[bursts.length - 1];
		const interrupted =
			burst &&
			clicks.some(
				(click) =>
					click.centerTimeMs > burst.lastMs &&
					click.centerTimeMs <= timeMs &&
					isFarFromTyping(click.focus, {
						cx: (burst.minX + burst.maxX) / 2,
						cy: (burst.minY + burst.maxY) / 2,
					}),
			);
		if (
			!burst ||
			interrupted ||
			timeMs - burst.lastMs > TYPING_BURST_GAP_MS ||
			Math.max(burst.maxX, cx) - Math.min(burst.minX, cx) > TYPING_SPREAD_X ||
			Math.max(burst.maxY, cy) - Math.min(burst.minY, cy) > TYPING_SPREAD_Y
		) {
			bursts.push({
				count: 1,
				firstMs: timeMs,
				lastMs: timeMs,
				minX: cx,
				maxX: cx,
				minY: cy,
				maxY: cy,
			});
			continue;
		}
		burst.count += 1;
		burst.lastMs = timeMs;
		burst.minX = Math.min(burst.minX, cx);
		burst.maxX = Math.max(burst.maxX, cx);
		burst.minY = Math.min(burst.minY, cy);
		burst.maxY = Math.max(burst.maxY, cy);
	}

	return bursts
		.filter(({ count }) => count >= MIN_TYPING_MARKERS)
		.map(({ firstMs, lastMs, minX, maxX, minY, maxY }) => ({
			centerTimeMs: Math.round(firstMs),
			endTimeMs: Math.round(lastMs + TYPING_HOLD_MS),
			focus: { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 },
			strength: TYPING_STRENGTH,
			kind: "typing" as const,
			source: "explicit" as const,
		}));
}
