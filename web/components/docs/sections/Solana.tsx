import { DocSection, P, UL, LI } from "../Layout";
import { C } from "../Code";
import { SolanaFigures } from "../Live";
import { LANDING_RULE, ECOSYSTEM_HEADING, ECOSYSTEM_LINES } from "@/lib/copy";

export function SolanaSection() {
  return (
    <DocSection
      id="why-solana"
      title="Why Solana"
      lede="Two worlds per event means twice the accounts, a price read on every trade and a crank for every position that lands. It works because a transaction costs a fraction of a cent: slots come every quarter of a second, and a trade confirms about 2.5 seconds after the click."
    >
      <SolanaFigures />
      <UL>
        <LI>
          <strong className="font-medium text-ink">Pyth in the same transaction.</strong> Every instruction that prices anything receives Pyth&apos;s <C>PriceUpdateV2</C> account and checks its owner, feed id and verification first.
        </LI>
        <LI>
          <strong className="font-medium text-ink">A landing crank.</strong> Flash events resolve through the day, as often as every 20 minutes, and each trader account lands with its own <C>land</C> call. {LANDING_RULE} Only fees this low make that a crank anyone can run.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Token-2022 collateral</strong> through the token interface, for escrows and the vault.
        </LI>
        <LI>
          <strong className="font-medium text-ink">Lineage.</strong> The conditional dollars follow Gnosis&apos;s conditional tokens and MetaDAO&apos;s conditional vaults on Solana. The new parts are the pm-AMM between the two dollars and leveraged perps inside each world.
        </LI>
        <LI>
          <strong className="font-medium text-ink">{ECOSYSTEM_HEADING}.</strong> {ECOSYSTEM_LINES.join(" ")}
        </LI>
      </UL>
      <P>
        The figures above are measured from this deployment at <C>/api/facts</C>: slot time from the cluster&apos;s performance samples, and the fee and compute of the program&apos;s own recent transactions.
      </P>
    </DocSection>
  );
}
