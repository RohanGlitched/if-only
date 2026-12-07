import { DocSection, FieldTable, H3, P, UL, LI, Note } from "../Layout";
import { C, CodeBlock } from "../Code";
import { TryRequest } from "../Interactive";
import { AdminKey, Origin, OriginCode, Staleness, UpgradeAuthority } from "../Live";
import { REPO_URL, SDK_PATH } from "@/lib/site";
import { RESOLUTION_RULE, RESOLUTION_SHORT, ADMIN_FALLBACK, IMPACT_API_PRICING, COMPARE_FAQ, devnetSolAnswer } from "@/lib/copy";
import { RELAYER_PAYS_RENT } from "@/lib/data/rent";

function Endpoint({ path, children }: { path: string; children?: React.ReactNode }) {
  return (
    <div className="mt-10 mb-3 flex flex-wrap items-center gap-3 border-t border-line pt-6">
      <span className="rounded-full border border-[color:color-mix(in_srgb,var(--up)_40%,transparent)] px-2.5 py-0.5 font-mono text-xs font-semibold text-up">GET</span>
      <code className="font-mono text-[14px] break-all text-ink">{path}</code>
      {children}
    </div>
  );
}

/** A real response, captured from the live site (trimmed to the first of its 20 rows). */
const IMPACT_EXAMPLE = `{
  "data": "live",
  "generated_at": 1796652987,
  "slot": 530489267,
  "count": 20,
  "impact": [
    {
      "event_id": 17,
      "question": "Will BTC be at or above $48,080 at 00:00 UTC on Monday Dec 14?",
      "status": "open",
      "resolve_ts": 1797206400,
      "symbol": "SOL",
      "spot": 61.082308,
      "c_yes": 67.934273,
      "c_no": 56.876041,
      "impact_usd": 11.058232,
      "impact_pct": 18.103821,
      "source": "traded",
      "model_impact_usd": 11.074864,
      "model_impact_pct": 18.1475,
      "branch_oi_usd": 38739.272509,
      "trades_24h": 69,
      "trades_24h_at_least": true,
      "p_amm": 0.3783,
      "p_model": 0.376988,
      "swaps_open": true,
      "swap_close_ts": 1797199200,
      "odds_note": null,
      "p_perp": 0.380374,
      "gap": 0.002074,
      "summary": "In the YES world SOL is priced 11.06 USD higher than in the NO world.",
      "liquidity": "house market makers"
    }
  ]
}`;

/** A real response, captured from the live site. */
const EVENT_EXAMPLE = `{
  "generated_at": 1796652986,
  "slot": 530489151,
  "event": {
    "id": 17,
    "question": "Will BTC be at or above $48,080 at 00:00 UTC on Monday Dec 14?",
    "kind": "oracle",
    "status": "open",
    "outcome": null,
    "close_ts": 1797205800,
    "resolve_ts": 1797206400,
    "source_url": "https://pyth.network/price-feeds/crypto-btc-usd",
    "condition": {
      "asset": "BTC",
      "cmp": "gte",
      "threshold": 48080
    },
    "odds": {
      "p_amm": 0.3783,
      "p_perp": 0.380374,
      "gap": 0.002074,
      "p_model": 0.376988,
      "swaps_open": true,
      "swap_close_ts": 1797199200,
      "odds_note": null
    },
    "resolution": null,
    "markets": [
      {
        "symbol": "SOL",
        "spot": 61.014297,
        "c_yes": 67.858633,
        "c_no": 56.812713,
        "impact_usd": 11.045919,
        "impact_pct": 18.103821,
        "p_perp": 0.380374,
        "source": "traded",
        "model_impact_usd": 11.074864,
        "model_impact_pct": 18.1475,
        "branch_oi_usd": 38696.138961,
        "trades_24h": 69
      },
      {
        "symbol": "ETH",
        "spot": 1457.260631,
        "c_yes": 1622.375864,
        "c_no": 1357.704597,
        "impact_usd": 264.671267,
        "impact_pct": 18.162246,
        "p_perp": 0.37615,
        "source": "traded",
        "model_impact_usd": 265.22242,
        "model_impact_pct": 18.2068,
        "branch_oi_usd": 34808.165901,
        "trades_24h": 77
      }
    ],
    "liquidity": "house market makers quote from a published model (see /api/indexer/model?event=ID)",
    "volume_usd": 184268.714115,
    "open_interest_usd": 73504.304862,
    "fees": {
      "yes_world": 84.655117,
      "no_world": 45.204802,
      "expected": 60.128856
    },
    "data": "live"
  }
}`;
const CAPTURED_AT = "Dec 7 2026, 14:16 UTC";

