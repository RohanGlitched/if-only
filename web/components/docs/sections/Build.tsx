import { DocSection, FieldTable, H3, P, UL, LI, Note } from "../Layout";
import { C, CodeBlock } from "../Code";
import { TryRequest } from "../Interactive";

function Endpoint({ path, children }: { path: string; children?: React.ReactNode }) {
  return (
    <div className="mt-8 mb-3 flex flex-wrap items-center gap-2.5">
      <span className="rounded-[6px] bg-up/15 px-2 py-0.5 text-xs font-semibold text-up">GET</span>
      <code className="font-mono text-[14px] break-all text-ink">{path}</code>
      {children}
    </div>
  );
}

const IMPACT_EXAMPLE = `{
  "data": "live",
  "generated_at": 1765102800,
  "slot": 401234567,
  "count": 1,
  "impact": [
    {
      "event_id": 2,
      "question": "Will the Federal Reserve cut its policy rate at the next FOMC meeting?",
      "status": "open",
      "resolve_ts": 1765996200,
      "symbol": "SOL",
      "spot": 182.41,
      "c_yes": 187.12,
      "c_no": 175.72,
      "impact_usd": 11.4,
      "impact_pct": 6.249657,
      "p_amm": 0.62,
      "p_perp": 0.586842,
      "gap": -0.033158,
      "summary": "The market prices YES at +11.40 USD on SOL versus NO."
    }
  ]
}`;

const EVENT_EXAMPLE = `{
  "generated_at": 1765102800,
  "slot": 401234567,
  "event": {
    "id": 2,
    "question": "Will the Federal Reserve cut its policy rate at the next FOMC meeting?",
    "kind": "manual",
    "status": "open",
    "outcome": null,
    "close_ts": 1765995300,
    "resolve_ts": 1765996200,
    "source_url": "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    "condition": null,
    "odds": { "p_amm": 0.62, "p_perp": 0.586842, "gap": -0.033158 },
    "markets": [
      {
        "symbol": "SOL",
        "spot": 182.41,
        "c_yes": 187.12,
        "c_no": 175.72,
        "impact_usd": 11.4,
        "impact_pct": 6.249657,
        "p_perp": 0.586842
      }
    ],
    "volume_usd": 1250000,
    "open_interest_usd": 310000,
    "fees": { "yes_world": 820.5, "no_world": 512.25, "expected": 703.365 },
    "data": "live"
  }
}`;

export function ImpactApiSection() {
  return (
    <DocSection
      id="impact-api"
      title="Event Impact API"
      lede="What is an event worth to an asset? The branch markets answer that in dollars, every second, and the API serves it as data."
    >
      <P>
        The gap between the YES-world price and the NO-world price is a conditional spread: the market&apos;s estimate of how far the asset moves because of the event. Desks can hedge with it, newsrooms can quote it (for example: the
        market prices a rate cut at a set number of dollars on SOL), and agents can read it to size trades. Each figure comes with the two implied probabilities, so readers see the odds and the effect side by side.
      </P>
      <UL>
        <LI>
          <strong className="font-medium text-ink">Impact</strong>: <C>c_yes − c_no</C> in dollars, and as a percent of spot.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Odds two ways</strong>: <C>p_amm</C> from the pool and <C>p_perp</C> from the branch prices, with the <C>gap</C> between them.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Provenance</strong>: every response carries the time and slot it was read at, and <C>data</C> says whether it is <C>live</C> devnet data or the site&apos;s <C>preview</C> simulator.
        </LI>
      </UL>
      <Endpoint path="/api/v1/impact" />
      <P className="mt-0">One row per open event and market. Pass <C>?event=2</C> to get every market of one event, including resolved ones.</P>
      <TryRequest path="/api/v1/impact" />
      <CodeBlock code={IMPACT_EXAMPLE} lang="json" title="Example response (values are illustrative)" />
    </DocSection>
  );
}

