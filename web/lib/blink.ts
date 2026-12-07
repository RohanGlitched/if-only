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

/** The Action API URL: https://ifonlymarkets.xyz/api/actions/trade?event=17&world=yes&side=long… */
export function actionUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  const q = new URLSearchParams({ event: String(p.eventId) });
  if (p.world !== undefined) q.set("world", p.world === 0 ? "yes" : "no");
  if (p.side) q.set("side", p.side);
  if (p.usd) q.set("usd", String(p.usd));
  if (p.m) q.set("m", String(p.m));
  if (p.lev) q.set("lev", String(p.lev));
  return `${origin}/api/actions/trade?${q.toString()}`;
}

/** A dial.to link that renders the Action on devnet: https://dial.to/?action=solana-action:<url>&cluster=devnet */
export function dialToUrl(action: string, cluster: "devnet" | "mainnet" = "devnet"): string {
  return `https://dial.to/?action=${encodeURIComponent(`solana-action:${action}`)}&cluster=${cluster}`;
}

/** The share link for an event, ready to paste into X or a chat. */
export function blinkShareUrl(p: BlinkLinkParams, origin = BLINK_ORIGIN): string {
  return dialToUrl(actionUrl(p, origin));
}
