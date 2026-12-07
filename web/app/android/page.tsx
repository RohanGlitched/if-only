import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/primitives";
import { CopyField } from "@/components/pages/android/CopyField";
import { qrPath } from "@/lib/qr";
import { APK_URL, APK_SHA256, APK_CERT_SHA256, APK_VERSION, REPO_URL } from "@/lib/site";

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

function Phone({ dark, light, alt, priority }: { dark: string; light?: string; alt: string; priority?: boolean }) {
  const img = (name: string, cls: string) => (
    // Plain img: small pre-sized WebP files in /public, no optimizer needed.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/android/${name}.webp`} alt={alt} width={640} height={1423} loading={priority ? "eager" : "lazy"} decoding="async" className={`block h-auto w-full ${cls}`} />
  );
  return (
    <div className="rounded-[30px] border border-line bg-raised p-[7px] shadow-[0_24px_48px_-24px_rgb(3_6_20/0.45)]">
      <div className="overflow-hidden rounded-[24px] border border-line bg-bg">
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
      <dd className="num mt-1 truncate text-sm text-ink">{value}</dd>
    </div>
  );
}

export default function AndroidPage() {
  return (
    <>
      {/* ---------- hero ---------- */}
      <section className="relative overflow-hidden">
        <div className="mx-auto grid max-w-[1280px] items-center gap-12 px-4 pt-12 pb-16 md:px-6 md:pt-20 md:pb-24 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
              <span className="rounded-full border border-line bg-surface px-2.5 py-1">Android</span>
              <span className="rounded-full border border-line bg-surface px-2.5 py-1">
                Version <span className="num text-ink">{APK_VERSION}</span>
              </span>
              <span className="rounded-full border border-line bg-surface px-2.5 py-1">Solana devnet</span>
            </div>
            <h1 className="display mt-6 text-[31px] leading-[1.15] text-pretty text-ink md:text-[39px]">
              If Only, native on Android.
              <span className="mt-1 block text-ink-2">Trade a world from your phone.</span>
            </h1>
            <p className="mt-6 max-w-[52ch] text-base text-pretty text-ink-2 md:text-lg md:leading-[30px]">
              A Kotlin and Jetpack Compose app on the same devnet program as this site. Connect Solflare, Phantom or Backpack through Mobile Wallet Adapter, or start with a practice wallet sealed by the Android
              Keystore.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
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
            <dl className="mt-10 grid max-w-[560px] grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-6 sm:grid-cols-4">
              <Fact label="Size" value="3.5 MB" />
              <Fact label="Needs" value="Android 9 or later" />
              <Fact label="Package" value={<span className="font-mono text-[13px]">xyz.ifonly.app</span>} />
              <Fact label="Signed with" value="APK Signature v2" />
            </dl>
          </div>

          <div className="min-w-0">
            <div className="mx-auto w-full max-w-[320px] rounded-[14px] border border-line bg-surface p-6 md:max-w-[400px] md:p-8">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-ink">Scan to download</div>
                  <div className="mt-0.5 text-xs text-ink-2">Point your phone&apos;s camera at the code</div>
                </div>
                <svg width="28" height="20" viewBox="0 0 28 20" fill="none" aria-hidden="true" className="shrink-0">
                  <path d="M2 10H10.5" stroke="var(--ink-2)" strokeWidth="1.6" strokeLinecap="round" />
                  <path d="M10.5 10C16 10 16.5 3 25.5 3" stroke="var(--yes)" strokeWidth="1.6" strokeLinecap="round" />
                  <path d="M10.5 10C16 10 16.5 17 25.5 17" stroke="var(--no)" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </div>
              <div className="mt-6 overflow-hidden rounded-[12px] border border-line bg-white p-3">
                <Qr value={APK_URL} />
              </div>
              <p className="mt-5 text-xs leading-[18px] break-all text-ink-3">
                <span className="text-ink-2">GitHub release {APK_VERSION}: </span>
                {APK_URL.replace("https://", "")}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- screens ---------- */}
      <section aria-labelledby="screens-title" className="border-t border-line">
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <div className="max-w-[680px]">
            <h2 id="screens-title" className="display text-2xl text-ink md:text-3xl">
              Every screen, read from devnet.
            </h2>
            <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">
              These are captures of the app on live devnet data, using a practice wallet that the app&apos;s own flow test funded and traded with through the relayer.
            </p>
          </div>
          <ul className="-mx-4 mt-12 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-4 md:mx-0 md:mt-16 md:grid md:grid-cols-3 md:gap-x-8 md:gap-y-14 md:overflow-visible md:px-0 md:pb-0">
            {SHOTS.map((s, i) => (
              <li key={s.dark} className="w-[68vw] max-w-[280px] shrink-0 snap-center md:w-auto md:max-w-none">
                <div className="mx-auto max-w-[300px]">
                  <Phone dark={s.dark} light={s.light} alt={`If Only Android: ${s.title}`} priority={i < 3} />
                  <h3 className="mt-5 text-base font-medium text-ink">{s.title}</h3>
                  <p className="mt-1.5 text-sm leading-[22px] text-ink-2">{s.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- install ---------- */}
      <section aria-labelledby="install-title" className="border-t border-line bg-surface">
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <h2 id="install-title" className="display text-2xl text-ink md:text-3xl">
            Install in four steps.
          </h2>
          <ol className="mt-12 grid gap-px overflow-hidden rounded-[14px] border border-line bg-line md:mt-16 md:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex flex-col bg-bg p-6 md:p-7">
                <span className="num flex h-8 w-8 items-center justify-center rounded-full border border-line bg-raised text-sm font-semibold text-ink">{i + 1}</span>
                <h3 className="mt-5 text-base font-semibold text-ink">{s.title}</h3>
                <p className="mt-2 text-sm leading-[22px] text-ink-2">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-[72ch] text-sm text-ink-2">
            The app runs on Solana devnet with practice dollars that have no cash value. It is built from the{" "}
            <a href={`${REPO_URL}/tree/main/android`} target="_blank" rel="noreferrer" className="link">
              android folder of the public repo
            </a>
            .
          </p>
        </div>
      </section>

      {/* ---------- verify ---------- */}
      <section id="verify" aria-labelledby="verify-title" className="border-t border-line">
        <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 md:px-6 md:py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <h2 id="verify-title" className="display text-2xl text-ink md:text-3xl">
              Check what you install.
            </h2>
            <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">
              Compare the file&apos;s hash before you open it. The signing certificate is the same one this site publishes for Android App Links.
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            <div>
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-sm font-medium text-ink">APK SHA-256</h3>
                <span className="text-xs text-ink-3">if-only.apk, {APK_VERSION}</span>
              </div>
              <div className="mt-3">
                <CopyField label="APK SHA-256" value={APK_SHA256} />
              </div>
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-sm font-medium text-ink">Signing certificate SHA-256</h3>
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
            <div className="rounded-[14px] border border-line bg-surface p-5 md:p-6">
              <h3 className="text-sm font-medium text-ink">Run the check yourself</h3>
              <div className="mt-4 flex flex-col gap-4">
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

      {/* ---------- features ---------- */}
      <section aria-labelledby="inside-title" className="border-t border-line">
        <div className="mx-auto max-w-[1280px] px-4 py-20 md:px-6 md:py-28">
          <h2 id="inside-title" className="display text-2xl text-ink md:text-3xl">
            Built for the phone.
          </h2>
          <div className="mt-12 grid gap-px overflow-hidden rounded-[14px] border border-line bg-line md:mt-16 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="bg-surface p-6 md:p-7">
                <h3 className="text-base font-semibold text-ink">{f.title}</h3>
                <p className="mt-2 text-sm leading-[22px] text-ink-2">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- closing ---------- */}
      <section aria-labelledby="android-cta" className="border-t border-line">
        <div className="mx-auto flex max-w-[1280px] flex-col items-start gap-8 px-4 py-20 md:flex-row md:items-end md:justify-between md:px-6 md:py-24">
          <div className="max-w-[620px]">
            <h2 id="android-cta" className="display text-2xl text-balance text-ink md:text-3xl">
              On a laptop? The terminal is one click away.
            </h2>
            <p className="mt-3 text-base text-ink-2 md:text-lg md:leading-[30px]">The web app and the Android app trade the same events on the same program. Connect the same wallet and your positions show on both.</p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <ButtonLink href="/events" size="lg">
              Open the terminal
            </ButtonLink>
            <Link
              href="/docs"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-[10px] border border-line bg-raised px-5 text-base font-medium whitespace-nowrap text-ink transition-colors hover:border-line-2"
            >
              Read the docs
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
