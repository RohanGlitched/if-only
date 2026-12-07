import { DocSection, H3, P, UL, LI, Note } from "../Layout";
import { C, CodeBlock } from "../Code";
import { PredictTwinsTable } from "../PredictTwins";

const PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const AUTHORITY = "7YBN98kmge7mSf6uBhZUDP5WfSA6ASZLbUmgKYswh9KZ";

const RESOLVE = `// keeper/src/predict.ts, every 90 seconds, for each twin
const ev = await ifOnly.program.account.event.fetch(eventPda(eventId));
const twin = await pmAmm.fetchMarket(twinMarket);
if ((ev.status === RESOLVED || ev.status === LANDED) && !twin.resolved && now > twin.endTs) {
  // If Only's outcome: world 0 is YES, world 1 is NO
  await pmAmm.send.resolveMarket(twinMarket, ev.outcome === 0 ? "yes" : "no");
}
if (twin.resolved) {
  await pmAmm.send.claimLpResiduals(twinMarket);   // the LP's YES and NO
  await pmAmm.send.claimWinnings(twinMarket);      // 1 mUSDC per winning token
}`;

export function PredictSection() {
  return (
    <DocSection
      id="predict"
      title="Built with PREDICT's pm-AMM"
      lede="If Only's odds pool runs the same Paradigm pm-AMM as PREDICT's deployed program. Our flagship events each have a twin market on PREDICT's program: the same question, priced side by side with ours, and resolved together."
    >
      <PredictTwinsTable />
      <UL>
        <LI>
          <strong className="font-medium text-ink">The same math.</strong> Both pools price YES against NO with the pm-AMM of Moallemi and Robinson (Paradigm, 2024), in its dynamic form where liquidity
          shrinks as <C>L₀·√(T − t)</C>. Ours lives inside the If Only program (see <a href="#math-pmamm" className="link">The pm-AMM</a>); PREDICT&apos;s is the program{" "}
          <a href={`https://explorer.solana.com/address/${PROGRAM}?cluster=devnet`} target="_blank" rel="noreferrer" className="link font-mono text-xs">
            GV1FMG…TwN16y
          </a>
          , called here through its TypeScript SDK, <C>@pm-amm/sdk</C>.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Twin markets.</strong> Each flagship event has a binary market on PREDICT&apos;s program with the event&apos;s own question, an end time equal to
          the event&apos;s trading close, and a seed price equal to the model&apos;s fair odds when it was created. Twins exist for events 17, 18, 8, 9 and 24. Liquidity comes from PREDICT&apos;s devnet faucet
          (mock USDC), which pays about 20 mUSDC a day, so the twins are awaiting liquidity: the keeper claims daily and funds 17 and 18 first, toward 40 mUSDC each.
        </LI>
        <LI>
          <strong className="font-medium text-ink">A third odds reading, once funded.</strong> The trade page lists each twin with its market link and its status. It will show the twin&apos;s
          price next to the pool odds and the model&apos;s fair odds once the twin holds liquidity; until then no PREDICT price is shown. Anyone can trade a funded twin through PREDICT&apos;s program and SDK.
          When it sits further from the model than PREDICT&apos;s 2% swap fee, the keeper makes one small trade toward the model (at most 40 mUSDC per trade and 300 per day), so the twin is a venue
          demonstration kept near our model, and outside trades show up as a visible gap.
        </LI>
        <LI>
          <strong className="font-medium text-ink">An oracle adapter.</strong> PREDICT markets are resolved by their authority, and PREDICT&apos;s hackathon kit lists an oracle adapter among the
          things it wants built. This is one: when If Only resolves an event (from the first Pyth sample at or after the resolution time for price events, by the named resolver for macro
          events), the keeper resolves the twin with the same outcome, then claims the twin&apos;s LP residuals and winnings.
        </LI>
      </UL>

      <H3 id="predict-resolution">The resolution hook</H3>
      <CodeBlock code={RESOLVE} lang="ts" title="Twin resolution" />
      <P>
        The twins&apos; authority is a key used only for them, <C>{AUTHORITY.slice(0, 6)}…{AUTHORITY.slice(-6)}</C>. Market ids are fixed per event (7,700,000,000,000 plus the event id), so each
        twin&apos;s address follows from its event.
      </P>

      <H3 id="predict-api">Reading the twins</H3>
      <P>
        <C>GET /api/indexer/predict?event=ID</C> answers <C>{"{ twin }"}</C> with the twin&apos;s price, reserves, pool value, the keeper&apos;s liquidity, swap volume and trade counts,
        the model&apos;s fair odds and If Only&apos;s pool odds next to it. Without <C>event</C> it lists every twin. It updates every 90 seconds.
      </P>
      <Note>
        Everything here runs on Solana devnet with PREDICT&apos;s mock USDC. PREDICT&apos;s program id is the same on mainnet; the twins use only the devnet mint.
      </Note>
    </DocSection>
  );
}
