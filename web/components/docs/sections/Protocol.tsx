import { DocSection, FieldTable, H3, P, UL, LI, Note } from "../Layout";
import { LiveParams } from "../LiveParams";
import { C } from "../Code";
import { Staleness } from "../Live";
import { RESOLUTION_PATH_NOTE } from "@/lib/copy";

const explorer = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

function Seeds({ seeds }: { seeds: string }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
      <span>PDA seeds</span>
      <code className="rounded-[8px] border border-line bg-[color:color-mix(in_srgb,var(--raised)_70%,transparent)] px-2 py-0.5 font-mono text-xs text-ink">{seeds}</code>
    </div>
  );
}

export function FeesSection() {
  return (
    <DocSection id="fees" title="Fees" lede="Four small fees, all booked inside the world where they are paid. Splitting and merging are free.">
      <FieldTable
        code={false}
        nameLabel="Fee"
        typeLabel="Rate"
        fields={[
          { name: "Branch taker fee", type: "6 bps", desc: "Of the notional of every branch perp trade, in that world's dollars." },
          { name: "Swap fee", type: "30 → 90 bps", desc: "Of the input to a pm-AMM swap, in the input world's dollars. 30 bps when the pool opens, rising linearly over the pool's life (swap_fee_ramp_pct 200) toward a 90 bps cap (swap_fee_max_bps) at resolution. Price-event pools stop swaps a quarter of their life early, so their fee tops out near 75 bps." },
          { name: "Landing fee", type: "2 bps", desc: "Of the winning-world balance moved into Reality when it lands." },
          { name: "Split and merge", type: "Free", desc: "Moving between USDC and conditional dollars costs nothing." },
          { name: "Liquidation penalty", type: "1%", desc: "Of the notional closed. It goes to the World Vault, and 20% of it goes to whoever called the liquidation." },
        ]}
      />
      <H3 id="fee-split">Where fees go</H3>
      <P>
        Every fee is split three ways: 70% to the World Vault, the liquidity providers who take the other side of every trade; 20% to the protocol; and 10% to the event&apos;s creator. Fees are booked per world, so the fees earned in the
        world that does not happen are void at resolution. That is why the stats page reports expected revenue, <C>p · fees_yes + (1 − p) · fees_no</C>, alongside fees booked.
      </P>
      <P>
        Event creators earn 10% of the event&apos;s fees. On chain, a public creator funds their own pool rather than the World Vault and posts a bond in USDC that can be slashed if the event is resolved against its source. During the beta,
        this site lists events by curation; anyone can propose one on the events page.
      </P>
      <LiveParams />
    </DocSection>
  );
}

