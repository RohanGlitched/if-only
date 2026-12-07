import Link from "next/link";
import { TerminalLink } from "@/components/shell/TerminalLink";
import { DocSection, H3, Note, P, UL, LI } from "../Layout";
import { SplitDiagram, WorldsDiagram, LandingDiagram } from "../Diagrams";
import { LiveExample } from "../Interactive";
import { C } from "../Code";
import { RESOLUTION_RULE, ADMIN_FALLBACK, LANDING_RULE } from "@/lib/copy";

function Steps({ items }: { items: { title: string; body: React.ReactNode }[] }) {
  // a true sequence: a numbered timeline on one hairline, the last step lit as Reality
  return (
    <ol className="relative my-8 max-w-[68ch]">
      <span aria-hidden="true" className="absolute top-3 bottom-3 left-[11px] w-px bg-line" />
      {items.map((s, i) => (
        <li key={s.title} className="relative flex gap-4 pb-6 last:pb-0">
          <span className="num relative z-[1] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-2 bg-bg text-xs font-semibold text-ink">{i + 1}</span>
          <div className="min-w-0 pt-0.5">
            <div className="text-[15px] font-semibold text-ink">{s.title}</div>
            <div className="mt-1 text-[15px] leading-[1.65] text-ink-2">{s.body}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function OverviewSection() {
  return (
    <DocSection
      id="overview"
      title="Overview"
      lede="If Only is a perpetual futures exchange where every event splits the market into two possible worlds. You trade inside the world you believe in."
    >
      <P>
        Take an event such as a rate decision or a price threshold. In one world it happens: that is the YES world. In the other it does not: the NO world. Each world has its own perpetual futures market on SOL, BTC or ETH, and its own
        dollars. A prediction market sets the exchange rate between the two kinds of dollars, so the price between them is the market&apos;s probability of the event.
      </P>
      <P>When the event resolves, the world that did not happen disappears. The world that did happen lands in the normal market, called Reality, with every position kept at its entry price.</P>
      <P>Three ideas carry everything else:</P>
      <UL>
        <LI>
          <strong className="font-medium text-ink">Conditional dollars.</strong> One USDC splits into one YES$ and one NO$. Each is worth a dollar only if its world happens.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Branch perps.</strong> Each world has its own perps, margined only in that world&apos;s dollars. The same deposit can back a position in each world at once, because only one of
          them will exist.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Landing.</strong> At resolution, the winning world&apos;s balance and positions move into Reality at their original entry prices.
        </LI>
      </UL>
      <H3 id="quick-start">Quick start</H3>
      <Steps
        items={[
          { title: "Connect", body: <>Choose the practice wallet in the top bar. It is created in this browser in one click, and fees are paid for you.</> },
          { title: "Get practice USDC", body: <>A new practice wallet receives 1,000 practice USDC. You can ask for more from the wallet menu.</> },
          { title: "Split into an event", body: <>Open an event in the terminal and split dollars. Each dollar becomes one YES$ and one NO$.</> },
          { title: "Trade a world", body: <>Pick the YES or NO world, choose long or short, size and leverage. The ticket shows what happens in each world before you confirm.</> },
        ]}
      />
      <P>
        Ready to try it? <TerminalLink className="link">Open the terminal</TerminalLink>, or keep reading for the mechanism and the math.
      </P>
    </DocSection>
  );
}

export function MechanismSection() {
  return (
    <DocSection id="mechanism" title="Mechanism" lede="Five moves: split, trade inside a world, buy odds, resolve, land.">
      <H3 id="split-merge">Split and merge</H3>
      <P>
        Depositing into an event is a <em>split</em>: one USDC goes into the event&apos;s escrow and you receive one YES$ and one NO$. A <em>merge</em> is the reverse: one YES$ plus one NO$ return one USDC. Both are free and available
        at any time while your open positions keep their margin. This is the same conditional-token design used by Gnosis CTF and MetaDAO.
      </P>
      <SplitDiagram />
      <P>
        The escrow always holds exactly as many USDC as there are dollars in each world. The program&apos;s test suite fuzzes that conservation rule over random sequences of splits, merges, trades and swaps.
      </P>

      <H3 id="worlds">One dollar, two worlds</H3>
      <P>
        Positions in the YES world are margined only in YES$, and positions in the NO world only in NO$. Since each split dollar gives you one of each, the same deposit backs a position in both worlds at the same time. You could go long
        SOL at 5x if the Fed cuts, and short SOL at 3x if it does not, with one dollar.
      </P>
      <WorldsDiagram />

      <H3 id="branch-perps">Branch perps</H3>
      <P>
        Each event lists up to three markets, and each market has a perp in each world, for example SOL if the cut happens and SOL if it does not. Prices come from a skew-based virtual AMM around the Pyth spot price: when traders lean
        long in a world, that world&apos;s price rises above spot, and the size of that premium is how the market prices the event&apos;s effect on the asset.
      </P>
      <UL>
        <LI>The World Vault is the counterparty in both worlds, and a per-world solvency check stops new risk when the vault could not cover traders&apos; profits.</LI>
        <LI>Leverage is capped at 10x before the event and 20x once positions land in Reality.</LI>
        <LI>Liquidations are per world: a keeper or anyone else can close a world&apos;s positions when its equity falls below maintenance.</LI>
      </UL>

      <H3 id="buy-odds">Buying odds</H3>
      <P>
        A pm-AMM pool for each event trades YES$ against NO$. Selling NO$ for YES$ is a bet on YES, and the price of that trade is the event&apos;s probability. The balances you receive are also margin, which makes conditional margin cheap:
        if you only care about the YES world, swapping your NO$ into YES$ at a probability of 0.62 turns one USDC into about 1/0.62 = 1.61 YES$ of margin.
      </P>

      <H3 id="fork-chart">Reading the Fork chart</H3>
      <P>
        The terminal draws every event as one line that forks. The history arrives from the left. At now it splits: the YES branch ends at the YES-world price <C>C_yes</C>, and the NO branch at <C>C_no</C>. Each branch is drawn heavier as
        its world becomes more likely, and the shaded gap between them is the event&apos;s impact on the asset.
      </P>
      <LiveExample />

      <H3 id="landing">Resolution and landing</H3>
      <P>
        Oracle events resolve from Pyth: after the resolution time, anyone can call <C>resolve_oracle</C> and compare the price to the event&apos;s threshold. {RESOLUTION_RULE} {ADMIN_FALLBACK} Manual events
        are resolved by the allowlisted resolver named when the event was created.
      </P>
      <P>
        Once resolved, the losing world&apos;s dollars and positions are void. A crank, <C>land</C>, moves each trader&apos;s winning-world balance (minus a 2 bps landing fee) and positions into their Reality account at the
        original entry prices. Landed positions are marked to the oracle at once, so a position that is already under maintenance margin can be liquidated on landing. {LANDING_RULE}
      </P>
      <LandingDiagram />

      <H3 id="refund">The refund</H3>
      <Note tone="no">
        If you only traded with your YES$ and the event resolves NO, you still hold your NO$, and each one redeems for one USDC. Split $100, use the 100 YES$ for a YES-world long, and keep the 100 NO$: if NO happens, the long is void and
        you withdraw $100. The trade only cost you something in the world where you took it.
      </Note>

      <H3 id="reality">Reality</H3>
      <P>
        Reality is a permanent event with id 0 that was created already resolved. It is a plain perp exchange for SOL, BTC and ETH, and it is where landed positions continue. Deposits and withdrawals on Reality, and on any resolved
        event, touch only the winning world.
      </P>
    </DocSection>
  );
}