export function ApiSection() {
  return (
    <DocSection id="api" title="API reference" lede="Public JSON over HTTPS. No key, open CORS, GET only.">
      <UL>
        <LI>Base URL: the site you are on, for example <C>https://ifonlymarkets.xyz</C>.</LI>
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
      <TryRequest path="/api/v1/events/1" />
      <CodeBlock code={EVENT_EXAMPLE} lang="json" title="Example response (values are illustrative)" />
      <FieldTable
        caption="Event fields"
        fields={[
          { name: "id", type: "number", desc: "Event id. 0 is Reality." },
          { name: "kind", type: "string", desc: "oracle, manual or reality." },
          { name: "status, outcome", type: "string", desc: "open, resolved or landed; outcome is yes, no or null." },
          { name: "close_ts, resolve_ts", type: "number", desc: "When trading in the worlds stops, and when resolution opens." },
          { name: "condition", type: "object | null", desc: "For oracle events: asset, cmp (gte or lt) and threshold." },
          { name: "odds.p_amm", type: "number", desc: "Probability of YES from the pm-AMM pool." },
          { name: "odds.p_perp", type: "number | null", desc: "Probability of YES implied by the headline market's branch prices. Null when they do not bracket spot." },
          { name: "odds.gap", type: "number | null", desc: "p_perp − p_amm." },
          { name: "markets[].c_yes, c_no", type: "number", desc: "Mark price of the asset in the YES and NO worlds." },
          { name: "markets[].impact_usd", type: "number", desc: "c_yes − c_no." },
          { name: "markets[].impact_pct", type: "number", desc: "impact_usd as a percent of spot." },
          { name: "volume_usd, open_interest_usd", type: "number", desc: "Branch and pool volume, and open interest at mark." },
          { name: "fees.yes_world, no_world", type: "number", desc: "Fees booked in each world so far." },
          { name: "fees.expected", type: "number", desc: "p · fees_yes + (1 − p) · fees_no." },
          { name: "data", type: "string", desc: "live or preview." },
        ]}
      />

      <H3 id="api-curl">From a terminal</H3>
      <CodeBlock
        lang="bash"
        code={`curl -s https://ifonlymarkets.xyz/api/v1/impact | jq '.impact[] | {symbol, impact_usd, p_amm}'`}
      />
    </DocSection>
  );
}

const SDK_READ = `import { Connection } from "@solana/web3.js";
import { IfOnlyClient, impliedOdds, eventImpact } from "@ifonly/sdk";

const connection = new Connection(process.env.SOLANA_RPC_URL!, "confirmed");
const client = IfOnlyClient.connect(connection); // read-only without a wallet

const event = await client.event(2);
const odds = impliedOdds(event, 0); // { pAmm, pPerp, gap }

const sol = await client.oracle(0); // asset 0 = SOL, prices in 6 decimals
const impact = eventImpact(event, 0, BigInt(sol.price.toString()));
// impact.usd = C_yes - C_no (6 decimals), impact.pct = (C_yes - C_no) / S`;

const SDK_QUOTE = `import { quoteSwap, accountPda, eventPda } from "@ifonly/sdk";

// Exactly what the program's swap computes at this second.
// dir 0 pays NO$ and receives YES$ (a bet on YES); amounts in 6 decimals.
const now = Math.floor(Date.now() / 1000);
const q = quoteSwap(event, 0, 100_000_000n, 30, now);
// q.amountOut, q.fee, q.pYesBefore, q.pYesAfter, q.avgPrice

// PDAs, if you build instructions yourself
const eventAddress = eventPda(2);
const worldAccount = accountPda(2, owner);`;

