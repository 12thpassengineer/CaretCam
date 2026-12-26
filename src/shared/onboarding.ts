import { hostedServicesEnabled } from "./hostedServices";

export const ONBOARDING_COMPLETED_KEY = "recordly.onboarding.v1.seen";

export function hasCompletedOnboarding(readSetting: (key: string) => unknown): boolean {
	if (readSetting(ONBOARDING_COMPLETED_KEY) === true) return true;
	// The first-run tour is a sign-in page plus macOS permissions. Without accounts
	// it has nothing to offer on Windows.
	if (!hostedServicesEnabled && isWindows()) return true;
	// CaretCam 1.x saved editor preferences before the onboarding flag existed.
	const legacyPreferences = readSetting("recordly.editor.preferences");
	return (
		legacyPreferences !== null &&
		typeof legacyPreferences === "object" &&
		!Array.isArray(legacyPreferences)
	);
}

function isWindows() {
	return typeof navigator === "undefined" || typeof window === "undefined"
		? process.platform === "win32"
		: /Windows/i.test(navigator.userAgent);
}
