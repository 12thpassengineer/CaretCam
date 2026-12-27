import { expect, it, vi } from "vitest";
import { loadSourceLists, type SourceLists } from "./sourceListLoading";

const source = (id: string, thumbnail: string | null = null): ProcessedDesktopSource => ({
	id,
	name: id,
	display_id: "1",
	thumbnail,
	appIcon: null,
});

it("shows every screen before it looks for windows or pictures", async () => {
	const steps: Partial<SourceLists>[] = [];
	const getSources = vi.fn(async (options: Electron.SourcesOptions) => {
		if (options.types.includes("window")) return [source("window:5:0", "data:,")];
		const picture = options.thumbnailSize?.width ? "data:image/png;base64,screen" : "data:,";
		return [source("screen:1:0", picture), source("screen:2:0", picture)];
	});
	await loadSourceLists(getSources, true, (lists) => steps.push(lists));
	expect(steps.map((step) => Object.keys(step))).toEqual([["screens"], ["windows"], ["screens"]]);
	expect(steps[0].screens?.map(({ id, thumbnail }) => [id, thumbnail])).toEqual([
		["screen:1:0", null],
		["screen:2:0", null],
	]);
	expect(steps[2].screens?.[1].thumbnail).toBe("data:image/png;base64,screen");
	// Windows are never captured for a picture.
	for (const [options] of getSources.mock.calls)
		if (options.types.includes("window"))
			expect(options.thumbnailSize).toEqual({ width: 0, height: 0 });
});

it("keeps the list when pictures of the screens fail", async () => {
	const update = vi.fn();
	const getSources = vi.fn(async (options: Electron.SourcesOptions) => {
		if (options.thumbnailSize?.width) throw new Error("No picture");
		return options.types.includes("window") ? [] : [source("screen:1:0")];
	});
	await loadSourceLists(getSources, true, update);
	expect(update).toHaveBeenCalledTimes(2);
});

it("asks only once where the list is not filled step by step", async () => {
	const update = vi.fn();
	const getSources = vi.fn(async () => [source("screen:1:0"), source("window:5:0")]);
	await loadSourceLists(getSources, false, update);
	expect(getSources).toHaveBeenCalledOnce();
	expect(update).toHaveBeenCalledExactlyOnceWith({
		screens: [source("screen:1:0")],
		windows: [source("window:5:0")],
	});
});
