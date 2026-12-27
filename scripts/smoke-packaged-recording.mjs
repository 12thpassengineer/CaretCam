// Uses the packed Windows app like a person would: open it for the first time, record
// the screen, type without touching the mouse, stop, look at the zoom, export the video.
// Usage: node scripts/smoke-packaged-recording.mjs <CaretCam.exe> <folder for pictures and videos>
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const [executable, outputFolder] = process.argv.slice(2).map((value) => path.resolve(value));
if (!executable || !outputFolder) throw new Error("Pass the app and an output folder.");
await mkdir(outputFolder, { recursive: true });
const env = { ...process.env, RECORDLY_DISABLE_AUTO_UPDATES: "1" };
const profile = await mkdtemp(path.join(tmpdir(), "caretcam-profile-"));
await writeFile(
	path.join(profile, "app-settings.json"),
	JSON.stringify({ "recordly.locale": "en" }),
);
const step = (text) => console.log(`[use-app] ${text}`);

async function launch() {
	const app = spawn(
		executable,
		[
			`--user-data-dir=${profile}`,
			"--lang=en",
			"--mute-audio",
			"--remote-debugging-address=127.0.0.1",
			"--remote-debugging-port=0",
		],
		{ env, stdio: "inherit" },
	);
	await once(app, "spawn");
	let endpoint;
	await expect
		.poll(
			async () => {
				if (app.exitCode !== null) throw new Error(`The app quit: ${app.exitCode}`);
				const contents = await readFile(
					path.join(profile, "DevToolsActivePort"),
					"utf8",
				).catch(() => "");
				const [port, socket] = contents.trim().split(/\r?\n/);
				endpoint = socket && `ws://127.0.0.1:${port}${socket}`;
				return Boolean(endpoint);
			},
			{ timeout: 40_000 },
		)
		.toBe(true);
	const browser = await chromium.connectOverCDP(endpoint);
	const pages = () => browser.contexts().flatMap((context) => context.pages());
	const windowType = (page) => new URL(page.url()).searchParams.get("windowType");
	const waitForWindow = async (type) => {
		await expect
			.poll(() => pages().map(windowType).join(","), { timeout: 40_000 })
			.toContain(type);
		return pages().find((page) => windowType(page) === type);
	};
	return { app, browser, waitForWindow, types: () => pages().map(windowType) };
}

async function screenshot(page, name) {
	await page
		.screenshot({ path: path.join(outputFolder, `${name}.png`), timeout: 15_000 })
		.catch((error) => step(`No picture of ${name}: ${error.message.split("\n")[0]}`));
}

async function run(command, args, options = {}) {
	const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"], ...options });
	let output = "";
	child.stdout.on("data", (chunk) => {
		output += chunk;
	});
	const [code] = await once(child, "close");
	if (code !== 0) throw new Error(`${path.basename(command)} ended with ${code}\n${output}`);
	return output.trim();
}

