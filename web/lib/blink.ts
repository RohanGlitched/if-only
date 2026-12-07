/** Links to the If Only Solana Action (Blink). Safe on server and client. */

export const BLINK_ORIGIN = "https://ifonlymarkets.xyz";

export interface BlinkLinkParams {
  eventId: number;
  world?: 0 | 1;
  side?: "long" | "short";
  usd?: number;
  /** market index in the event */
  m?: number;
  lev?: number;
}

/** The query both the Action API and the Blink page read: world=yes|no&side=…&usd=…&m=…&lev=… (no event id). */
function blinkQuery(p: BlinkLinkParams): URLSearchParams {
  const q = new URLSearchParams();
  if (p.world !== undefined) q.set("world", p.world === 0 ? "yes" : "no");
  if (p.side) q.set("side", p.side);
  if (p.usd) q.set("usd", String(p.usd));
  if (p.m) q.set("m", String(p.m));
  if (p.lev) q.set("lev", String(p.lev));
  return q;
}

/** The Action API URL: https://ifonlymarkets.xyz/api/actions/trade?event=17&world=yes&side=long… */
export function actionUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  const q = new URLSearchParams({ event: String(p.eventId) });
  blinkQuery(p).forEach((v, k) => q.set(k, v));
  return `${origin}/api/actions/trade?${q.toString()}`;
}

/** The Action URL in the solana-action: scheme, for wallets and Blink clients: solana-action:https://ifonlymarkets.xyz/api/actions/trade?… */
export function solanaActionUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  return `solana-action:${actionUrl(p, origin)}`;
}

/** A dial.to link that renders the Action on devnet. Kept for reference; dial.to is not used for sharing. */
export function dialToUrl(action: string, cluster: "devnet" | "mainnet" = "devnet"): string {
  return `https://dial.to/?action=${encodeURIComponent(`solana-action:${action}`)}&cluster=${cluster}`;
}

/** Our own Blink page for an event: https://ifonlymarkets.xyz/blink/17?world=yes&side=long&m=1 */
export function blinkPageUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  const q = blinkQuery(p).toString();
  return `${origin}/blink/${p.eventId}${q ? `?${q}` : ""}`;
}

/** The share link for an event, ready to paste into X or a chat: our own hosted Blink page. */
export function blinkShareUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  return blinkPageUrl(p, origin);
}

export type ShareResult = "shared" | "copied" | "cancelled";

/**
 * Shares a link: the system share sheet on phones and tablets (coarse pointer) when the browser has one,
 * else the clipboard. "cancelled" when the user closes the sheet or the clipboard is unavailable.
 */
export async function shareBlink(url: string, title = "If Only"): Promise<ShareResult> {
  if (typeof window === "undefined") return "cancelled";
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  if (touch && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      // a share sheet that fails for another reason falls through to the clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "cancelled";
  }
}
