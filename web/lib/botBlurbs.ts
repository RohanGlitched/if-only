/**
 * What each house bot does today, in plain words, matched to keeper/src/bots.ts: every bot trades toward the
 * published model (keeper/src/model), and personas only add a small lean to the model's odds. The keeper's own
 * persona blurbs predate that model, so the API and pages use these.
 */
const BY_NAME: Record<string, string> = {
  "Atlas MM bot": "Market maker: small two-sided swaps and branch quotes around the published model.",
  "Bridge arb bot": "Arbitrageur: moves the pool and each world's price toward the published model, largest gap first.",
  "Comet trend bot": "Quotes the published model, leaning a little with the last few minutes of the condition price on price events.",
  "Anchor value bot": "Quotes the published model, leaning a little against the last few minutes of the condition price on price events.",
  "Hawk macro bot": "Quotes the published model with a small lean toward YES: about 6 points on price events, 2 on macro events, less near certainty.",
  "Dove macro bot": "Quotes the published model with a small lean toward NO: about 6 points on price events, 2 on macro events, less near certainty.",
  "Orbit lander bot": "Holds branch positions through resolution so they land in Reality.",
  "Flick scalper bot": "Scalps the Reality perps.",
};

export function botBlurb(name: string, fallback: string): string {
  return BY_NAME[name] ?? fallback;
}