export function AccountsSection() {
  return (
    <DocSection
      id="accounts"
      title="Program accounts"
      lede="All state lives in program-derived accounts. Amounts are 6-decimal integers; world index 0 is YES and 1 is NO."
    >
      <H3 id="acct-config">Config</H3>
      <Seeds seeds='["config"]' />
      <FieldTable
        fields={[
          { name: "admin, keeper", type: "Pubkey", desc: "Admin sets parameters; the keeper key may post fallback prices on local validators only." },
          { name: "usdc_mint, vault_usdc", type: "Pubkey", desc: "The practice USDC mint and the vault's token account (PDA [\"vault_usdc\"])." },
          { name: "protocol", type: "Pubkey", desc: "Collects the protocol share of fees." },
          { name: "taker_fee_bps, swap_fee_bps, land_fee_bps", type: "u16", desc: "6, 30 and 2. The swap fee then ramps: swap_fee_ramp_pct 200, swap_fee_max_bps 90; swaps stop at least swap_cutoff_min 300 s before resolution." },
          { name: "fee_split", type: "[u16; 3]", desc: "Vault, protocol and creator shares: 70 / 20 / 10." },
          { name: "im_bps, mm_bps, liq_penalty_bps", type: "u16", desc: "1000 (10x), 500 and 100." },
          { name: "max_premium_bps", type: "u16", desc: "1500: no world may trade more than 15% from spot." },
          { name: "bond_usdc", type: "u64", desc: "Bond for permissionless events." },
        ]}
      />
      <H3 id="acct-oracle">Oracle</H3>
      <Seeds seeds='["oracle", asset_id: u8]' />
      <FieldTable
        fields={[
          { name: "asset_id, symbol", type: "u8, [u8; 8]", desc: "0 SOL, 1 BTC, 2 ETH." },
          { name: "feed_id, pyth_account", type: "[u8; 32], Pubkey", desc: "The Pyth feed and its sponsored PriceUpdateV2 account." },
          { name: "price, conf, publish_ts", type: "u64, u64, i64", desc: "The latest verified price, in 6 decimals." },
          { name: "history", type: "ring of 128", desc: "The last 128 (ts, price) samples, used to resolve oracle events and to draw charts." },
        ]}
      />
      <H3 id="acct-vault">Vault and LP positions</H3>
      <Seeds seeds='["vault"] and ["lp", owner]' />
      <FieldTable
        fields={[
          { name: "total_shares", type: "u128", desc: "LP shares outstanding." },
          { name: "free_usdc, allocated", type: "u64", desc: "USDC not yet given to events, and USDC allocated to event escrows." },
          { name: "fees_earned_yes/no", type: "u64", desc: "Aggregate fees earned in each world." },
          { name: "pnl_realized", type: "i64", desc: "Realized profit or loss against traders." },
          { name: "LpPosition.shares", type: "u128", desc: "An owner's shares. Share value is (free + allocated) / shares, updated when allocations are reclaimed." },
        ]}
      />
      <H3 id="acct-event">Event</H3>
      <Seeds seeds='["event", id: u64 le]' />
      <FieldTable
        fields={[
          { name: "id, creator, question, category, source_url", type: "", desc: "What the event is and who listed it." },
          { name: "kind", type: "u8", desc: "0 oracle condition (asset, ≥ or <, threshold), 1 manual resolver, 2 Reality." },
          { name: "close_ts, resolve_ts", type: "i64", desc: "Trading in the worlds and the pool stops at close; resolution opens at resolve_ts." },
          { name: "status, outcome", type: "u8", desc: "0 open, 1 resolved, 2 landed; outcome 0 YES or 1 NO." },
          { name: "escrow, total_split", type: "PDA, u64", desc: "Token account [\"escrow\", id] that holds every split dollar." },
          {
            name: "markets[3]",
            type: "Market",
            desc: "Per market: asset_id, skew_scale, and per world skew, oi_long, oi_short, volume_usd and entry_sum (used for the vault's unrealised profit).",
          },
          { name: "vault_bal, protocol_bal, creator_bal", type: "[u64; 2]", desc: "Ledger balances in each world." },
          { name: "pool_x, pool_y, pool_l0, pool_t0", type: "", desc: "pm-AMM reserves (YES$, NO$), starting liquidity and creation time." },
          { name: "pool_volume, pool_fees_yes/no", type: "u64", desc: "Pool statistics." },
          { name: "n_accounts, n_open, fees_total[2], trades", type: "", desc: "Event statistics. Landing the vault requires n_open to reach zero." },
        ]}
      />
      <H3 id="acct-world">WorldAccount</H3>
      <Seeds seeds='["acct", event_id: u64 le, owner]' />
      <FieldTable
        fields={[
          { name: "owner, event_id", type: "", desc: "One account per trader per event. Reality is event 0." },
          { name: "bal", type: "[i64; 2]", desc: "Conditional dollars in the YES and NO worlds." },
          { name: "pos", type: "[[Pos; 3]; 2]", desc: "Positions by world and market. Pos is a signed size and an entry price." },
          { name: "landed", type: "bool", desc: "Set once the winning world has moved to Reality." },
          { name: "realized_pnl, fees_paid", type: "[i64; 2], u64", desc: "Running totals for the portfolio page." },
        ]}
      />
    </DocSection>
  );
}

