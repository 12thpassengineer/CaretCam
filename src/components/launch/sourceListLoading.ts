type GetSources = (options: Electron.SourcesOptions) => Promise<ProcessedDesktopSource[]>;

export interface SourceLists {
	/** Null while still loading. */
	screens: ProcessedDesktopSource[] | null;
	windows: ProcessedDesktopSource[] | null;
}

const NO_PICTURE = { width: 0, height: 0 };
const ofKind = (sources: ProcessedDesktopSource[], kind: "screen" | "window") =>
	sources.filter((source) => source.id.startsWith(`${kind}:`));

/**
 * Fills the list step by step on Windows, so it can be used right away: the names of the
 * screens first, then the open windows with their icons, and pictures of the screens last.
 * Windows get no pictures, because capturing each of them is what makes other pickers slow.
 */
export async function loadSourceLists(
	getSources: GetSources,
	inSteps: boolean,
	update: (lists: Partial<SourceLists>) => void,
) {
	if (!inSteps) {
		const sources = await getSources({
			types: ["screen", "window"],
			thumbnailSize: { width: 160, height: 90 },
			fetchWindowIcons: false,
		});
		update({ screens: ofKind(sources, "screen"), windows: ofKind(sources, "window") });
		return;
	}
	const screens = await getSources({ types: ["screen"], thumbnailSize: NO_PICTURE });
	update({ screens: ofKind(screens, "screen").map((source) => ({ ...source, thumbnail: null })) });
	const windows = await getSources({
		types: ["window"],
		thumbnailSize: NO_PICTURE,
		fetchWindowIcons: true,
	});
	update({ windows: ofKind(windows, "window").map((source) => ({ ...source, thumbnail: null })) });
	// A missing picture must not turn a working list into an error.
	const pictured = await getSources({
		types: ["screen"],
		thumbnailSize: { width: 320, height: 180 },
	}).catch(() => []);
	if (pictured.length > 0) update({ screens: ofKind(pictured, "screen") });
}
