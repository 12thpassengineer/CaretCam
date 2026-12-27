// Uses the packed Windows app like a person would: open it for the first time, record
// the screen, type without touching the mouse, stop, look at the zoom, export the video.
// Usage: node scripts/smoke-packaged-recording.mjs <CaretCam.exe> <folder for pictures and videos>
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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
	await rm(path.join(profile, "DevToolsActivePort"), { force: true });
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

async function expectCloseEndsApp({ app }, close) {
	await close().catch(() => undefined);
	await expect.poll(() => app.exitCode, { timeout: 30_000 }).not.toBe(null);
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
let otherWindow;
try {
	// A new user lands on the recording bar, not on a sign-in page.
	const hud = await session.waitForWindow("hud-overlay");
	const record = hud.getByRole("button", { name: "Record", exact: true });
	await expect(record).toBeVisible({ timeout: 40_000 });
	expect(session.types()).not.toContain("onboarding");
	step("First start shows the recording bar");
	await screenshot(hud, "1-recording-bar");

	// Choose from the list: a window, then an area, then the whole screen.
	const chooser = hud.getByRole("button", { name: "Choose recording source", exact: true });
	const openList = async () => {
		const startedAt = Date.now();
		await chooser.click();
		const list = await session.waitForWindow("source-selector");
		await expect(list.getByRole("button", { name: /^Screen 1/ })).toBeVisible();
		const screensAfter = Date.now() - startedAt;
		await expect(list.getByRole("heading", { name: "Windows", exact: true })).toBeVisible();
		step(`List: screens after ${screensAfter} ms, windows after ${Date.now() - startedAt} ms`);
		// No monitor gets covered.
		expect(session.types()).not.toContain("capture-picker");
		return list;
	};
	const listClosed = () =>
		expect.poll(session.types, { timeout: 15_000 }).not.toContain("source-selector");
	otherWindow = spawn(
		"pwsh",
		[
			"-NoProfile",
			"-Command",
			"Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Application]::Run([Windows.Forms.Form]@{ Text = 'Some other window'; Width = 500; Height = 300 })",
		],
		{ stdio: "ignore" },
	);
	await new Promise((resolve) => setTimeout(resolve, 5000));
	let list = await openList();
	await expect(list.locator("img").first()).toBeVisible();
	await screenshot(list, "1b-source-list");
	await list.getByRole("button", { name: "Some other window", exact: true }).click();
	await listClosed();
	await expect(chooser).toContainText("Some other window");
	step("Chose a window");
	otherWindow.kill();

	list = await openList();
	await list.getByRole("button", { name: /^Select area: Screen 1/ }).click();
	const area = await session.waitForWindow("capture-picker");
	await expect(area.getByText("Select area", { exact: true })).toBeVisible();
	await area.mouse.move(100, 100);
	await area.mouse.down();
	await area.mouse.move(500, 400, { steps: 5 });
	await area.mouse.up();
	await area.getByRole("button", { name: "Select area", exact: true }).click();
	await expect(chooser).toContainText("Area 400×300");
	step("Chose an area");

	list = await openList();
	await list.getByRole("button", { name: /^Screen 1/ }).click();
	await listClosed();
	await expect(chooser).toContainText("Screen 1");
	step("Recording the whole screen");
	await record.click();
	const stop = hud.getByRole("button", { name: "Stop", exact: true });
	await expect(stop).toBeVisible({ timeout: 40_000 });

	// The bar is an ordinary window: in the taskbar, not on top, and it can be minimized.
	const inspect = async (name, ...args) => {
		const picture = path.join(outputFolder, `${name}.png`);
		const seen = JSON.parse(
			await run("pwsh", [
				...["-NoProfile", "-File", "scripts/inspect-app-windows.ps1"],
				...["-ProcessId", String(session.app.pid), "-Picture", picture, ...args],
			]),
		);
		step(`${name}: ${JSON.stringify(seen)}`);
		return seen;
	};
	const shownInTaskbar = ({ hasTaskbar, taskbar }) => {
		if (!hasTaskbar) step("This computer has no taskbar to look at");
		else expect(taskbar.some((button) => /CaretCam/i.test(button))).toBe(true);
	};
	const during = await inspect("1c-while-recording");
	expect(during.windows.length).toBeGreaterThan(0);
	expect(during.windows.some(({ topmost }) => topmost)).toBe(false);
	shownInTaskbar(during);
	await hud.getByRole("button", { name: "Minimize", exact: true }).click();
	await new Promise((resolve) => setTimeout(resolve, 1000));
	const minimized = await inspect("1d-minimized");
	expect(minimized.windows.some((window) => window.minimized)).toBe(true);
	shownInTaskbar(minimized);

	const typedIn = JSON.parse(
		await run("pwsh", ["-NoProfile", "-File", "scripts/type-into-window.ps1"]),
	);
	step(`Typed "${typedIn.typed}"`);
	expect(typedIn.typed.length).toBeGreaterThan(10);
	const restored = await inspect("1e-restored", "-Restore");
	expect(restored.windows.some((window) => window.minimized)).toBe(false);
	expect(restored.windows.some(({ topmost }) => topmost)).toBe(false);
	step("Recorded while minimized, and the bar came back");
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
	await expectCloseEndsApp(session, () =>
		editor.evaluate(() => void window.electronAPI.windowControl("close")),
	);
	step("Closing the editor ended the app");
} finally {
	otherWindow?.kill();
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

// The cross on the bar ends the app as well.
const second = await launch();
try {
	const bar = await second.waitForWindow("hud-overlay");
	const cross = bar.getByRole("button", { name: "Close", exact: true });
	await expect(cross).toBeVisible({ timeout: 40_000 });
	await expectCloseEndsApp(second, () => cross.click({ timeout: 10_000 }));
	step("Closing the bar ended the app");
} finally {
	if (second.app.exitCode === null) second.app.kill("SIGKILL");
	await second.browser.close().catch(() => undefined);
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
