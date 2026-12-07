import idl from "@/lib/idl/if_only.json";

/** Plain words for program errors a trader can actually hit (by name, so they survive renumbering). */
const HUMAN: Record<string, string> = {
  InsufficientMargin: "Not enough margin in this world for that size. Lower the size or leverage, or split more dollars.",
  SlippageExceeded: "The price moved before your trade landed. Try again.",
  VaultGuard: "The vault is at its limit for this world, so only closing and reducing trades go through right now.",
  ReduceOnly: "This event has resolved, so only closing trades go through. Land your position to keep trading it in Reality.",
  SwapTooLarge: "That swap is too large for the odds pool. Try a smaller amount.",
  MinOutNotMet: "The odds moved before your swap landed. Try again.",
  Conservation: "The program stopped this transaction as a safety check. Nothing was moved. Try again, or try a smaller amount.",
  NotResolutionUpdate: "That price update is not the one this event resolves from.",
  ResolverNotAllowed: "Only the admin, the keeper or the approved resolver can resolve this event.",
  BadSourceUrl: "The source link must start with https://.",
  KeeperLimits: "That event is outside the keeper's limits.",
  CreatorFundedEvent: "The vault does not fund creator-funded events.",
  BondLocked: "The bond is in its one-day dispute window. Claim it after that.",
  DisputeWindowOver: "The dispute window for this bond has passed.",
  LpLocked: "Vault shares stay locked for an hour after a deposit. Withdraw after that.",
  VaultBookEmpty: "Vault deposits are paused while the vault has no book value.",
  LandOwnerWindow: "For the first 10 minutes after resolution only the owner can land an account. After that, anyone can, and the keeper lands it for you.",
  PriceTooUncertain: "The price feed is unusually uncertain right now, so new positions are paused for a moment. Closing still works.",
  NotionalTooSmall: "The smallest trade is $1 of notional. Raise the size.",
  AccountNotEmpty: "This account still holds a balance or positions, so it cannot be closed yet.",
  CondAssetMarket: "This event cannot list the asset it is conditioned on.",
  SwapsClosed: "Odds trading has stopped for this event. The pool closes before the worlds do, in the last stretch before resolution.",
  LiquidationCapped: "Nothing can be liquidated right now without breaking the price cap.",
  StalePrice: "This market's price is updating, so new positions are paused for a moment. Closing and reducing still work.",
  TradingClosed: "Trading in this event's worlds has closed. It resolves soon.",
  InsufficientBalance: "Not enough balance in this world. Split more dollars first.",
  // program v4
  LegacyTradeDisabled: "This app version is out of date for the program. Refresh the page and try again.",
  RepriceTooFar: "The pool re-pricing was larger than one step allows. Nothing changed.",
  RepriceNotAllowed: "The odds pool can only be re-priced before its swap cut-off. Nothing changed.",
  VaultNoShares: "The vault has no shares yet, so a donation cannot be credited. Nothing was sent.",
  OwnerUsdcMismatch: "The landing was pointed at a token account that is not your own practice USDC account. Nothing moved; refresh and land again.",
  SweepNotAllowed: "This account is not idle yet, so its rent cannot be swept.",
  BackstopNotReducing: "That unwind would grow the vault's backstop position, so it was refused.",
  OracleAlreadyGrown: "This price oracle already keeps the longer history.",
  TradeAfterLiquidation: "A liquidation just ran in this market. Try again in a second.",
  FallbackTooEarly: "The event resolves from the stored price history only 5 minutes after its time. It resolves on its own; nothing to do.",
};

/** The relayer answers with the IDL's message; map those back to the plain words above. */
const BY_IDL_MSG = new Map<string, string>(
  ((idl as { errors?: { code: number; msg?: string; name: string }[] }).errors ?? [])
    .filter((e) => e.msg && HUMAN[e.name])
    .map((e) => [e.msg!.replace(/\.$/, ""), HUMAN[e.name]]),
);

const PROGRAM_ERRORS = new Map<number, string>(
  ((idl as { errors?: { code: number; msg?: string; name: string }[] }).errors ?? []).map((e) => [e.code, HUMAN[e.name] ?? e.msg ?? e.name]),
);

function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  if (!t) return t;
  const c = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
}

/** One plain sentence for any error thrown while building, signing or relaying a transaction. */
export function explainError(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  const text = raw ?? "";

  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i);
  const dec = text.match(/Error Number: (\d+)/) ?? text.match(/"Custom":\s*(\d+)/);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : null;
  const known = BY_IDL_MSG.get(text.trim().replace(/\.$/, ""));
  if (known) return known;
  if (code !== null) {
    const msg = PROGRAM_ERRORS.get(code);
    if (msg) return sentence(msg);
    if (code === 1) return "Your wallet does not have enough practice USDC for this. Get some from the faucet.";
    if (code === 3012 || code === 3007) return "An account this action needs is missing on devnet. Refresh and try again.";
    if (code === 2006 || code === 2003) return "An account did not match what the program expected. Refresh and try again.";
  }
  if (/insufficient lamports|insufficient funds for rent|Attempt to debit an account but found no record of a prior credit/i.test(text))
    return "This wallet needs a little devnet SOL to open its account for this event.";
  if (/User rejected|rejected the request|declined/i.test(text)) return "The wallet did not sign. Nothing was sent.";
  if (/Blockhash not found|block height exceeded|expired/i.test(text)) return "The transaction expired before it landed. Try again.";
  if (/Failed to fetch|NetworkError|fetch failed/i.test(text)) return "Could not reach the network. Check your connection and try again.";
  if (/Account does not exist|could not find account/i.test(text)) return "An account this action needs does not exist on devnet yet.";
  // Messages we wrote ourselves are already one sentence.
  if (text && text.length < 220 && !/[{}[\]]/.test(text)) return sentence(text);
  return "The program rejected this transaction. Check the amounts and try again.";
}