export function ImpactApiSection() {
  return (
    <DocSection
      id="impact-api"
      title="Event Impact API"
      lede="What is an event worth to an asset? The branch markets answer that in dollars, every second, and the API serves it as data."
    >
      <P>
        The gap between the YES-world price and the NO-world price is a conditional spread: an estimate of how far the asset moves because of the event. Desks can hedge with it, newsrooms can quote it (for example: how many dollars higher SOL
        is priced in the world where BTC ends the week at or above $48,080), and agents can read it to size trades. Each figure comes with the odds, so readers see the chance and the effect side by side.
      </P>
      <UL>
        <LI>
          <strong className="font-medium text-ink">Impact</strong>: <C>c_yes − c_no</C> in dollars, and as a percent of spot. <C>c_yes</C> is the asset&apos;s mark price inside the YES world, <C>mark = spot × (1 + skew / skew_scale)</C>, and{" "}
          <C>c_no</C> the same in the NO world.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Where the numbers come from today</strong>: on devnet the branch prices and the odds are quoted by house market makers toward a published fair-value model (reference odds from Kalshi
          and Polymarket for macro events, a lognormal model on Binance volatility for price events). The model for any event is at <C>/api/indexer/model?event=ID</C>. The traded impact can sit away from the model while the book catches up, so each row
          also carries the model&apos;s own figure (<C>model_impact_usd</C>) and a <C>source</C> field, and pages show both side by side.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Odds two ways</strong>: <C>p_amm</C> from the pool and <C>p_perp</C> from the branch prices, with the <C>gap</C> between them, plus the model&apos;s <C>p_model</C>. Swaps stop
          before resolution: <C>swaps_open</C> and <C>swap_close_ts</C> say when, and once they have stopped <C>odds_note</C> reads, for example, &ldquo;Pool closed at 75%; model now 93%&rdquo;.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Resolution</strong>: resolved and landed events carry a <C>resolution</C> object with <C>resolved_price</C>, <C>publish_time</C> and <C>resolve_sig</C>. The void world&apos;s
          prices and impact are <C>null</C>.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Pricing</strong>: {IMPACT_API_PRICING}
        </LI>
        <LI>
          <strong className="font-medium text-ink">Provenance</strong>: every response carries the time and slot it was read at, and <C>data</C> says whether it is <C>live</C> devnet data or the site&apos;s <C>preview</C> simulator.
        </LI>
      </UL>
      <Endpoint path="/api/v1/impact" />
      <P className="mt-0">One row per open event and market. Pass <C>?event=8</C> to get every market of one event, including resolved ones. Markets whose worlds are priced the same return no impact.</P>
      <TryRequest path="/api/v1/impact" />
      <CodeBlock code={IMPACT_EXAMPLE} lang="json" title={`Real response from /api/v1/impact, captured ${CAPTURED_AT}, first of ${20} rows`} />
    </DocSection>
  );
}

