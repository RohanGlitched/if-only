import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/primitives";
import { CopyField } from "@/components/pages/android/CopyField";
import { qrPath } from "@/lib/qr";
import { APK_URL, APK_SHA256, APK_CERT_SHA256, APK_VERSION, APK_RELEASE_URL, REPO_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Android app",
  description:
    "If Only for Android: a native Kotlin and Jetpack Compose app on the same devnet program, with Mobile Wallet Adapter for Solflare, Phantom and Backpack, or a one-tap practice wallet.",
};

/** Colon form, as Android tools print it: 66:FA:08:… */
const certColons = APK_CERT_SHA256.toUpperCase().match(/../g)!.join(":");

const SHOTS: { title: string; body: string; dark: string; light?: string }[] = [
  {
    title: "Events",
    body: "Every open event with its countdown, its odds from the pool and from the perps, and its impact on the asset.",
    dark: "devnet-01-events",
    light: "devnet-02-events-light",
  },
  {
    title: "The fork, in your hand",
    body: "History, the fork at now and both worlds. Drag across the chart to read each world's price.",
    dark: "devnet-03-event",
    light: "devnet-04-event-light",
  },
  {
    title: "Trade a world",
    body: "The ticket shows what happens in each world before you send: P&L, liquidation, and the refund if the other one happens.",
    dark: "devnet-06-ticket",
  },
  {
    title: "Portfolio",
    body: "Your dollars in each world, positions with liquidation distance, and Land now once your world happens.",
    dark: "devnet-08-portfolio",
    light: "devnet-09-portfolio-light",
  },
  {
    title: "Reality",
    body: "Plain SOL, BTC and ETH perps. Winning worlds land here at their entry prices.",
    dark: "devnet-07-reality",
  },
  {
    title: "Wallet and network",
    body: "A practice wallet sealed by the Android Keystore, theme, notifications and the devnet endpoints it reads.",
    dark: "devnet-10-settings",
  },
];

const STEPS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Download",
    body: "On your phone, tap Download APK, or scan the code with the camera. The file is 3.5 MB.",
  },
  {
    title: "Allow the install",
    body: "Android asks once to allow your browser to install apps. Turn on Allow from this source, then tap Install.",
  },
  {
    title: "Pick a wallet",
    body: "Start with a practice wallet in one tap, or connect Solflare, Phantom or Backpack through Mobile Wallet Adapter. The faucet sends 1,000 practice USDC and the relayer pays network fees.",
  },
  {
    title: "Trade a world",
    body: "Open an event, swipe the seam to choose a world, split a dollar and trade. You get a notification when your world lands.",
  },
];

const FEATURES: { title: string; body: string }[] = [
  { title: "Mobile Wallet Adapter", body: "Solflare first, then Phantom, Backpack and Seed Vault. You sign as the owner; the relayer co-signs and pays the fee." },
  { title: "The world seam", body: "The event panel splits at the odds. Swipe across it to move between worlds, with a haptic tick on each switch." },
  { title: "Result notifications", body: "A periodic check tells you when an event you follow resolves: your world landed, or your dollar came back." },
  { title: "Same program, same math", body: "The pm-AMM and perp math mirror the on-chain program line for line, and are tested against the SDK's golden vectors." },
  { title: "Light and dark", body: "Both themes, edge-to-edge layout and predictive back. With animations off, motion becomes simple crossfades." },
  { title: "Live devnet", body: "One getMultipleAccounts read per refresh covers config, prices, every event and your accounts." },
];

function Qr({ value }: { value: string }) {
  const { d, size } = qrPath(value, "M", 2);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="block h-auto w-full" shapeRendering="crispEdges" role="img" aria-label="QR code for the If Only APK download">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={d} fill="#0c1124" />
    </svg>
  );
}

