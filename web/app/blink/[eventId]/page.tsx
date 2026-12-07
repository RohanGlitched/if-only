import type { Metadata } from "next";
import { headers } from "next/headers";
import { GET as actionGet } from "@/app/api/actions/trade/route";
import { BlinkCard, BlinkLinks, type ActionGet } from "@/components/blink/BlinkCard";
import { serverSnapshot } from "@/lib/server/data";
import type { BlinkLinkParams } from "@/lib/blink";

export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;
const PASS = ["world", "side", "usd", "m", "lev"] as const;

function parseId(raw: string): number {
  const id = Number.parseInt(raw, 10);
  return Number.isFinite(id) && id > 0 ? id : -1;
}

/** The query the page passes on to the Action API: event plus the trade presets it was shared with. */
function actionQuery(id: number, sp: Search): string {
  const q = new URLSearchParams({ event: String(id) });
  for (const k of PASS) {
    const v = sp[k];
    const s = Array.isArray(v) ? v[0] : v;
    if (s) q.set(k, s.slice(0, 16));
  }
  return q.toString();
}

function linkParams(id: number, sp: Search): BlinkLinkParams {
  const one = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const w = one("world");
  const s = one("side");
  const m = Number(one("m") ?? 0);
  return {
    eventId: id,
    world: w === "yes" ? 0 : w === "no" ? 1 : undefined,
    side: s === "long" || s === "short" ? s : undefined,
    m: Number.isInteger(m) && m > 0 ? m : undefined,
  };
}

export async function generateMetadata({ params }: { params: Promise<{ eventId: string }> }): Promise<Metadata> {
  const id = parseId((await params).eventId);
  let question: string | null = null;
  try {
    const snap = await serverSnapshot();
    question = snap.events.find((e) => e.id === id)?.question ?? null;
  } catch {
    question = null;
  }
  const title = question ? `Blink: ${question}` : "Blink";
  const description = question
    ? `Trade "${question}" on If Only from one link: pick the YES or NO world, sign once, and our relayer pays the fee. Devnet, practice dollars, no SOL needed.`
    : "Trade an If Only event from one link: pick a world, sign once, and our relayer pays the fee.";
  return {
    title,
    description,
    openGraph: { title: `If Only ${title}`, description, images: ["/opengraph-image"] },
    twitter: { card: "summary_large_image", title: `If Only ${title}`, description, images: ["/twitter-image"] },
  };
}

const STEPS: { title: string; body: string }[] = [
  { title: "Pick a world", body: "Each button is a trade in one world: long or short SOL, BTC or ETH that only counts if YES, or only if NO." },
  { title: "Sign once", body: "One transaction splits your dollars into YES$ and NO$ and opens the position. A new wallet also gets 1,000 practice USDC in it." },
  { title: "No SOL needed", body: "Our relayer is the fee payer and pays the account rent, so a wallet with 0 SOL can trade. The world that doesn't happen refunds you." },
];

export default async function BlinkPage({ params, searchParams }: { params: Promise<{ eventId: string }>; searchParams: Promise<Search> }) {
  const id = parseId((await params).eventId);
  const sp = await searchParams;
  const query = actionQuery(id, sp);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "ifonlymarkets.xyz";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");

  let initial: ActionGet;
  if (id < 0) initial = { message: "That is not an event id. Blink links look like /blink/17." };
  else {
    try {
      const res = await actionGet(new Request(`${proto}://${host}/api/actions/trade?${query}`));
      initial = (await res.json()) as ActionGet;
    } catch {
      initial = { message: "Devnet did not answer. Reload in a moment." };
    }
  }
  const lp = linkParams(id, sp);

  return (
    <section className="relative isolate overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{ background: "radial-gradient(50% 55% at 0% 30%, var(--yes-glow), transparent 72%), radial-gradient(50% 55% at 100% 70%, var(--no-glow), transparent 72%)" }}
      />
      <div className="mx-auto grid max-w-[1160px] gap-10 px-4 pt-10 pb-20 md:px-6 md:pt-16 md:pb-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-16">
        <div className="min-w-0 lg:sticky lg:top-24">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
            <span className="rounded-full border border-line-2 px-2.5 py-1">Blink</span>
            <span className="rounded-full border border-line-2 px-2.5 py-1">Solana Action</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-2 px-2.5 py-1">
              <span className="live-dot" aria-hidden="true" />
              Solana devnet
            </span>
          </div>
          <h1 className="display mt-6 text-[31px] leading-[1.1] text-pretty text-ink md:text-[39px]">Trade this event from one link.</h1>
          <p className="mt-4 max-w-[48ch] text-base text-pretty text-ink-2">
            This is the If Only Blink, hosted on our own site. The card is drawn from the same Solana Action any Blink client reads, at{" "}
            <span className="font-mono text-[13px] whitespace-nowrap text-ink">/api/actions/trade</span>, and you sign it here with the wallet you already use on If Only.
          </p>
          <ol className="mt-8 hidden flex-col gap-5 border-t border-line pt-6 lg:flex">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4">
                <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-2 text-xs text-ink-2">{i + 1}</span>
                <div>
                  <div className="text-sm font-semibold text-ink">{s.title}</div>
                  <p className="mt-1 text-sm leading-[22px] text-ink-2">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-8 hidden lg:block">
            <BlinkLinks params={lp} title={initial.title ?? "If Only Blink"} />
          </div>
        </div>

        <div className="min-w-0">
          <div className="mx-auto max-w-[560px] lg:mx-0">
            <BlinkCard initial={initial} query={query} eventId={id} />
            <div className="mt-5 lg:hidden">
              <BlinkLinks params={lp} title={initial.title ?? "If Only Blink"} />
            </div>
            <ol className="mt-10 flex flex-col gap-5 border-t border-line pt-6 lg:hidden">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-2 text-xs text-ink-2">{i + 1}</span>
                  <div>
                    <div className="text-sm font-semibold text-ink">{s.title}</div>
                    <p className="mt-1 text-sm leading-[22px] text-ink-2">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-8 text-xs leading-[18px] text-ink-3">
              Practice dollars on Solana devnet. Positions open at the world&apos;s current price with the leverage shown on the button; you can close them on the trade page any time before the event.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