export function ApiSection() {
  return (
    <DocSection id="api" title="API reference" lede="Public JSON over HTTPS. No key, open CORS, GET only.">
      <UL>
        <LI>
          Base URL: the site you are on, <Origin />.
        </LI>
        <LI>Numbers are plain JSON numbers rounded to 6 decimals: dollars for prices and amounts, 0 to 1 for probabilities, percent for <C>impact_pct</C>. Times are unix seconds.</LI>
        <LI>Responses may be served from a cache for a few seconds. Each one carries <C>generated_at</C> and, when live, the <C>slot</C>.</LI>
        <LI>Errors return a status code and a one-sentence <C>error</C> field that says what to change. Bursts are paced per client and answer 429 with a short wait.</LI>
      </UL>

      <Endpoint path="/api/v1/events" />
      <P className="mt-0">
        Every event, Reality included, in the shape below. Filter with <C>?status=open</C>, <C>resolved</C> or <C>landed</C>. The list wraps events in <C>{"{ data, generated_at, slot, program_id, count, events }"}</C>.
      </P>
      <TryRequest path="/api/v1/events?status=open" />

      <Endpoint path="/api/v1/events/{id}" />
      <P className="mt-0">One event.</P>
      <TryRequest path="/api/v1/events/17" />
      <CodeBlock code={EVENT_EXAMPLE} lang="json" title={`Real response from /api/v1/events/17, captured ${CAPTURED_AT}`} />
      <FieldTable
        caption="Event fields"
        fields={[
          { name: "id", type: "number", desc: "Event id. 0 is Reality, which has no close time and no impact." },
          { name: "kind", type: "string", desc: "oracle, manual or reality." },
          { name: "status, outcome", type: "string", desc: "open, resolved or landed (reality for event 0); outcome is yes, no or null." },
          { name: "close_ts, resolve_ts", type: "number", desc: "When trading in the worlds stops, and when resolution opens." },
          { name: "condition", type: "object | null", desc: "For oracle events: asset, cmp (gte or lt) and threshold." },
          { name: "odds.p_amm", type: "number", desc: "Probability of YES from the pm-AMM pool." },
          { name: "odds.p_perp", type: "number | null", desc: "Probability of YES implied by the headline market's branch prices. Null when they do not bracket spot." },
          { name: "odds.gap", type: "number | null", desc: "p_perp − p_amm." },
          { name: "markets[].c_yes, c_no", type: "number", desc: "Mark price of the asset in the YES and NO worlds." },
          { name: "markets[].impact_usd", type: "number | null", desc: "c_yes − c_no. Null while both worlds price the asset the same." },
          { name: "markets[].impact_pct", type: "number | null", desc: "impact_usd as a percent of spot." },
          { name: "liquidity", type: "string", desc: "Who quotes the market today: house market makers, from the model at /api/indexer/model?event=ID." },
          { name: "volume_usd, open_interest_usd", type: "number", desc: "Branch and pool volume, and open interest at mark." },
          { name: "fees.yes_world, no_world", type: "number", desc: "Fees booked in each world so far." },
          { name: "fees.expected", type: "number", desc: "p · fees_yes + (1 − p) · fees_no." },
          { name: "data", type: "string", desc: "live or preview." },
        ]}
      />

      <H3 id="api-curl">From a terminal</H3>
      <OriginCode lang="bash" code={`curl -s {origin}/api/v1/impact | jq '.impact[] | {symbol, impact_usd, p_amm}'`} />
    </DocSection>
  );
}

const SDK_READ = `import { Connection } from "@solana/web3.js";
import { IfOnlyClient, impliedOdds, eventImpact } from "./sdk/src"; // the sdk/ folder of the repo

const connection = new Connection(process.env.SOLANA_RPC_URL!, "confirmed");
const client = IfOnlyClient.connect(connection); // read-only without a wallet

const event = await client.event(8);
const odds = impliedOdds(event, 0); // { pAmm, pPerp, gap }

const sol = await client.oracle(0); // asset 0 = SOL, prices in 6 decimals
const impact = eventImpact(event, 0, BigInt(sol.price.toString()));
// impact.usd = C_yes - C_no (6 decimals), impact.pct = (C_yes - C_no) / S`;

const SDK_QUOTE = `import { quoteSwap, swapFeeAt, accountPda, eventPda } from "./sdk/src";

// Exactly what the program's swap computes at this second.
// dir 0 pays NO$ and receives YES$ (a bet on YES); amounts in 6 decimals.
const now = Math.floor(Date.now() / 1000);
const fee = swapFeeAt(await client.config(), event, now); // 30 bps at pool open, rising toward the 90 bps cap
const q = quoteSwap(event, 0, 100_000_000n, fee, now);
// q.amountOut, q.fee, q.pYesBefore, q.pYesAfter, q.avgPrice

// PDAs, if you build instructions yourself
const eventAddress = eventPda(8);
const worldAccount = accountPda(8, owner);`;