export function InstructionsSection() {
  return (
    <DocSection id="instructions" title="Instructions" lede="What each instruction does, who can call it, and what the program checks before it changes anything.">
      <FieldTable
        code="name"
        nameLabel="Instruction"
        typeLabel="Who can call"
        fields={[
          { name: "split", type: "Owner", desc: "USDC in, one YES$ and one NO$ out per dollar. On a resolved event or Reality, only the winning world is credited." },
          { name: "merge", type: "Owner", desc: "One of each back to one USDC. Checks margin in each world after the withdrawal." },
          { name: "swap", type: "Owner", desc: "YES$ for NO$ or back through the pm-AMM, with min_out. Stops at close_ts. Checks margin in the paying world." },
          {
            name: "trade",
            type: "Owner",
            desc: (
              <>
                Opens, adds, reduces or flips a branch perp. Checks oracle freshness (<Staleness />
                ), the premium cap, max slippage, initial margin and the vault solvency guard.
              </>
            ),
          },
          { name: "liquidate", type: "Anyone", desc: "v4: a world is liquidatable when its equity on the skew curve at the world's time-weighted premium (an EMA with a 10-minute time constant, liq_ema_secs 600) is below maintenance, so a push must be held for minutes to count. Each position fills at the worse, for the account, of the live curve and the EMA curve. The size moves into an implicit vault backstop without moving the skew, so a push and its unwind earn nothing. Pays the penalty to the vault and a fifth of it to the caller; never in the same slot as a trade that moved the skew." },
          { name: "resolve_oracle", type: "Anyone", desc: "After resolve_ts, v4 resolves at once from a stored sample that straddles resolve_ts (prev_publish_time < resolve_ts ≤ publish_time), or from that canonical Pyth update when it is passed in. Only when neither exists does the fallback run: from resolve_ts + 300, the earliest stored sample at or after resolve_ts." },
          { name: "reprice_pool, vault_donate", type: "Keeper, anyone", desc: "v4: reprice_pool re-centres a vault-funded odds pool at a target probability (1%–99%, at most 10 points a call, before the swap cut-off), moving the difference to or from the vault's own ledger in each world, so arbitrage value stays with LPs. vault_donate adds USDC to free USDC with no shares issued (Vault.donated); the keeper returns the house market makers' profit with it." },
          { name: "sweep_rent", type: "Payer or keeper", desc: "v4: closes an empty trader account whose rent someone else paid (the relayer) and sends the rent back to that payer: landed accounts, accounts of resolved events, and never-funded accounts an hour old." },
          { name: "resolve_manual", type: "Resolver, admin", desc: "After resolve_ts, by the allowlisted resolver named at creation. The admin may also resolve a price event by hand if nobody has resolved it from Pyth an hour after resolve_ts." },
          { name: "land", type: "Owner, then anyone", desc: "Moves an owner's winning-world balance (minus 2 bps) and positions into their Reality account at entry prices. Only the owner may land for the first 10 minutes after resolution; anyone may after that." },
          { name: "land_vault", type: "Anyone", desc: "Once every account has landed: moves the vault, protocol and creator balances and the escrow remainder to Reality." },
          { name: "create_event", type: "Anyone", desc: "Lists an event with markets and a pool seeded at p0. The admin and keeper may fund it from the vault; a public creator funds the pool and posts a slashable bond." },
          { name: "open_account", type: "Owner", desc: "Creates the trader's WorldAccount for an event." },
          { name: "vault_deposit, vault_withdraw", type: "LP", desc: "Mint or burn vault shares. Withdrawals draw only on free USDC." },
          { name: "claim_fees, claim_bond", type: "Protocol, creator", desc: "Withdraw fee balances from Reality ledgers, and the creator's bond after a clean resolution." },
          { name: "sample", type: "Anyone", desc: "Reads the Pyth account and appends to the oracle's history. The keeper calls it about every 10 s." },
          { name: "quote_swap", type: "View", desc: "Returns the exact swap result at the current time, for simulation." },
          { name: "init_config, set_params, init_oracle, set_oracle, vault_allocate, vault_reclaim, create_reality", type: "Admin", desc: "Setup and parameter changes." },
          { name: "post_price", type: "Keeper", desc: "Fallback price source for local validators and tests. Disabled on devnet by config." },
        ]}
      />
      <Note>
        Every instruction that needs a price receives the Pyth account and reads the newest update. The Oracle account also stores the last verified price, its confidence and publish time, plus a short sample history; when the passed
        update is not newer, the stored value is used. If the price is older than the configured limit (<Staleness />), a risk-increasing instruction stops instead of using it.
      </Note>
    </DocSection>
  );
}

const PYTH = [
  { sym: "SOL", account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d" },
  { sym: "BTC", account: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo", feed: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43" },
  { sym: "ETH", account: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC", feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace" },
];

export function OracleSection() {
  return (
    <DocSection id="oracle" title="Oracle" lede="Prices come from Pyth's sponsored price accounts on Solana devnet. No API key is involved.">
      <div className="my-6 border-y border-line">
        {PYTH.map((p) => (
          <div key={p.sym} className="grid gap-1.5 border-b border-line py-4 last:border-b-0 md:grid-cols-[72px_1fr] md:gap-5">
            <div className="text-sm font-semibold text-ink">{p.sym}/USD</div>
            <div className="min-w-0">
              <a href={explorer(p.account)} target="_blank" rel="noreferrer" className="link font-mono text-xs break-all">
                {p.account}
              </a>
              <div className="mt-1 font-mono text-[12px] break-all text-ink-3">feed {p.feed}</div>
            </div>
          </div>
        ))}
      </div>
      <UL>
        <LI>
          The accounts are <C>PriceUpdateV2</C> accounts owned by the Pyth receiver <C>rec5EKMG…LtFJ</C>. The program parses them by hand, requires full Wormhole verification, checks the owner and the feed id, and converts the price to 6
          decimals using the exponent.
        </LI>
        <LI>
          A price older than the configured limit is rejected: <Staleness />. Actions that add risk also need a confidence interval within 2% of the price. On devnet the sponsored ETH feed often runs 120 to 170 seconds old, so while it does, ETH branch markets are reduce-only.
        </LI>
        <LI>
          Each oracle keeps a ring buffer of the last 128 samples. A new sample is added when the publish time is more than 5 seconds after the last one, during any instruction that reads the price and through the permissionless{" "}
          <C>sample</C> crank.
        </LI>
        <LI>
          Oracle events resolve from the canonical Pyth update, the one with <C>prev_publish_time &lt; resolve_ts ≤ publish_time</C>, when it is passed with the call. Without it, from <C>resolve_ts + 300</C> the earliest stored sample at or after <C>resolve_ts</C> decides the outcome; if the keeper is briefly away, anyone can call <C>sample</C>. If nobody has resolved the event an hour after <C>resolve_ts</C>, the admin may resolve it by hand. {RESOLUTION_PATH_NOTE}
        </LI>
      </UL>
    </DocSection>
  );
}
