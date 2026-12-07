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
    "Size flash pools to their demand: a smaller pool loses less when the odds settle.",
    "A swap fee that rises as resolution nears, so late, near-certain trades pay for the move they take from the pool.",
    "A vault-owned re-pricing keeper that moves the pool to fair odds first, so that value stays with LPs.",
  ],
} as const;

/** "House net": the vault and the house market makers are both the team on devnet, so their results add up. */
export const HOUSE_NET_NOTE =
  "On devnet the house market makers and the vault are both run by the team, so the house net adds the bots' result in each event to the vault's.";