const SDK_TRADE = `// A venue adds a conditional world to its existing SOL perp (program v3+: trade_v2 with a worst price).
import { quoteFill, worstPrice } from "./sdk/src";

const event = await client.event(eventId);
const cfg = await client.config();
const sol = await client.oracle(0);
const size = 4_000_000n; // long 4 SOL, signed, 6 decimals
const q = quoteFill(event, 0, 0, size, BigInt(sol.price.toString()), cfg); // YES world, market 0 (SOL)

const ixs = [
  await client.openAccountV2Ix(owner, relayer, eventId), // the relayer pays the rent and gets it back later
  await client.splitIx(owner, eventId, 250_000_000), // $250 into both worlds
  await client.tradeV2Ix(owner, eventId, {
    world: 0, // YES world
    marketIdx: 0, // SOL
    sizeDelta: size,
    worstPrice: worstPrice(q.fill, size, 50), // refuse a fill more than 50 bps worse than quoted
  }),
];
// Send with your wallet, or through the If Only fee relayer.`;

export function SdkSection() {
  return (
    <DocSection
      id="sdk"
      title="Branch Engine SDK"
      lede="A TypeScript SDK for reading worlds, quoting trades and building instructions. It lets an existing Solana perp venue offer conditional worlds on its own markets."
    >
      <P>
        The SDK lives in the{" "}
        <a href={SDK_PATH} target="_blank" rel="noreferrer" className="link">
          sdk/ folder of the repo
        </a>{" "}
        (it is not on npm yet): clone{" "}
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="link">
          the repo
        </a>{" "}
        and import from <C>./sdk/src</C>. It ships the program IDL, PDA helpers, account decoders, instruction builders, and off-chain copies of the pm-AMM and perp math that match the program&apos;s results.
      </P>
      <H3 id="sdk-read">Read odds and impact</H3>
      <CodeBlock code={SDK_READ} title="read.ts" />
      <H3 id="sdk-quote">Quote a swap and derive addresses</H3>
      <CodeBlock code={SDK_QUOTE} title="quote.ts" />
      <H3 id="sdk-venue">Add worlds to a venue</H3>
      <P>A venue that already lists SOL, BTC or ETH perps can offer the same markets inside an event&apos;s worlds without building a prediction market:</P>
      <UL>
        <LI>List an event with markets that mirror the venue&apos;s own, and seed its pool at a starting probability.</LI>
        <LI>Route a user&apos;s collateral through split, so one deposit margins both worlds.</LI>
        <LI>Show the branch prices next to the venue&apos;s normal book; trades go to the event&apos;s world markets.</LI>
        <LI>At resolution, landing moves winning positions into Reality at their entry prices. A venue can settle them into its own book from there.</LI>
      </UL>
      <CodeBlock code={SDK_TRADE} title="venue.ts" />
      <FieldTable
        caption="Main exports"
        nameLabel="Export"
        typeLabel="Kind"
        fields={[
          { name: "IfOnlyClient.connect", type: "class", desc: "Typed reads (event, oracle, vault, worldAccount, allEvents) and instruction builders (openAccountV2Ix, splitIx, mergeIx, swapIx, tradeV2Ix, liquidateIx, landIx, createEventIx)." },
          { name: "eventPda, accountPda, oraclePda, vaultPda, lpPda", type: "function", desc: "Program-derived addresses." },
          { name: "impliedOdds, impliedFromMarks", type: "function", desc: "p_amm, p_perp and the gap." },
          { name: "eventImpact", type: "function", desc: "C_yes − C_no in dollars and percent." },
          { name: "quoteSwap, poolPrice, liquidityAt", type: "function", desc: "The pm-AMM, as the program computes it." },
          { name: "quoteFill, worldRisk, liquidationPrice, marginEfficiency", type: "function", desc: "Branch perp pricing and margin." },
          { name: "PYTH_DEVNET, PYTH_RECEIVER", type: "const", desc: "The Pyth accounts and receiver program the oracle reads." },
        ]}
      />
    </DocSection>
  );
}

