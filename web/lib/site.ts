/**
 * Canonical origin for metadata, the sitemap and link previews.
 * ifonlymarkets.xyz does not serve yet, so it is used only once NEXT_PUBLIC_CANONICAL_URL names it.
 * Until then: the Vercel production host (the same value on server and client, so no hydration drift). Code samples in the browser use the page's own origin (useOrigin).
 */
export const SITE_URL = process.env.NEXT_PUBLIC_CANONICAL_URL || "https://iff-ten.vercel.app";
export const SITE_NAME = "If Only";
export const SITE_TAGLINE = "Trade the world you believe in.";
export const SITE_DESCRIPTION =
  "Long SOL only if the Fed hikes. If it doesn't, your dollar comes back. If Only splits each event into a YES world and a NO world; one dollar backs a leveraged position in each, and the world that happens lands in the real market.";

/** Public source repository. */
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/RohanGlitched/if-only";
/** Where the TypeScript SDK lives in the repo (not published to npm). */
export const SDK_PATH = `${REPO_URL}/tree/main/sdk`;
/** Android debug build, attached to the repo's releases. */
export const APK_URL = `${REPO_URL}/releases`;

/** The disclosure used wherever odds, volume or impact appear. One sentence, same words everywhere. */
export const HOUSE_MM =
  "House market makers quote these markets from a published model. Their wallets are labelled, and you can hide them on the stats page.";
