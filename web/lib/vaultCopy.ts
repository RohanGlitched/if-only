/** Copy for the vault and resolution facts, shared by the pages and the redesign. Plain, neutral words. */
/** How a price event resolves, with the admin fallback, in one paragraph (matches the program and README). */
export const PRICE_EVENT_RESOLUTION =
  "Price events resolve from Pyth. Anyone can submit the canonical update, the one Pyth print whose previous publish time is before the resolve time and whose publish time is at or after it. If none is submitted, from 5 minutes after the resolve time the program uses the earliest stored sample at or after it. If nobody has resolved an hour after the resolve time, the admin may resolve it by hand.";

/** The keys row on the vault page: who can do what on devnet. */
export const VAULT_KEYS_TEXT =
  "On devnet one admin key resolves the Fed and CPI events, sets parameters and holds the program's upgrade authority. Price events resolve from Pyth; if nobody has resolved one an hour after its resolve time, the admin may resolve it by hand. The mainnet plan is a multisig with a timelock.";

/** Why short flash events cost LPs, and what changes it. Plain, neutral wording for the vault page. */
export const VAULT_FLASH_COST = {
  title: "Why short flash events cost the vault",
  body:
    "The vault seeds each odds pool. Near the end of a short price event, once the price is clearly past the threshold, traders buy the likely side until the pool reads about 99%. The pool sold that side at the older, lower odds, so the vault pays the difference. This is loss-versus-rebalancing, the standard cost of an automated market maker quoting a price that is about to be settled.",
  fixes: [
    "Shipped: flash events sized to their demand ($750 of vault allocation each), so a pool loses less when the odds settle.",
    "Shipped in program v3: a swap fee that rises from 30 bps at pool open to 90 bps at resolution, and swaps that stop at least 5 minutes before the end, so late, near-certain trades pay for the move they take from the pool.",
    "Coming in program v4: the vault re-prices its own pools (reprice_pool), and the house market makers' profit comes back through vault_donate, which adds USDC without issuing shares, so that value stays with LPs.",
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
      `On devnet our own house market makers do most of that arbitrage and made ${fmt(t.houseBotsResult)}, so the house net, bots plus vault, is ${fmt(t.houseNet)}. Today the keeper sweeps that profit back with an ordinary deposit, which issues new shares to the bots, so the share price does not show it yet.`,
    );
  }
  parts.push("Program v4 moves the repricing inside the vault (reprice_pool) and returns house profit with vault_donate, which issues no shares, so it lifts the share price for every LP.");
  return parts.join(" ");
}
