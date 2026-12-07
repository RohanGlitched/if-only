/**
 * Canonical origin for metadata, the sitemap and link previews: the production domain, unless
 * NEXT_PUBLIC_CANONICAL_URL names another (the same value on server and client, so no hydration drift).
 * Code samples in the browser use the page's own origin (useOrigin).
 */
export const SITE_URL = process.env.NEXT_PUBLIC_CANONICAL_URL || "https://ifonlymarkets.xyz";
export const SITE_NAME = "If Only";
export const SITE_TAGLINE = "Trade the world you believe in.";
export const SITE_DESCRIPTION =
  "Perps that only exist if an event happens. If Only splits each event into a YES world and a NO world; one dollar backs a leveraged position in each, the world that happens lands in the real market, and if the other one happens, your dollar comes back.";

/** Public source repository. */
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/RohanGlitched/if-only";
/** Where the TypeScript SDK lives in the repo (not published to npm). */
export const SDK_PATH = `${REPO_URL}/tree/main/sdk`;

/** The Android app: the page that explains and verifies it, and the signed release build on GitHub. */
export const ANDROID_PAGE = "/android";
export const APK_VERSION = "1.0.1";
/** The GitHub release that carries the APK: tag v1.0.0, titled "If Only for Android 1.0.1", whose asset is the 1.0.1 build. */
export const APK_RELEASE_TAG = "v1.0.0";
export const APK_RELEASE_URL = `${REPO_URL}/releases/tag/${APK_RELEASE_TAG}`;
export const APK_URL = `${REPO_URL}/releases/download/${APK_RELEASE_TAG}/if-only.apk`;
/** sha256 of if-only.apk (version 1.0.1) as attached to that release; GitHub's asset digest matches. */
export const APK_SHA256 = "fe32d9b8adf2feb04c809e63ecac3cb29c630163e0a3fdbe75acbd186f4a73b1";
/** SHA-256 of the release signing certificate (apksigner verify --print-certs); also in /.well-known/assetlinks.json. */
export const APK_CERT_SHA256 = "66fa08569761c3d65b767c168dbd1376781def7d1af13a14b6058fb0fc4364bc";

/** The disclosure used wherever odds, volume or impact appear. One sentence, same words everywhere. */
export const HOUSE_MM =
  "House market makers quote these markets toward a published model. Their wallets are labelled, and you can hide them on the stats page.";
