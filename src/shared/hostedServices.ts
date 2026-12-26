/**
 * Accounts, sharing links, paid plans and in-app support are run by Recordly for
 * its own app. CaretCam ships without them, so their buttons would lead nowhere.
 * They come back for anyone who builds with their own Supabase project. Tests and
 * development keep them, so upstream's checks still cover that code.
 */
export const hostedServicesEnabled =
	import.meta.env.MODE !== "production" ||
	Boolean(
		import.meta.env.VITE_SUPABASE_URL?.trim() &&
			import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim(),
	);