export function PracticeWalletSection() {
  return (
    <DocSection id="practice-wallet" title="Practice wallet and fee relayer" lede="Try every flow in under a minute, with nothing to install and no devnet SOL to find.">
      <H3 id="pw-how">How the practice wallet works</H3>
      <UL>
        <LI>Choosing the practice wallet creates a new Solana keypair in your browser. The secret key is kept in this browser&apos;s local storage and never sent to our servers.</LI>
        <LI>A new practice wallet receives 1,000 practice USDC from the faucet. The faucet mints our own test token, which has no cash value, and paces requests per wallet.</LI>
        <LI>Solflare, Phantom and Backpack work the same way: you sign as the owner, and the relayer pays the network fee and the rent for new trader accounts, within its hourly budgets.</LI>
      </UL>
      <H3 id="pw-relay">What the relayer checks</H3>
      <P>The browser builds each transaction with the relayer as fee payer and signs it as the owner. Before co-signing, the relayer at <C>/api/relay</C>:</P>
      <UL>
        <LI>accepts only instructions for the If Only program, the SPL token programs, the associated token program and compute budget;</LI>
        <LI>allows its own key only as the fee payer and as the rent payer for new accounts (since program v4 the keeper&apos;s <C>sweep_rent</C> closes empty, landed and never-funded accounts and returns that rent to the relayer);</LI>
        <LI>requires a valid owner signature, simulates the transaction, and refuses anything that would cost it more than a small fee;</LI>
        <LI>paces requests per network and per wallet, and pauses optional traffic if its balance runs low.</LI>
      </UL>
      <H3 id="pw-blink">Trade from a Blink</H3>
      <P>
        Every event has a Blink at <C>ifonlymarkets.xyz/blink/&lt;id&gt;</C>, hosted on this site. It draws the same Solana Action that any Blink client reads (<C>/api/actions/trade</C>, which
        defaults to the first flagship event when no <C>?event</C> is given): one-tap long-if-YES and short-if-NO buttons, plus your own world, direction and amount. You sign once with Solflare or a
        one-tap practice wallet. One transaction funds a new wallet with practice USDC, splits the dollars and opens the position, and the relayer pays the fee and rent, so a wallet with 0 SOL can trade. On a
        phone, Share as Blink opens the system share sheet.
      </P>
      <H3 id="pw-backup">Back up or move your key</H3>
      <P>
        Open the wallet menu and choose <strong className="font-medium text-ink">Back up secret key</strong>. It copies the key in base58, which Solflare, Phantom and Backpack can import. Clearing site data removes the key from this
        browser, so back it up first if you want to keep the account.
      </P>
      <Note>The practice wallet is for devnet only. Use it with practice dollars, and use a wallet such as Solflare for anything you hold with real value.</Note>
    </DocSection>
  );
}