const session = await launch();
let project;
let typedAtMs = 0;
let killTimer;
try {
	// A new user lands on the recording bar, not on a sign-in page.
	const hud = await session.waitForWindow("hud-overlay");
	const record = hud.getByRole("button", { name: "Record", exact: true });
	await expect(record).toBeVisible({ timeout: 40_000 });
	expect(session.types()).not.toContain("onboarding");
	step("First start shows the recording bar");
	await screenshot(hud, "1-recording-bar");

	const source = await hud.evaluate(async () => {
		const sources = await window.electronAPI.getSources({
			types: ["screen"],
			thumbnailSize: { width: 0, height: 0 },
		});
		const screen = sources.find(({ id }) => id.startsWith("screen:"));
		return screen ? (await window.electronAPI.selectSource(screen)).name : null;
	});
	expect(source).toBeTruthy();
	step(`Recording ${source}`);
	await record.click();
	const stop = hud.getByRole("button", { name: "Stop", exact: true });
	await expect(stop).toBeVisible({ timeout: 40_000 });

	const typedIn = JSON.parse(
		await run("pwsh", ["-NoProfile", "-File", "scripts/type-into-window.ps1"]),
	);
	step(`Typed "${typedIn.typed}"`);
	expect(typedIn.typed.length).toBeGreaterThan(10);
	await stop.click();

	const editor = await session.waitForWindow("editor");
	const zooms = editor.locator('[data-variant="zoom"]');
	await expect(zooms.first()).toBeVisible({ timeout: 60_000 });
	step(`The editor added ${await zooms.count()} zoom(s) by itself`);
	await screenshot(editor, "2-editor-with-typing-zoom");

	const folder = path.join(profile, "recordings");
	const files = await readdir(folder);
	const sidecar = files.find((file) => file.endsWith(".cursor.json"));
	expect(sidecar, files.join(", ")).toBeTruthy();
	const { samples } = JSON.parse(await readFile(path.join(folder, sidecar), "utf8"));
	const typing = samples.filter(({ interactionType }) => interactionType === "typing");
	step(`${typing.length} typing positions, first ${JSON.stringify(typing[0])}`);
	expect(typing.length).toBeGreaterThan(5);
	typedAtMs = typing[Math.floor(typing.length / 2)].timeMs;
	for (const { cx, cy } of typing) {
		expect(cx).toBeGreaterThanOrEqual(typedIn.left - 0.01);
		expect(cx).toBeLessThanOrEqual(typedIn.right + 0.01);
		expect(cy).toBeGreaterThanOrEqual(typedIn.top - 0.01);
		expect(cy).toBeLessThanOrEqual(typedIn.bottom + 0.01);
	}
	expect(samples.some(({ interactionType }) => interactionType === "click")).toBe(false);
	// The app saves new recordings as a project by itself, zooms included.
	let zoomRegions = [];
	await expect
		.poll(
			async () => {
				const saved = await readdir(profile, { recursive: true });
				project = saved.find((file) => file.endsWith(".recordly"));
				if (!project) return 0;
				project = path.join(profile, project);
				const contents = await readFile(project, "utf8");
				zoomRegions = JSON.parse(contents).editor?.zoomRegions ?? [];
				return zoomRegions.length;
			},
			{ timeout: 30_000 },
		)
		.toBeGreaterThan(0);
	step(`Saved project has ${JSON.stringify(zoomRegions)}`);
	// Positions only. What was typed must not be written down anywhere.
	expect(Object.keys(typing[0]).sort()).toEqual(["cx", "cy", "interactionType", "timeMs"]);
} finally {
	killTimer = setTimeout(() => session.app.kill("SIGKILL"), 8000);
	void session.browser
		.newBrowserCDPSession()
		.then((cdp) => cdp.send("Browser.close"))
		.catch(() => undefined);
	if (session.app.exitCode === null && session.app.signalCode === null)
		await once(session.app, "exit");
	clearTimeout(killTimer);
	await session.browser.close().catch(() => undefined);
}

// Export that project through the app's own exporter.
const exported = path.join(outputFolder, "3-exported.mp4");
step("Exporting");
const exporter = spawn(executable, [`--user-data-dir=${profile}`, "--lang=en"], {
	env: {
		...env,
		RECORDLY_SMOKE_EXPORT: "1",
		RECORDLY_SMOKE_EXPORT_PROJECT: project,
		RECORDLY_SMOKE_EXPORT_OUTPUT: exported,
		RECORDLY_SMOKE_EXPORT_QUALITY: "medium",
	},
	stdio: "inherit",
});
const timer = setTimeout(() => exporter.kill("SIGKILL"), 240_000);
const [code] = await once(exporter, "exit");
clearTimeout(timer);
const report = JSON.parse(await readFile(`${exported}.report.json`, "utf8").catch(() => "{}"));
step(`Export ended with ${code}: ${JSON.stringify({ ...report, progressSamples: undefined })}`);
expect(report.success).toBe(true);
expect((await stat(exported)).size).toBeGreaterThan(20_000);
// Pictures of the finished video: before typing, and in the middle of it.
const ffmpeg = path.join(
	path.dirname(executable),
	"resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg.exe",
);
for (const [name, seconds] of [
	["4-video-before-typing", 1],
	["5-video-while-typing", typedAtMs / 1000],
])
	await run(ffmpeg, [
		...["-y", "-loglevel", "error", "-ss", String(seconds), "-i", exported],
		...["-frames:v", "1", path.join(outputFolder, `${name}.png`)],
	]);
step("Everything passed");
process.exit(0);
