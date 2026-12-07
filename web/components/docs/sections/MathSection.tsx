import { DocSection, H3, P, Note } from "../Layout";
import { Formula, Frac, Op, Sep, Sqrt, Sub, V } from "../Math";
import { EfficiencyCalculator } from "../Interactive";
import { C } from "../Code";

const S = () => <V>S</V>;
const Phi = () => <span className="text-ink">Φ</span>;
const phi = () => <span className="text-ink">φ</span>;

export function MathSection() {
  return (
    <DocSection
      id="math"
      title="The math"
      lede="Every number in the terminal comes from one of these formulas."
    >
      <P>The program computes them on chain; the SDK and this site reproduce them to within 1e-9.</P>
      <Note>
        Amounts on chain are fixed-point integers with 6 decimals: 1,000,000 is one dollar, one whole SOL, or a price of $1. Products use 128-bit intermediates. The pm-AMM uses 64-bit floats inside a single function, which Solana&apos;s
        runtime supports in software.
      </Note>

      <H3 id="math-mark">Branch prices</H3>
      <P>
        Each world&apos;s perp is priced around the oracle spot price <S /> by its skew, the net open interest in that world. <V>skew_scale</V> sets how deep the market is.
      </P>
      <Formula label="mark equals S times one plus skew over skew scale" caption="Mark price of world w. The premium is skew divided by skew scale.">
        mark<Sub>w</Sub>
        <Op>=</Op>
        <S />
        <Op>·</Op>(1<Op>+</Op>
        <Frac n={<V>skew<Sub>w</Sub></V>} d={<V>skew_scale</V>} />)
      </Formula>
      <Formula label="fill price" caption="Fill price for a trade of signed size q: the average of the marks before and after the trade. Trades that would push the premium past 15% are rejected.">
        fill
        <Op>=</Op>
        <S />
        <Op>·</Op>(1<Op>+</Op>
        <Frac
          n={
            <>
              2<V>skew</V>
              <Op>+</Op>
              <V>q</V>
            </>
          }
          d={
            <>
              2<V>skew_scale</V>
            </>
          }
        />
        )
      </Formula>

      <H3 id="math-margin">Equity, margin and liquidation</H3>
      <P>Margin is tracked per world. Equity in world w is your conditional-dollar balance there plus the unrealised profit of every position in that world.</P>
      <Formula label="equity" caption="Initial margin uses 10% of notional (10x). Maintenance margin uses 5%.">
        <V>E<Sub>w</Sub></V>
        <Op>=</Op>
        <V>bal<Sub>w</Sub></V>
        <Op>+</Op>Σ<Sub>m</Sub> <V>size</V>
        <Op>·</Op>(<V>mark</V>
        <Op>−</Op>
        <V>entry</V>)<Sep>and</Sep>
        <V>IM<Sub>w</Sub></V>
        <Op>=</Op>Σ<Sub>m</Sub> |<V>size</V>|<Op>·</Op>
        <V>mark</V>
        <Op>·</Op>0.10
      </Formula>
      <P>
        Any action that adds risk must leave <C>E_w ≥ IM_w</C> in every world it touches. Since program v4 the liquidation test values <C>E_w</C> on the skew curve at a 10-minute EMA of the world&apos;s premium, not the live premium, so a
        brief push cannot trigger it. When that equity falls below maintenance, anyone can liquidate that world: each position closes at the worse of the live and EMA curve exits, the size moves into a vault
        backstop with the skew unchanged, a 1% penalty goes to the vault, and a fifth of the penalty goes to the caller. For a single position of size <V>s</V> at entry <V>e</V>, with maintenance rate <V>mm</V>, the liquidation price is:
      </P>
      <Formula label="liquidation prices" caption="Long on the left, short on the right.">
        <V>P</V>
        <Sub>long</Sub>
        <Op>=</Op>
        <Frac
          n={
            <>
              <V>s</V>
              <V>e</V>
              <Op>−</Op>
              <V>bal</V>
            </>
          }
          d={
            <>
              <V>s</V>(1<Op>−</Op>
              <V>mm</V>)
            </>
          }
        />
        <Sep>and</Sep>
        <V>P</V>
        <Sub>short</Sub>
        <Op>=</Op>
        <Frac
          n={
            <>
              <V>bal</V>
              <Op>+</Op>
              <V>s</V>
              <V>e</V>
            </>
          }
          d={
            <>
              <V>s</V>(1<Op>+</Op>
              <V>mm</V>)
            </>
          }
        />
      </Formula>

      <H3 id="math-odds">Implied odds, two ways</H3>
      <P>The pool gives one probability of YES. The perps give another: spot today must equal the probability-weighted mix of the two world prices.</P>
      <Formula label="p amm equals Phi of y minus x over L t" caption="From the pool: x is the YES$ reserve, y the NO$ reserve, Φ the standard normal distribution.">
        <V>p</V>
        <Sub>amm</Sub>
        <Op>=</Op>
        <Phi />(
        <Frac
          n={
            <>
              <V>y</V>
              <Op>−</Op>
              <V>x</V>
            </>
          }
          d={
            <>
              <V>L</V>
              <Sub>t</Sub>
            </>
          }
        />
        )
      </Formula>
      <Formula label="p perp" caption="From the perps, written with marks and with premiums π. It is defined when the two premiums have opposite signs.">
        <S />
        <Op>=</Op>
        <V>p</V>
        <Op>·</Op>
        <V tone="yes">C<Sub>yes</Sub></V>
        <Op>+</Op>(1<Op>−</Op>
        <V>p</V>)<Op>·</Op>
        <V tone="no">C<Sub>no</Sub></V>
        <Sep>so</Sep>
        <V>p</V>
        <Sub>perp</Sub>
        <Op>=</Op>
        <Frac
          n={
            <>
              <S />
              <Op>−</Op>
              <V tone="no">C<Sub>no</Sub></V>
            </>
          }
          d={
            <>
              <V tone="yes">C<Sub>yes</Sub></V>
              <Op>−</Op>
              <V tone="no">C<Sub>no</Sub></V>
            </>
          }
        />
        <Op>=</Op>
        <Frac
          n={
            <>
              −π<Sub>no</Sub>
            </>
          }
          d={
            <>
              π<Sub>yes</Sub>
              <Op>−</Op>π<Sub>no</Sub>
            </>
          }
        />
      </Formula>
      <P>
        The gap <C>p_perp − p_amm</C> is shown live in the terminal and on the events page. When it is wide, buying odds in the pool and trading the branch perps against each other closes it.
      </P>

      <H3 id="math-impact">Event impact</H3>
      <Formula label="impact" caption="What the event is worth to the asset, in dollars and as a share of spot. This is the number the Event Impact API serves.">
        <V>I</V>
        <Op>=</Op>
        <V tone="yes">C<Sub>yes</Sub></V>
        <Op>−</Op>
        <V tone="no">C<Sub>no</Sub></V>
        <Sep>and</Sep>
        <V>I</V>
        <Sub>%</Sub>
        <Op>=</Op>
        <Frac n={<V>I</V>} d={<S />} />
      </Formula>

      <H3 id="math-pmamm">The pm-AMM</H3>
      <P>
        The pool is Paradigm&apos;s uniform AMM for prediction markets (Moallemi and Robinson, 2024), in its dynamic form: liquidity shrinks as resolution approaches, so the pool&apos;s expected loss to arbitrage is spread evenly over the event&apos;s life instead of piling up near the end.
      </P>
      <Formula label="pm-AMM invariant" caption="The invariant, with u = (y − x)/L. φ is the standard normal density.">
        (<V>y</V>
        <Op>−</Op>
        <V>x</V>)<Op>·</Op>
        <Phi />(<V>u</V>)<Op>+</Op>
        <V>L</V>
        <Op>·</Op>
        {phi()}(<V>u</V>)<Op>−</Op>
        <V>y</V>
        <Op>=</Op>0
      </Formula>
      <Formula label="liquidity over time" caption="Liquidity at time t, with T the resolution time and t0 the pool's creation. It never drops below 1% of L0.">
        <V>L</V>
        <Sub>t</Sub>
        <Op>=</Op>
        <V>L</V>
        <Sub>0</Sub>
        <Op>·</Op>
        <Sqrt>
          <Frac
            n={
              <>
                <V>T</V>
                <Op>−</Op>
                <V>t</V>
              </>
            }
            d={
              <>
                <V>T</V>
                <Op>−</Op>
                <V>t</V>
                <Sub>0</Sub>
              </>
            }
          />
        </Sqrt>
      </Formula>
      <Formula label="initial reserves" caption="Seeding a pool at probability p0. The reserves come from the vault's balance in each world.">
        <V>u</V>
        <Op>=</Op>
        <Phi />
        <sup className="text-[0.68em]">−1</sup>(<V>p</V>
        <Sub>0</Sub>)<Sep>,</Sep>
        <V>y</V>
        <Op>=</Op>
        <V>L</V>(<V>u</V>
        <Phi />(<V>u</V>)<Op>+</Op>
        {phi()}(<V>u</V>))<Sep>,</Sep>
        <V>x</V>
        <Op>=</Op>
        <V>y</V>
        <Op>−</Op>
        <V>L</V>
        <V>u</V>
      </Formula>
      <P>
        A swap adds the input (after the swap fee: 30 bps at open, rising toward a 90 bps cap; price events stop swaps before reaching it, near 75 bps) to one reserve and solves the invariant for the other with a safeguarded Newton step (bracketed, with Halley-style corrections), starting from the current <V>u</V>, for at most 60 steps to a tolerance of 1e-12.
      </P>
      <Formula label="swaps" caption="Buying YES with Δ NO$ (top) and buying NO with Δ YES$ (bottom). The output is the drop in the other reserve.">
        <span className="inline-flex flex-col gap-1">
          <span>
            <V>y</V>′<Op>=</Op>
            <V>y</V>
            <Op>+</Op>Δ<Sep>,</Sep>
            <V>z</V>
            <Phi />(<V>z</V>)<Op>+</Op>
            {phi()}(<V>z</V>)<Op>=</Op>
            <Frac
              n={
                <>
                  <V>y</V>′
                </>
              }
              d={<V>L</V>}
            />
            <Sep>,</Sep>
            <V>x</V>′<Op>=</Op>
            <V>y</V>′<Op>−</Op>
            <V>L</V>
            <V>z</V>
            <Sep>,</Sep>
            out<Op>=</Op>
            <V>x</V>
            <Op>−</Op>
            <V>x</V>′
          </span>
          <span>
            <V>x</V>′<Op>=</Op>
            <V>x</V>
            <Op>+</Op>Δ<Sep>,</Sep>
            {phi()}(<V>z</V>)<Op>−</Op>
            <V>z</V>(1<Op>−</Op>
            <Phi />(<V>z</V>))<Op>=</Op>
            <Frac
              n={
                <>
                  <V>x</V>′
                </>
              }
              d={<V>L</V>}
            />
            <Sep>,</Sep>
            <V>y</V>′<Op>=</Op>
            <V>x</V>′<Op>+</Op>
            <V>L</V>
            <V>z</V>
            <Sep>,</Sep>
            out<Op>=</Op>
            <V>y</V>
            <Op>−</Op>
            <V>y</V>′
          </span>
        </span>
      </Formula>
      <P>
        Before every swap the pool applies time decay: it computes <C>L_t</C>, scales both reserves by <C>L_t / L_old</C> (same <V>u</V>, same price), and returns the released reserves to the vault, the pool&apos;s liquidity provider.
      </P>

      <H3 id="math-efficiency">Capital efficiency and revenue</H3>
      <Formula label="margin efficiency and expected revenue" caption="Left: YES$ of margin per USDC after swapping your NO$, before fees and price impact. Right: fees are booked per world, and the losing world's fees are void.">
        efficiency
        <Op>≈</Op>
        <Frac n="1" d={<V>p</V>} />
        <Sep>and</Sep>
        E[revenue]
        <Op>=</Op>
        <V>p</V>
        <Op>·</Op>
        <V tone="yes">fees<Sub>yes</Sub></V>
        <Op>+</Op>(1<Op>−</Op>
        <V>p</V>)<Op>·</Op>
        <V tone="no">fees<Sub>no</Sub></V>
      </Formula>
      <P>Try it with your own inputs. The calculator runs the same pm-AMM code as the terminal against an example pool.</P>
      <EfficiencyCalculator />
    </DocSection>
  );
}