export function RisksSection() {
  return (
    <DocSection id="risks" title="Risks and limits" lede="What to know before you trade, stated plainly.">
      <FieldTable
        code={false}
        nameLabel="Topic"
        typeLabel="Area"
        fields={[
          { name: "Devnet only", type: "Network", desc: "If Only runs on Solana devnet with practice USDC. Balances have no cash value, and devnet itself can be reset or slow at times." },
          { name: "Leverage", type: "Trading", desc: "Positions can be liquidated per world when equity, valued on the curve at a 10-minute average of the world's premium, falls below 5% maintenance. Up to 10x before an event and 20x after landing." },
          { name: "Landing", type: "Trading", desc: "Landed positions are marked to spot at once. A winning-world position already under maintenance can be liquidated as it lands." },
          { name: "Losing world", type: "Trading", desc: "Balances and positions in the world that does not happen are void. The refund comes from the dollars you kept in the other world." },
          {
            name: "Oracle",
            type: "Prices",
            desc: (
              <>
                Prices come from Pyth. The program rejects prices older than <Staleness />, and actions that add risk also need a confidence interval within 2% of the price. While the devnet ETH feed runs stale, ETH branch markets are reduce-only.
              </>
            ),
          },
          { name: "Price events", type: "Events", desc: RESOLUTION_SHORT },
          {
            name: "Macro events",
            type: "Events",
            desc: (
              <>
                Manual events, such as the Fed and CPI decisions, can only be resolved by an allowlisted resolver: the admin <AdminKey /> or the keeper. If the resolver has not acted 24 hours after the resolve time, the admin may. Listings are curated during the beta.
              </>
            ),
          },
          {
            name: "Keys",
            type: "Trust",
            desc: (
              <>
                On devnet the admin key <AdminKey /> sets parameters and oracles, resolves macro events, can slash a creator&apos;s bond and can move vault allocations. {ADMIN_FALLBACK} These powers have no timelock today. The program&apos;s upgrade
                authority is <UpgradeAuthority />. For mainnet: a multisig with a timelock, and an external audit.
              </>
            ),
          },
          {
            name: "House market makers",
            type: "Liquidity",
            desc: "On devnet, house market makers quote every market toward a published model so there is always a price. Their wallets are labelled on the stats page, and their volume is included in every figure. Where the traded book is still off the model, pages show both.",
          },
          { name: "World Vault", type: "Liquidity", desc: "The vault takes the other side of trades in both worlds. Its per-world solvency guard pauses new risk when traders' profits approach its balance." },
          { name: "pm-AMM liquidity", type: "Odds", desc: "Pool depth shrinks toward resolution, so the same trade moves the odds more late in an event. Quotes show the price impact first." },
          {
            name: "Pool re-pricing",
            type: "Odds",
            desc: "The keeper re-centres each event's odds pool toward the published model with reprice_pool, inside the World Vault's books. The program caps one call at 10 points of probability. The keeper also holds itself to at most 5 points per event per minute, sends no move under 0.1 point, and never re-prices in a slot with someone else's trade or swap on that event. These are operator rules enforced by the keeper until the next program version puts them on chain.",
          },
          {
            name: "Sponsored fees",
            type: "Network",
            desc: "A relayer pays devnet fees and the rent of new accounts within shared hourly and daily budgets, and the program returns most of that rent to it. If it runs low, sponsored transactions pause for a while and the site shows a notice; nothing in your wallet is affected.",
          },
        ]}
      />
    </DocSection>
  );
}

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "Is this a prediction market or a perp exchange?",
    a: "Both, joined at the dollar. The prediction market sets the exchange rate between YES$ and NO$, and the perps trade inside each world with those dollars as margin.",
  },
  {
    q: "Why would I want a position that only exists if something happens?",
    a: "Because your view is usually conditional. You might expect SOL to rally if a rate cut happens and drift if it does not. Here you can express each half separately, with one dollar, and pay nothing in the world you have no view on.",
  },
  {
    q: "What happens to my position when the event resolves?",
    a: "In the world that happens, your balance and positions land in Reality at their entry prices and keep trading as normal perps. In the world that does not, they are void.",
  },
  {
    q: "Where do the odds come from?",
    a: "The headline odds come from the pm-AMM pool that trades YES$ against NO$. The branch perp prices give a second reading, shown as odds from perps once both worlds are priced. On devnet, house market makers quote both from a published model.",
  },
  {
    q: "Who resolves events?",
    a: `${RESOLUTION_RULE} ${ADMIN_FALLBACK} The Fed and CPI events are resolved from their public source by the If Only admin key, which is named in Risks and limits.`,
  },
  {
    q: "Can I list my own event?",
    a: "You can propose one on the events page. Listings are curated during the beta. On chain, a public creator funds their own pool and posts a bond that can be slashed for a bad resolution, and earns 10% of the event's fees.",
  },
  {
    q: "Do I need devnet SOL?",
    a: devnetSolAnswer(RELAYER_PAYS_RENT),
  },
  ...COMPARE_FAQ,
];

export function FaqSection() {
  return (
    <DocSection id="faq" title="FAQ">
      <div className="max-w-[760px] border-y border-line">
        {FAQ.map((f) => (
          <details key={f.q} className="group border-b border-line last:border-b-0">
            <summary className="flex min-h-[56px] cursor-pointer items-center justify-between gap-4 py-3.5 text-base font-medium text-ink transition-colors hover:text-ink-2">
              {f.q}
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0 text-ink-3 transition-transform group-open:rotate-45">
                <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="max-w-[68ch] pr-8 pb-5 text-base leading-[1.7] text-ink-2">{f.a}</div>
          </details>
        ))}
      </div>
    </DocSection>
  );
}
