// Bot personas. Every name says "bot": these wallets are automated and are labelled as such in the data.
export type Persona = {
  name: string;
  style: "mm" | "arb" | "trend" | "value" | "macro" | "lander" | "scalper";
  blurb: string;
  /** added to the bot's fair probability */
  bias: number;
  /** for manual (macro) events: +1 if the bot thinks YES lifts crypto, −1 if it sinks it */
  macroSign: number;
  /** deposit range per event, USD */
  deposit: [number, number];
  leverage: [number, number];
  aggression: number;
  /** share of non-reduce actions that are pm-AMM swaps */
  swapShare: number;
};

export const PERSONAS: Persona[] = [
  { name: "Atlas MM bot", style: "mm", blurb: "Market maker: small two-sided swaps and branch quotes.", bias: 0, macroSign: 1, deposit: [1500, 3000], leverage: [1, 2.5], aggression: 0.6, swapShare: 0.55 },
  { name: "Bridge arb bot", style: "arb", blurb: "Arbitrageur: keeps the perp-implied odds next to the pool odds.", bias: 0, macroSign: 1, deposit: [3000, 5000], leverage: [1, 2], aggression: 1, swapShare: 0.3 },
  { name: "Comet trend bot", style: "trend", blurb: "Momentum: leans with the last few minutes of price.", bias: 0.02, macroSign: 1, deposit: [800, 2000], leverage: [2, 4], aggression: 1.2, swapShare: 0.4 },
  { name: "Anchor value bot", style: "value", blurb: "Contrarian: fades short-term moves.", bias: -0.03, macroSign: -1, deposit: [800, 2000], leverage: [1.5, 3], aggression: 1, swapShare: 0.4 },
  { name: "Hawk macro bot", style: "macro", blurb: "Macro: leans a few points toward YES on the odds, from the model.", bias: 0.06, macroSign: -1, deposit: [1000, 2500], leverage: [1.5, 3.5], aggression: 1.1, swapShare: 0.45 },
  { name: "Dove macro bot", style: "macro", blurb: "Macro: leans a few points toward NO on the odds, from the model.", bias: -0.06, macroSign: 1, deposit: [1000, 2500], leverage: [1.5, 3.5], aggression: 1.1, swapShare: 0.45 },
  { name: "Orbit lander bot", style: "lander", blurb: "Holds branch positions through resolution so they land in Reality.", bias: 0.01, macroSign: 1, deposit: [700, 1500], leverage: [2, 4], aggression: 0.9, swapShare: 0.3 },
  { name: "Flick scalper bot", style: "scalper", blurb: "Scalps the Reality perps.", bias: 0, macroSign: 1, deposit: [600, 1200], leverage: [2, 5], aggression: 0.8, swapShare: 0.2 },
];
