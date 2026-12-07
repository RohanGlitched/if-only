use anchor_lang::prelude::*;

#[error_code]
pub enum IfOnlyError {
    #[msg("Only the admin can do this")]
    NotAdmin,
    #[msg("Only the keeper or admin can post prices")]
    NotKeeper,
    #[msg("Only this event's resolver can resolve it")]
    NotResolver,
    #[msg("Only the protocol fee account or the event creator can claim fees")]
    NotFeeClaimant,
    #[msg("Only the event creator can do this")]
    NotCreator,
    #[msg("Trading is paused")]
    Paused,
    #[msg("A parameter is out of range")]
    BadParams,
    #[msg("Fee split must add up to 100%")]
    BadFeeSplit,
    #[msg("Unknown asset")]
    BadAsset,
    #[msg("This oracle is not for the expected asset")]
    OracleMismatch,
    #[msg("The price account does not belong to this oracle")]
    PythAccountMismatch,
    #[msg("The price account is not a Pyth price update")]
    PythNotPriceUpdate,
    #[msg("The Pyth price update is not fully verified")]
    PythNotVerified,
    #[msg("The Pyth price update is for a different feed")]
    PythFeedMismatch,
    #[msg("The oracle price is not positive")]
    BadPrice,
    #[msg("The oracle price is stale; try again in a few seconds")]
    StalePrice,
    #[msg("Manual price posting is disabled for this oracle")]
    ManualOracleDisabled,
    #[msg("A posted price must be newer than the last one and not in the future")]
    BadPriceTimestamp,
    #[msg("Price accounts for this event's markets are missing or out of order")]
    MissingPriceAccounts,
    #[msg("Question or source URL is too long")]
    TextTooLong,
    #[msg("An event needs 1 to 3 markets with distinct assets")]
    BadMarkets,
    #[msg("Close time must be in the future and no later than the resolve time")]
    BadTimes,
    #[msg("Starting probability must be between 1% and 99%")]
    BadProbability,
    #[msg("The vault allocation is too small to seed the pool")]
    AllocTooSmall,
    #[msg("The vault allocation is above the limit for public events")]
    AllocTooLarge,
    #[msg("The vault does not have enough free USDC")]
    VaultInsufficientFree,
    #[msg("Reality already exists or the event id is wrong")]
    BadEventId,
    #[msg("This event is not open")]
    EventNotOpen,
    #[msg("This event is not resolved yet")]
    EventNotResolved,
    #[msg("This event has already landed")]
    EventLanded,
    #[msg("This is not allowed on Reality")]
    RealityNotAllowed,
    #[msg("Trading in this event's worlds has closed")]
    TradingClosed,
    #[msg("It is too early to resolve this event")]
    TooEarlyToResolve,
    #[msg("This event is not resolved by an oracle")]
    NotOracleEvent,
    #[msg("This event is not resolved by hand")]
    NotManualEvent,
    #[msg("No oracle sample in the resolution window yet; call sample first")]
    NoResolutionSample,
    #[msg("Outcome must be 0 (YES) or 1 (NO)")]
    BadOutcome,
    #[msg("World must be 0 (YES) or 1 (NO)")]
    BadWorld,
    #[msg("That world lost; it no longer exists")]
    LosingWorld,
    #[msg("Only world 0 exists in Reality")]
    RealityWorldOnly,
    #[msg("Market index out of range")]
    BadMarket,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Not enough balance in this world")]
    InsufficientBalance,
    #[msg("Not enough margin: equity would fall below the initial margin")]
    InsufficientMargin,
    #[msg("The skew premium would exceed the cap; trade a smaller size")]
    PremiumCap,
    #[msg("Fill price moved more than your slippage limit")]
    SlippageExceeded,
    #[msg("The world vault cannot cover open profits; only risk-reducing trades are allowed")]
    VaultGuard,
    #[msg("After resolution only risk-reducing trades are allowed; land first")]
    ReduceOnly,
    #[msg("This account has already landed")]
    AlreadyLanded,
    #[msg("This account is not owned by the signer")]
    NotOwner,
    #[msg("The account is healthy and cannot be liquidated")]
    NotLiquidatable,
    #[msg("You cannot liquidate your own account")]
    SelfLiquidation,
    #[msg("Swap direction must be 0 (buy YES) or 1 (buy NO)")]
    BadDirection,
    #[msg("Output is below your minimum")]
    MinOutNotMet,
    #[msg("The pool has no liquidity")]
    PoolEmpty,
    #[msg("Pool math did not converge")]
    PoolMath,
    #[msg("Swap is too large for the pool")]
    SwapTooLarge,
    #[msg("Some accounts in this event have not landed yet")]
    AccountsNotLanded,
    #[msg("Reality has no market for this asset")]
    NoRealityMarket,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Not enough shares")]
    InsufficientShares,
    #[msg("Math overflow")]
    Overflow,
    #[msg("Token mint does not match the configured USDC mint")]
    WrongMint,
    #[msg("Wrong escrow account for this event")]
    WrongEscrow,
    #[msg("Wrong token program")]
    WrongTokenProgram,
    // ---- added in v2 (appended so earlier error codes keep their numbers)
    #[msg("Ledger conservation check failed")]
    Conservation,
    #[msg("This price update is not the first one at or after resolve_ts (needs prev_publish_time < resolve_ts <= publish_time)")]
    NotResolutionUpdate,
    #[msg("The resolver must be the admin, the keeper or the allowlisted resolver")]
    ResolverNotAllowed,
    #[msg("Source URL must be empty or start with https://")]
    BadSourceUrl,
    #[msg("Keeper events must be oracle events near the money (threshold within 0.5%, p0 25-75%) and within the keeper limits")]
    KeeperLimits,
    #[msg("The vault cannot allocate to or reclaim from a creator-funded event")]
    CreatorFundedEvent,
    #[msg("The bond is still in its dispute window")]
    BondLocked,
    #[msg("The dispute window has passed")]
    DisputeWindowOver,
    #[msg("LP shares are locked for an hour after a deposit")]
    LpLocked,
    #[msg("The vault has no book value; deposits are paused")]
    VaultBookEmpty,
    #[msg("Only the owner can land in the first 10 minutes after resolution")]
    LandOwnerWindow,
    #[msg("The oracle price is too uncertain (confidence too wide) for a risk-increasing action")]
    PriceTooUncertain,
    #[msg("Trade notional is below the $1 minimum")]
    NotionalTooSmall,
    #[msg("The account still holds a balance or positions")]
    AccountNotEmpty,
    #[msg("A branch market cannot trade the asset an oracle event is conditioned on")]
    CondAssetMarket,
    #[msg("Swaps have stopped for this event")]
    SwapsClosed,
    #[msg("Nothing could be liquidated within the premium cap")]
    LiquidationCapped,
    // ---- added in v3
    #[msg("The rent refund must go to the account's rent payer (pass it as remaining account 0)")]
    RentPayerMismatch,
    #[msg("This market had a trade in this slot; liquidate in a later slot")]
    LiquidationSameSlot,
    #[msg("The fill is worse than your worst acceptable price")]
    WorstPriceExceeded,
    #[msg("Without the canonical Pyth update, oracle events resolve from history only 300 s after resolve_ts")]
    FallbackTooEarly,
    #[msg("The vault must keep its free USDC floor after an allocation")]
    VaultFreeFloor,
    #[msg("Only the account's rent payer can reclaim its rent")]
    NotRentPayer,
    #[msg("This market had a liquidation in this slot; trade in a later slot")]
    TradeAfterLiquidation,
    // ---- added in v4
    #[msg("The legacy trade instruction is disabled; use trade_v2")]
    LegacyTradeDisabled,
    #[msg("The re-pricing moves the pool further than the per-call limit")]
    RepriceTooFar,
    #[msg("The pool cannot be re-priced now (open, vault-funded events before the swap cut-off only)")]
    RepriceNotAllowed,
    #[msg("The vault has no shares to donate to")]
    VaultNoShares,
    #[msg("The token account is not the owner's USDC account")]
    OwnerUsdcMismatch,
    #[msg("The keeper may sweep only landed, resolved-event or long-idle accounts")]
    SweepNotAllowed,
    #[msg("The unwind must shrink the vault backstop's position")]
    BackstopNotReducing,
    #[msg("The oracle already has the history extension")]
    OracleAlreadyGrown,
}