const SDK_TRADE = `// A venue adds a conditional world to its existing SOL perp.
const ixs = [
  await client.openAccountIx(owner, eventId),
  await client.splitIx(owner, eventId, 250_000_000), // $250 into both worlds
  await client.tradeIx(owner, eventId, {
    world: 0, // YES world
    marketIdx: 0, // SOL
    sizeDelta: 4_000_000, // long 4 SOL, signed, 6 decimals
    maxSlippageBps: 50,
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
        The SDK lives in <C>iff/sdk</C> as <C>@ifonly/sdk</C>. It ships the program IDL, PDA helpers, account decoders, instruction builders, and off-chain copies of the pm-AMM and perp math that match the program&apos;s results.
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
          { name: "IfOnlyClient.connect", type: "class", desc: "Typed reads (event, oracle, vault, worldAccount, allEvents) and instruction builders (splitIx, mergeIx, swapIx, tradeIx, liquidateIx, landIx, createEventIx)." },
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
        <LI>Solflare, Phantom and Backpack work the same way: you sign as the owner, and the relayer pays the network fee.</LI>
      </UL>
      <H3 id="pw-relay">What the relayer checks</H3>
      <P>The browser builds each transaction with the relayer as fee payer and signs it as the owner. Before co-signing, the relayer at <C>/api/relay</C>:</P>
      <UL>
        <LI>accepts only instructions for the If Only program, the SPL token programs, the associated token program and compute budget;</LI>
        <LI>allows its own key only as the fee payer and as the rent payer for new accounts;</LI>
        <LI>requires a valid owner signature, simulates the transaction, and refuses anything that would cost it more than a small fee;</LI>
        <LI>paces requests per network and per wallet, and pauses optional traffic if its balance runs low.</LI>
      </UL>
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
          { name: "Leverage", type: "Trading", desc: "Positions can be liquidated per world when equity falls below 5% maintenance. Up to 10x before an event and 20x after landing." },
          { name: "Landing", type: "Trading", desc: "Landed positions are marked to spot at once. A winning-world position already under maintenance can be liquidated as it lands." },
          { name: "Losing world", type: "Trading", desc: "Balances and positions in the world that does not happen are void. The refund comes from the dollars you kept in the other world." },
          { name: "Oracle", type: "Prices", desc: "Prices come from Pyth with a 120-second freshness limit. If no fresh price is available, trades wait for one instead of using an old price." },
          { name: "Manual resolution", type: "Events", desc: "Manual events rely on the resolver named at creation and the source it lists. Oracle events resolve from stored Pyth samples, with no resolver." },
          { name: "World Vault", type: "Liquidity", desc: "The vault takes the other side of trades in both worlds. Its per-world solvency guard pauses new risk when traders' profits approach its balance." },
          { name: "pm-AMM liquidity", type: "Odds", desc: "Pool depth shrinks toward resolution, so the same trade moves the odds more late in an event. Quotes show the price impact first." },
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
    a: "From two places: the pm-AMM pool that trades YES$ against NO$, and the branch perp prices. Both are shown, with the gap between them.",
  },
  {
    q: "Who resolves events?",
    a: "Oracle events resolve themselves from Pyth price history after their resolution time; anyone can submit the call. Manual events are resolved by the resolver named when the event was listed.",
  },
  {
    q: "Can I list my own event?",
    a: "Yes. Post the bond, name a resolution source or an oracle condition, and choose the markets. You earn 10% of the event's fees, and the bond returns after a clean resolution.",
  },
  {
    q: "Do I need devnet SOL?",
    a: "No. The fee relayer pays network fees for the practice wallet and for wallets such as Solflare, Phantom and Backpack.",
  },
];

export function FaqSection() {
  return (
    <DocSection id="faq" title="FAQ">
      <div className="max-w-[760px] overflow-hidden rounded-[10px] border border-line bg-surface">
        {FAQ.map((f) => (
          <details key={f.q} className="group border-b border-line last:border-b-0">
            <summary className="flex min-h-[52px] cursor-pointer items-center justify-between gap-4 px-4 py-3 text-[15px] font-medium text-ink hover:bg-raised focus-visible:bg-raised">
              {f.q}
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0 text-ink-3 transition-transform group-open:rotate-45">
                <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="max-w-[68ch] px-4 pb-4 text-[15px] leading-[1.6] text-ink/85">{f.a}</div>
          </details>
        ))}
      </div>
    </DocSection>
  );
}
