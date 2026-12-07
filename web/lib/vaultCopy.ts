/** Copy for the vault and resolution facts, shared by the pages and the redesign. Plain, neutral words. */
/** How a price event resolves, with the admin fallback, in one paragraph (matches the program and README). */
export const PRICE_EVENT_RESOLUTION =
  "Price events resolve from Pyth's canonical update for the resolve time, the one print whose previous publish time is before it and whose publish time is at or after it. Program v4 resolves at once when the program has stored that update as a sample, or when anyone passes it in. Otherwise, from 5 minutes after the resolve time, the earliest stored sample at or after it decides. If nobody has resolved an hour after the resolve time, the admin may resolve it by hand.";

/** The keys row on the vault page: who can do what on devnet. */
export const VAULT_KEYS_TEXT =
  "On devnet one admin key resolves the Fed and CPI events, sets parameters and holds the upgrade authority. It may also resolve a price event by hand if nobody has an hour after its resolve time. Mainnet plan: a multisig with a timelock.";

/** Why short flash events cost LPs, and what changes it. Plain, neutral wording for the vault page. */
export const VAULT_FLASH_COST = {
  title: "Why short flash events cost the vault",
  body:
    "The vault seeds each odds pool. Near the end of a short price event, once the price is clearly past the threshold, traders buy the likely side until the pool reads about 99%. The pool sold that side at the older, lower odds, so the vault pays the difference. This is loss-versus-rebalancing, the standard cost of an automated market maker quoting a price that is about to be settled.",
  /** one line, for the page; `body` and `fixes` sit behind a disclosure */
  short: "Near the end of a short price event, arbitrage walks the pool to about 99% and the vault pays the gap.",
  /** the three fixes as chips */
  chips: ["Pools sized to demand, $750 each", "Swap fee rising 30 to 90 bps", "Vault re-prices its own pools (v4)"],
  fixes: [
    "Shipped: flash events sized to their demand ($750 of vault allocation each), so a pool loses less when the odds settle.",
    "Shipped in program v3: a swap fee that rises from 30 bps at pool open toward a 90 bps cap, and swaps that stop at least 5 minutes before the end, so late, near-certain trades pay for the move they take from the pool.",
    "Shipped in program v4: the vault re-prices its own odds pools (reprice_pool), so the gap an arbitrageur would have taken stays with LPs, and the house market makers' profit comes back through vault_donate, which adds USDC without issuing shares.",
  ],
} as const;

/** "House net": the vault and the house market makers are both the team on devnet, so their results add up. */
export const HOUSE_NET_NOTE =
  "On devnet the house market makers and the vault are both run by the team, so the house net adds the bots' result in each event to the vault's.";

/** The /vault "Reading these figures" paragraph, from /api/vault/breakdown totals. Each line is a real figure. */
export function vaultReading(t: { vaultResult: number; vaultFees: number; branchResult: number; liquidationPenalties: number; poolResult: number; houseBotsResult: number | null; houseNet: number | null }, fmt: (v: number) => string): string {
  const parts = [
    `On landed events the vault's result is ${fmt(t.vaultResult)}. By line: fees ${fmt(t.vaultFees)}, the branch perps ${fmt(t.branchResult)} (what the vault earned as the other side of traders in both worlds)${t.liquidationPenalties > 0 ? `, liquidation penalties ${fmt(t.liquidationPenalties)}` : ""}, and the odds pools ${fmt(t.poolResult)}.`,
    "The odds-pool line is repricing: as an event nears its end, arbitrage moves the pool's odds toward the outcome and the pool pays the difference.",
  ];
  if (t.houseBotsResult !== null && t.houseNet !== null) {
    parts.push(
      `On devnet our own house market makers did most of that arbitrage and made ${fmt(t.houseBotsResult)}, so the house net, bots plus vault, is ${fmt(t.houseNet)}. Before program v4 the keeper swept that profit back with an ordinary deposit, which issued shares to the bots, so the share price did not show it.`,
    );
  }
  parts.push("Program v4 is live: the vault re-prices its own pools with reprice_pool, so that arbitrage value stays with LPs, and house profit comes back through vault_donate, which issues no shares and lifts the share price for every LP.");
  return parts.join(" ");
}