function Phone({ dark, light, alt, priority, className = "" }: { dark: string; light?: string; alt: string; priority?: boolean; className?: string }) {
  const img = (name: string, cls: string) => (
    // Plain img: small pre-sized WebP files in /public, no optimizer needed.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/android/${name}.webp`} alt={alt} width={640} height={1423} loading={priority ? "eager" : "lazy"} decoding="async" className={`block h-auto w-full ${cls}`} />
  );
  return (
    <div
      className={`rounded-[34px] border border-line-2 bg-[color:color-mix(in_srgb,var(--raised)_85%,transparent)] p-[6px] shadow-[0_40px_80px_-40px_rgb(2_4_14/0.7),inset_0_1px_0_color-mix(in_srgb,var(--ink)_10%,transparent)] ${className}`}
    >
      <div className="overflow-hidden rounded-[28px] border border-line bg-bg">
        {light ? (
          <>
            {img(dark, "hidden dark:block")}
            {img(light, "block dark:hidden")}
          </>
        ) : (
          img(dark, "")
        )}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="num mt-1 truncate text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}

const WORLD_LIGHT = "radial-gradient(55% 60% at 0% 45%, var(--yes-glow), transparent 72%), radial-gradient(55% 60% at 100% 55%, var(--no-glow), transparent 72%)";

export default function AndroidPage() {
  return (
    <>
      {/* ---------- hero ---------- */}
      <section className="relative isolate overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10" style={{ background: WORLD_LIGHT }} />
        <div className="mx-auto grid max-w-[1280px] items-center gap-14 px-4 pt-14 pb-20 md:px-6 md:pt-20 md:pb-28 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
              <span className="rounded-full border border-line-2 px-2.5 py-1">Android</span>
              <span className="rounded-full border border-line-2 px-2.5 py-1">
                Version <span className="num text-ink">{APK_VERSION}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line-2 px-2.5 py-1">
                <span className="live-dot" aria-hidden="true" />
                Solana devnet
              </span>
            </div>
            <h1 className="display mt-7 text-[31px] leading-[1.08] text-pretty text-ink md:text-[49px]">
              If Only, native on Android.
              <span className="mt-1 block text-ink-2">Trade a world from your phone.</span>
            </h1>
            <p className="mt-6 max-w-[52ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
              A Kotlin and Jetpack Compose app on the same devnet program as this site. Connect Solflare, Phantom or Backpack through Mobile Wallet Adapter, or start with a practice wallet sealed by the Android
              Keystore.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <ButtonLink href={APK_URL} size="lg" download>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 2v8.5M4.5 7 8 10.5 11.5 7M3 13.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Download APK
              </ButtonLink>
              <ButtonLink href="#verify" variant="secondary" size="lg">
                Verify the build
              </ButtonLink>
            </div>
            <dl className="mt-12 grid max-w-[580px] grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-6 sm:grid-cols-4">
              <Fact label="Size" value="3.5 MB" />
              <Fact label="Needs" value="Android 9 or later" />
              <Fact label="Package" value={<span className="font-mono text-[13px]">xyz.ifonly.app</span>} />
              <Fact label="Signed with" value="APK Signature v2" />
            </dl>
          </div>

          {/* the app between the two worlds' light, with the download code beside it */}
          <div className="relative mx-auto flex w-full max-w-[560px] items-end justify-center gap-6 sm:justify-start lg:justify-end">
            <Phone dark="devnet-01-events" light="devnet-02-events-light" alt="If Only Android: open events with their odds from the pool and from the perps" priority className="w-[62%] max-w-[280px] shrink-0 sm:w-[260px] xl:w-[280px]" />
            <div className="hidden w-[200px] shrink-0 rounded-[16px] border border-line bg-[color:color-mix(in_srgb,var(--surface)_88%,transparent)] p-5 backdrop-blur sm:block">
              <div className="text-sm font-semibold text-ink">Scan to download</div>
              <div className="mt-0.5 text-xs leading-[18px] text-ink-2">Point your phone&apos;s camera at the code</div>
              <div className="mt-4 overflow-hidden rounded-[10px] bg-white p-2.5">
                <Qr value={APK_URL} />
              </div>
              <p className="mt-4 text-xs leading-[18px] text-ink-3">
                <a href={APK_RELEASE_URL} target="_blank" rel="noreferrer" className="link text-ink-2">
                  GitHub release, version {APK_VERSION}
                </a>
                <span className="mt-1 block font-mono text-[11px] [overflow-wrap:anywhere]">{APK_URL.replace("https://", "")}</span>
              </p>
            </div>
          </div>
          {/* phones: the code sits under the hero copy */}
          <div className="mx-auto w-full max-w-[320px] rounded-[16px] border border-line bg-surface p-5 sm:hidden">
            <div className="text-sm font-semibold text-ink">Scan to download</div>
            <div className="mt-0.5 text-xs text-ink-2">Point your phone&apos;s camera at the code</div>
            <div className="mt-4 overflow-hidden rounded-[10px] bg-white p-3">
              <Qr value={APK_URL} />
            </div>
            <p className="mt-4 text-xs leading-[18px] text-ink-3">
              <a href={APK_RELEASE_URL} target="_blank" rel="noreferrer" className="link text-ink-2">
                GitHub release, version {APK_VERSION}
              </a>
              <span className="mt-1 block font-mono text-[11px] [overflow-wrap:anywhere]">{APK_URL.replace("https://", "")}</span>
            </p>
          </div>
        </div>
      </section>

      {/* ---------- screens ---------- */}
      <section aria-labelledby="screens-title" className="border-t border-line">
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <div className="max-w-[680px]">
            <h2 id="screens-title" className="display text-[25px] text-ink md:text-[39px]">
              Every screen, read from devnet.
            </h2>
            <p className="mt-4 text-base text-ink-2 md:text-lg md:leading-[30px]">
              These are captures of the app on live devnet data, using a practice wallet that the app&apos;s own flow test funded and traded with through the relayer.
            </p>
          </div>
          <ul className="scroll-quiet -mx-4 mt-12 flex snap-x snap-mandatory gap-6 overflow-x-auto px-4 pb-4 md:mx-0 md:mt-16 md:grid md:grid-cols-3 md:gap-x-10 md:gap-y-16 md:overflow-visible md:px-0 md:pb-0">
            {SHOTS.map((s, i) => (
              <li key={s.dark} className={`w-[68vw] max-w-[280px] shrink-0 snap-center md:w-auto md:max-w-none ${i % 3 === 1 ? "md:translate-y-16" : ""}`}>
                <div className="mx-auto max-w-[290px]">
                  <Phone dark={s.dark} light={s.light} alt={`If Only Android: ${s.title}`} priority={i < 3} />
                  <h3 className="mt-6 text-base font-semibold text-ink">{s.title}</h3>
                  <p className="mt-1.5 text-sm leading-[22px] text-ink-2">{s.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- install: a true sequence ---------- */}
      <section aria-labelledby="install-title" className="border-t border-line md:pt-10">
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <h2 id="install-title" className="display text-[25px] text-ink md:text-[39px]">
            Install in four steps.
          </h2>
          <ol className="relative mt-12 grid gap-10 md:mt-16 md:grid-cols-2 lg:grid-cols-4 lg:gap-8">
            <span aria-hidden="true" className="absolute top-4 right-0 left-0 hidden h-px bg-line lg:block" />
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative flex flex-col">
                <span
                  className={`num relative z-[1] flex h-8 w-8 items-center justify-center rounded-full border bg-bg text-sm font-semibold ${
                    i === STEPS.length - 1 ? "border-[color:color-mix(in_srgb,var(--yes)_60%,transparent)] text-yes-ink shadow-[0_0_16px_var(--yes-glow)]" : "border-line-2 text-ink"
                  }`}
                >
                  {i + 1}
                </span>
                <h3 className="mt-5 text-base font-semibold text-ink">{s.title}</h3>
                <p className="mt-2 max-w-[38ch] text-sm leading-[22px] text-ink-2">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-12 max-w-[72ch] border-t border-line pt-6 text-sm text-ink-2">
            The app runs on Solana devnet with practice dollars that have no cash value. It is built from the{" "}
            <a href={`${REPO_URL}/tree/main/android`} target="_blank" rel="noreferrer" className="link">
              android folder of the public repo
            </a>
            .
          </p>
        </div>
      </section>

      {/* ---------- verify ---------- */}
      <section id="verify" aria-labelledby="verify-title" className="scroll-mt-16 border-t border-line">
        <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 md:px-6 md:py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <h2 id="verify-title" className="display text-[25px] text-ink md:text-[39px]">
              Check what you install.
            </h2>
            <p className="mt-4 text-base text-ink-2 md:text-lg md:leading-[30px]">
              Compare the file&apos;s hash before you open it. The signing certificate is the same one this site publishes for Android App Links.
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-10">
            <div>
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-sm font-semibold text-ink">APK SHA-256</h3>
                <span className="text-xs text-ink-3">if-only.apk, {APK_VERSION}</span>
              </div>
              <div className="mt-3">
                <CopyField label="APK SHA-256" value={APK_SHA256} />
              </div>
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-sm font-semibold text-ink">Signing certificate SHA-256</h3>
                <span className="text-xs text-ink-3">CN=If Only, O=If Only, C=IN</span>
              </div>
              <div className="mt-3">
                <CopyField label="certificate SHA-256" value={certColons} breakAt=":" />
              </div>
              <p className="mt-3 text-sm text-ink-2">
                Also listed in{" "}
                <a href="/.well-known/assetlinks.json" className="link">
                  /.well-known/assetlinks.json
                </a>{" "}
                for the package <span className="font-mono text-[13px] text-ink">xyz.ifonly.app</span>.
              </p>
            </div>
            <div className="border-t border-line pt-8">
              <h3 className="text-sm font-semibold text-ink">Run the check yourself</h3>
              <div className="mt-5 flex flex-col gap-5">
                {[
                  { os: "macOS or Linux", cmd: "shasum -a 256 if-only.apk" },
                  { os: "Windows", cmd: "certutil -hashfile if-only.apk SHA256" },
                  { os: "Certificate (Android build-tools)", cmd: "apksigner verify --print-certs if-only.apk" },
                ].map((r) => (
                  <div key={r.os}>
                    <div className="text-xs text-ink-2">{r.os}</div>
                    <div className="mt-1.5">
                      <CopyField label={`${r.os} command`} value={r.cmd} breakAt=" " />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- features: a definition list on hairlines, not a card grid ---------- */}
      <section aria-labelledby="inside-title" className="border-t border-line">
        <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 md:px-6 md:py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
          <h2 id="inside-title" className="display text-[25px] text-ink md:text-[39px] lg:sticky lg:top-24 lg:self-start">
            Built for the phone.
          </h2>
          <dl className="border-t border-line">
            {FEATURES.map((f) => (
              <div key={f.title} className="grid gap-1.5 border-b border-line py-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-8">
                <dt className="text-[15px] font-semibold text-ink">{f.title}</dt>
                <dd className="text-sm leading-[22px] text-ink-2">{f.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ---------- closing ---------- */}
      <section aria-labelledby="android-cta" className="relative isolate overflow-hidden border-t border-line">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 opacity-70" style={{ background: WORLD_LIGHT }} />
        <div className="mx-auto flex max-w-[1280px] flex-col items-start gap-8 px-4 py-20 md:flex-row md:items-end md:justify-between md:px-6 md:py-24">
          <div className="max-w-[620px]">
            <h2 id="android-cta" className="display text-[25px] text-balance text-ink md:text-[39px]">
              On a laptop? The terminal is one click away.
            </h2>
            <p className="mt-4 text-base text-ink-2 md:text-lg md:leading-[30px]">The web app and the Android app trade the same events on the same program. Connect the same wallet and your positions show on both.</p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <ButtonLink href="/events" size="lg">
              Open the terminal
            </ButtonLink>
            <ButtonLink href="/docs" variant="secondary" size="lg">
              Read the docs
            </ButtonLink>
          </div>
        </div>
      </section>
    </>
  );
}
