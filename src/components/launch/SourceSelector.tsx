import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ErrorReportButton } from "@/components/feedback/ErrorReportButton";
import { Button } from "@/components/ui/button";
import { MonitorIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import styles from "./LaunchWindow.module.css";
import { loadSourceLists, type SourceLists } from "./sourceListLoading";

function OverlaySourceSelector() {
	const t = useScopedT("capture");
	const started = useRef(false);
	useEffect(() => {
		if (started.current) return;
		started.current = true;
		void window.electronAPI
			.pickCaptureTarget()
			.then((result) => {
				if (result.message && !result.canceled) toast.info(result.message);
				window.close();
			})
			.catch(() => {
				toast.error(t("pickerError"));
				window.close();
			});
	}, [t]);
	return null;
}

function SourceList({ isWindows }: { isWindows: boolean }) {
	const t = useScopedT("capture");
	const launchT = useScopedT("launch");
	const typeLabelId = useId();
	const [{ screens, windows }, setLists] = useState<SourceLists>({
		screens: null,
		windows: null,
	});
	const [loading, setLoading] = useState(true);
	const [selecting, setSelecting] = useState(false);
	const [error, setError] = useState<string>();
	const latestLoad = useRef(0);
	const load = useCallback(async () => {
		const id = ++latestLoad.current;
		setLoading(true);
		try {
			await loadSourceLists(window.electronAPI.getSources, isWindows, (lists) => {
				if (id === latestLoad.current) setLists((current) => ({ ...current, ...lists }));
			});
		} catch {
			if (id === latestLoad.current) setError(t("sourcesLoadError"));
		} finally {
			if (id === latestLoad.current) setLoading(false);
		}
	}, [isWindows, t]);
	useEffect(() => {
		void load();
	}, [load]);
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.key === "Escape") window.close();
		};
		window.addEventListener("keydown", key);
		const unsubscribe = window.electronAPI.onRecordingStateChanged((state) => {
			if (state.recording) window.close();
		});
		return () => {
			window.removeEventListener("keydown", key);
			unsubscribe();
		};
	}, []);
	const select = async (source: ProcessedDesktopSource) => {
		if (selecting) return;
		setSelecting(true);
		setError(undefined);
		try {
			const selected = await window.electronAPI.selectSource(source);
			if (selected?.id !== source.id) throw new Error(t("selectionUnavailable"));
		} catch {
			setError(t("selectionError"));
		} finally {
			setSelecting(false);
		}
	};
	const typeLabel = (kind: "screen" | "window") => (
		<span id={`${typeLabelId}-${kind}`} className="sr-only">
			{launchT(kind === "screen" ? "recording.screen" : "recording.window")}
		</span>
	);
	const status = (key: string) => (
		<p role="status" className="py-6 text-center text-sm text-muted">
			{t(key)}
		</p>
	);
	const empty = !screens?.length && !windows?.length;
	return (
		<div className="flex h-screen flex-col overflow-hidden rounded-2xl border border-separator bg-surface text-foreground">
			<header className="flex shrink-0 items-center justify-between border-b border-separator p-4">
				<div className={styles.electronDrag}>
					<h1 className="text-lg font-semibold">{t("chooseSource")}</h1>
					<p className="mt-1 text-xs text-muted">{t("sourceInstructions")}</p>
				</div>
				<Button variant="ghost" onClick={() => window.close()}>
					{t("cancel")}
				</Button>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto p-3">
				{error && (
					<p
						role="alert"
						className="mb-3 rounded-lg bg-danger/10 p-3 text-sm text-danger"
					>
						{error} <ErrorReportButton error={error} />
					</p>
				)}
				{empty && status(loading ? "loadingSources" : "noSources")}
				{screens && screens.length > 0 && (
					<section className="mb-3">
						<h2 className="px-2 py-2 text-xs font-semibold text-muted">
							{t("entireScreen")}
						</h2>
						{typeLabel("screen")}
						<div className="grid grid-cols-2 gap-2">
							{screens.map((source) => (
								<div key={source.id} className="flex min-w-0 flex-col gap-1">
									<Button
										variant="ghost"
										disabled={selecting}
										aria-describedby={`${typeLabelId}-screen`}
										className="h-auto w-full flex-col items-stretch gap-2 rounded-xl p-2 text-left"
										onClick={() => void select(source)}
									>
										<span className="grid aspect-video w-full place-items-center overflow-hidden rounded-lg bg-black/20">
											{source.thumbnail ? (
												<img
													src={source.thumbnail}
													alt=""
													className="size-full object-contain"
												/>
											) : (
												<MonitorIcon className="size-8" />
											)}
										</span>
										<span className="min-w-0 truncate">{source.name}</span>
									</Button>
									{isWindows && (
										<Button
											variant="ghost"
											size="sm"
											disabled={selecting}
											aria-label={`${t("selectArea")}: ${source.name}`}
											onClick={() =>
												void window.electronAPI.pickSourceArea(
													Number(source.display_id),
												)
											}
										>
											{t("selectArea")}
										</Button>
									)}
								</div>
							))}
						</div>
					</section>
				)}
				{!empty && !windows && loading && status("loadingSources")}
				{windows && windows.length > 0 && (
					<section className="mb-3">
						<h2 className="px-2 py-2 text-xs font-semibold text-muted">
							{t("windows")}
						</h2>
						{typeLabel("window")}
						<div className="space-y-1">
							{windows.map((source) => (
								<Button
									key={source.id}
									variant="ghost"
									disabled={selecting}
									aria-describedby={`${typeLabelId}-window`}
									className="h-auto w-full justify-start gap-3 rounded-xl px-3 py-2 text-left"
									onClick={() => void select(source)}
								>
									{source.thumbnail ? (
										<img
											src={source.thumbnail}
											alt=""
											className="h-12 w-20 shrink-0 rounded-lg object-cover"
										/>
									) : (
										isWindows && (
											<span className="grid size-6 shrink-0 place-items-center">
												{source.appIcon && (
													<img
														src={source.appIcon}
														alt=""
														className="size-full object-contain"
													/>
												)}
											</span>
										)
									)}
									<span className="min-w-0 truncate">{source.name}</span>
								</Button>
							))}
						</div>
					</section>
				)}
			</div>
			<footer className="flex shrink-0 justify-end border-t border-separator p-3">
				<Button
					variant="ghost"
					disabled={loading || selecting}
					onClick={() => {
						setError(undefined);
						void load();
					}}
				>
					{t("refresh")}
				</Button>
			</footer>
		</div>
	);
}

export function SourceSelector() {
	const [platform, setPlatform] = useState<string>();
	useEffect(() => {
		void window.electronAPI.getPlatform().then(setPlatform);
	}, []);
	if (!platform) return null;
	return platform === "darwin" ? (
		<OverlaySourceSelector />
	) : (
		<SourceList isWindows={platform === "win32"} />
	);
}
